import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  DESIGN_SECTIONS,
  type AgentExecutionEvent,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type ExecutionStatus,
  type ProviderCapabilities,
  type ProviderHealth,
  type ProviderId,
} from '@factory/contracts';
import { CancellationRegistry, now, type AgentProvider } from '@factory/provider-sdk';

export type MockEdit = { path: string; content: string } | { path: string; delete: true };

export interface MockStep {
  edits?: MockEdit[];
  structuredOutput?: unknown;
  summary?: string;
  status?: ExecutionStatus;
  /** Error to report with a non-success status (default: a generic one for that status). */
  error?: NonNullable<AgentExecutionResult['error']>;
  /** Simulated work duration (honours timeout and cancellation). */
  delayMs?: number;
  messages?: string[];
  /** Simulated reported usage (default: zero tokens, $0). */
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
}

/** Decide the behaviour of each call. `callIndex` counts calls per mode, starting at 0. */
export type MockScript = (req: AgentExecutionRequest, callIndex: number) => MockStep;

/** A minimal schema-valid plan (mock planners propose no file changes unless scripted). */
export const mockPlan = (filesToChange: string[] = []) => ({
  summary: 'mock plan',
  steps: [{ description: 'mock step', files: filesToChange }],
  filesToChange,
  testStrategy: 'run the configured quality gates',
  risks: [],
  openQuestions: [],
});

/** Verify mode: confirm every finding handed over (the conservative answer). */
export const mockConfirmAll = (req: AgentExecutionRequest) => {
  const ctx = req.context.find((c) => c.kind === 'review-findings')?.content ?? '[]';
  let ids: string[] = [];
  try {
    ids = (JSON.parse(ctx) as Array<{ id: string }>).map((f) => f.id);
  } catch {
    ids = [];
  }
  return {
    verdicts: ids.map((findingId) => ({ findingId, verdict: 'confirmed', evidence: 'mock: not checked' })),
  };
};

/** Schema-valid specification outputs, clearly labelled as mock work, keyed by the specifying role. */
export function mockSpecification(req: AgentExecutionRequest): unknown {
  if (req.role === 'business-analyst')
    return {
      verdict: 'sound',
      summary: 'mock analysis: not checked',
      findings: [],
      edgeCases: [],
      decisions: [...new Set(req.taskSpecification.match(/^- D-\d+(?= \()/gm))].map((d) => ({
        id: d.slice(2),
        requirementIds: ['FR-1'],
        note: 'mock mapping: not checked',
      })),
    };
  if (req.role === 'solution-architect')
    return {
      summary: 'MOCK design: not real architecture work',
      components: [{ name: 'mock-component', responsibility: 'placeholder', kind: 'module', uses: [] }],
      decisions: [
        {
          id: 'ADR-1',
          title: 'MOCK decision',
          context: 'mock provider',
          decision: 'placeholder',
          consequences: 'none',
          alternatives: [],
        },
      ],
      risks: [],
      tasks: [
        {
          ref: 'mock-1',
          title: 'MOCK task',
          kind: 'feature',
          role: 'backend-engineer',
          objective: 'Placeholder task produced by the mock provider',
          acceptanceCriteria: ['placeholder'],
          allowedPaths: ['src/**'],
          dependsOn: [],
          requirementIds: ['FR-1'],
          storyId: 'US-1',
          complexity: { size: 'small', reason: 'placeholder', uncertainty: 'low' },
          requiredTests: [],
          endpoints: [],
          entities: [],
        },
      ],
      dataModel: [],
      api: [],
      accessControl: '',
      threats: [],
      testing: '',
      deployment: '',
      notApplicable: DESIGN_SECTIONS.map((section) => ({ section, reason: 'mock provider' })),
      architectureRules: [],
      epics: [],
      stories: [
        {
          id: 'US-1',
          epicId: '',
          title: 'MOCK story',
          story: 'As a placeholder user, I want a placeholder, so that the workflow can be tried',
          requirementIds: ['FR-1'],
        },
      ],
    };
  if (req.role === 'architecture-reviewer')
    return { verdict: 'sound', summary: 'mock review: not checked', findings: [] };
  return {
    title: 'MOCK specification',
    problem: 'mock provider: not real product work',
    vision: 'placeholder',
    targetUsers: ['placeholder user'],
    requirements: [
      {
        id: 'FR-1',
        kind: 'functional',
        statement: 'placeholder requirement',
        priority: 'must',
        acceptanceCriteria: ['placeholder'],
        rationale: 'mock',
      },
    ],
    successMetrics: [],
    assumptions: [],
    outOfScope: [],
    openQuestions: [],
  };
}

export const DEFAULT_MOCK_SCRIPT: MockScript = (req) =>
  req.mode === 'specify'
    ? { structuredOutput: mockSpecification(req), summary: `mock ${req.role}` }
    : req.mode === 'verify'
      ? { structuredOutput: mockConfirmAll(req), summary: 'mock verification' }
      : req.mode === 'plan'
        ? { structuredOutput: mockPlan(), summary: 'mock plan' }
        : req.mode === 'review'
          ? {
              structuredOutput: {
                verdict: 'approved',
                findings: [],
                requirementsValidated: req.acceptanceCriteria,
                remainingRisks: [],
              },
              summary: 'mock review: approved',
            }
          : {
              structuredOutput: {
                summary: 'mock implementation: no changes',
                testsAddedOrUpdated: [],
                remainingIssues: [],
              },
              summary: 'mock implementation',
            };

/**
 * Deterministic provider for integration tests. It really writes files into the workspace
 * (so diffs, gates and reviews operate on real changes) but consumes no AI resources.
 */
export class MockAgentProvider implements AgentProvider {
  readonly id: ProviderId;
  private readonly cancellations = new CancellationRegistry();
  private readonly calls = new Map<string, number>();
  readonly requests: AgentExecutionRequest[] = [];

  constructor(
    private readonly script: MockScript = DEFAULT_MOCK_SCRIPT,
    opts: { id?: ProviderId } = {},
  ) {
    this.id = opts.id ?? 'mock';
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      provider: this.id,
      installed: true,
      version: 'mock-1.0.0',
      streaming: true,
      structuredOutput: true,
      sessionResume: false,
      sandboxModes: ['read-only', 'workspace-write'],
      budgetLimit: true,
      toolAllowlist: true,
      mcp: false,
      supportsModes: ['implement', 'review', 'plan', 'verify', 'specify', 'analyze'],
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    return {
      provider: this.id,
      status: 'healthy',
      installed: true,
      authenticated: true,
      authMethod: 'none',
      version: 'mock-1.0.0',
      detail: 'deterministic mock',
      checkedAt: now(),
    };
  }

  async cancel(executionId: string): Promise<void> {
    this.cancellations.cancel(executionId);
  }

  async *execute(req: AgentExecutionRequest): AsyncGenerator<AgentExecutionEvent> {
    this.requests.push(req);
    const idx = this.calls.get(req.mode) ?? 0;
    this.calls.set(req.mode, idx + 1);
    const step = this.script(req, idx);
    const controller = this.cancellations.register(req.executionId);
    const base = () => ({ executionId: req.executionId, at: now() });
    const started = Date.now();
    try {
      yield { ...base(), type: 'started', provider: this.id, providerVersion: 'mock-1.0.0' };
      for (const text of step.messages ?? []) yield { ...base(), type: 'message', text };

      const interrupted = await this.wait(step.delayMs ?? 0, req.timeoutMs, controller.signal);
      if (interrupted) {
        yield {
          ...base(),
          type: 'completed',
          result: this.result(interrupted === 'timeout' ? 'timed_out' : 'cancelled', step, [], started),
        };
        return;
      }

      const changed: string[] = [];
      const writable = req.mode === 'implement' && req.policy.sandbox === 'workspace-write';
      for (const edit of writable ? (step.edits ?? []) : []) {
        const target = resolve(req.workspacePath, edit.path);
        if (!target.startsWith(resolve(req.workspacePath) + sep))
          throw new Error(`mock edit escapes workspace: ${edit.path}`);
        if ('delete' in edit) {
          await rm(target, { force: true });
          yield { ...base(), type: 'file_change', path: edit.path, change: 'deleted' };
        } else {
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, edit.content);
          yield { ...base(), type: 'file_change', path: edit.path, change: 'modified' };
        }
        changed.push(edit.path);
      }
      yield {
        ...base(),
        type: 'usage',
        usage: { source: 'reported', inputTokens: 0, outputTokens: 0, costUsd: 0, ...step.usage },
      };
      yield {
        ...base(),
        type: 'completed',
        result: this.result(step.status ?? 'succeeded', step, changed, started),
      };
    } finally {
      this.cancellations.release(req.executionId);
    }
  }

  private result(
    status: ExecutionStatus,
    step: MockStep,
    changed: string[],
    started: number,
  ): AgentExecutionResult {
    return {
      status,
      summary: step.summary ?? '',
      filesCreated: [],
      filesModified: changed,
      filesDeleted: [],
      commandsExecuted: [],
      structuredOutput: step.structuredOutput,
      remainingIssues: [],
      providerMetadata: { mock: true },
      usage: {
        source: 'reported',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        ...step.usage,
        durationMs: Date.now() - started,
      },
      ...(status === 'timed_out'
        ? { error: { code: 'EXECUTION_TIMEOUT', message: 'mock timeout', retryable: true } }
        : {}),
      ...(status === 'cancelled'
        ? { error: { code: 'EXECUTION_CANCELLED', message: 'mock cancelled', retryable: false } }
        : {}),
      ...(status === 'failed'
        ? { error: { code: 'PROVIDER_PROCESS_FAILED', message: 'mock failure', retryable: true } }
        : {}),
      ...(status !== 'succeeded' && step.error ? { error: step.error } : {}),
    };
  }

  private wait(ms: number, timeoutMs: number, signal: AbortSignal): Promise<'timeout' | 'cancelled' | null> {
    // An abort that came before this does not fire again.
    if (ms <= 0 || signal.aborted) return Promise.resolve(signal.aborted ? 'cancelled' : null);
    return new Promise((res) => {
      const done = (v: 'timeout' | 'cancelled' | null) => {
        clearTimeout(t1);
        clearTimeout(t2);
        signal.removeEventListener('abort', onAbort);
        res(v);
      };
      const onAbort = () => done('cancelled');
      const t1 = setTimeout(() => done(null), ms);
      const t2 = setTimeout(() => done('timeout'), timeoutMs);
      signal.addEventListener('abort', onAbort);
    });
  }
}

/** Turn the first allowed-path glob into a concrete file the demo mock may write. */
export function demoTargetPath(allowedGlob: string, taskId: string): string {
  const file = `factory-mock-${taskId.slice(0, 8)}.txt`;
  if (!/[*?]/.test(allowedGlob)) return allowedGlob; // exact file: overwrite with demo content
  const dir = allowedGlob
    .split('/')
    .filter((seg) => !/[*?]/.test(seg))
    .join('/');
  return dir ? `${dir}/${file}` : file;
}

/**
 * Script used when the API registers the mock provider for demos. It writes a clearly labelled
 * placeholder file inside the task scope. It is only ever used when a task explicitly asks for
 * the `mock` provider; it is never a routing fallback.
 */
export const DEMO_MOCK_SCRIPT: MockScript = (req) => {
  if (req.mode === 'review' || req.mode === 'verify' || req.mode === 'specify')
    return DEFAULT_MOCK_SCRIPT(req, 0);
  const glob =
    /Allowed file scope: ([^\n]+)/.exec(req.taskSpecification)?.[1]?.split(', ')[0] ?? 'factory-mock.txt';
  const path = demoTargetPath(glob, req.taskId ?? req.executionId);
  if (req.mode === 'plan') return { structuredOutput: mockPlan([path]), summary: 'mock plan (placeholder)' };
  return {
    edits: [
      {
        path,
        content: `MOCK PROVIDER OUTPUT — not real implementation work.\ntask: ${req.taskId ?? '-'}\nexecution: ${req.executionId}\n`,
      },
    ],
    structuredOutput: {
      summary: `mock wrote placeholder ${path}`,
      testsAddedOrUpdated: [],
      remainingIssues: ['mock provider: no real implementation performed'],
    },
    summary: 'mock implementation (placeholder)',
  };
};

/** Writes the files it is given: the author of the change a benchmark reviewer is asked to judge. */
export const applyingAuthor = (
  filesFor: (req: AgentExecutionRequest, call: number) => Record<string, string>,
) =>
  new MockAgentProvider((req, call) => ({
    edits: Object.entries(filesFor(req, call)).map(([path, content]) => ({ path, content })),
    structuredOutput: { summary: 'applied the given change', testsAddedOrUpdated: [], remainingIssues: [] },
    summary: 'applied the given change',
  }));
