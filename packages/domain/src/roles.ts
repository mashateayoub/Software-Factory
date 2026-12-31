import type { AgentRole, ExecutionMode, ProviderId } from '@factory/contracts';

/**
 * A role is a reusable configuration, not a running process: it is instantiated as one provider
 * execution when its work is needed. The control plane, not the agent, decides what a role may do:
 * `modes` and `sandbox` are enforced by the orchestrator and the provider adapters.
 */
export interface RoleDefinition {
  id: AgentRole;
  title: string;
  description: string;
  responsibilities: string[];
  /** What the role must not do, stated to the agent and enforced where it can be. */
  nonResponsibilities: string[];
  /** Execution modes this role runs in. */
  modes: ExecutionMode[];
  sandbox: 'read-only' | 'workspace-write';
  /** Structured output contract (name of the Zod schema in @factory/contracts). */
  output: string;
  preferredProviders: ProviderId[];
  /** Escalation: when the role must stop and hand the decision to a human. */
  escalation: string;
  /** How the factory judges the role's output. */
  evaluation: string[];
}

const CODEX_FIRST: ProviderId[] = ['codex', 'claude-code'];
const CLAUDE_FIRST: ProviderId[] = ['claude-code', 'codex'];

export const ROLES: Readonly<Record<AgentRole, RoleDefinition>> = {
  'product-manager': {
    id: 'product-manager',
    title: 'Product manager',
    description: 'Turns a business idea into a product specification with testable requirements.',
    responsibilities: [
      'Identify the problem, target users and product vision',
      'Write functional (FR-n) and non-functional (NFR-n) requirements, each with acceptance criteria',
      'Prioritize requirements (must, should, could) and define success metrics',
      'State assumptions, out-of-scope items and open questions instead of guessing',
    ],
    nonResponsibilities: [
      'Choosing technologies or designing the architecture',
      'Writing or changing code',
      'Inventing facts about users, markets or the existing system',
    ],
    modes: ['specify'],
    sandbox: 'read-only',
    output: 'ProductSpecSchema',
    preferredProviders: CLAUDE_FIRST,
    escalation: 'Ambiguities that change scope become open questions for the human approver.',
    evaluation: [
      'every requirement has acceptance criteria',
      'requirements are testable and non-overlapping',
    ],
  },
  'business-analyst': {
    id: 'business-analyst',
    title: 'Business analyst',
    description: 'Critiques a product specification independently of its author.',
    responsibilities: [
      'Find ambiguous, conflicting, missing, untestable and infeasible requirements',
      'Identify edge cases and business rules the specification misses',
      'Point every finding at the requirement ids it concerns, with a concrete suggestion',
    ],
    nonResponsibilities: [
      'Rewriting the specification itself',
      'Designing the solution',
      'Approving the specification (a human does)',
    ],
    modes: ['specify'],
    sandbox: 'read-only',
    output: 'RequirementsAnalysisSchema',
    preferredProviders: CODEX_FIRST,
    escalation: 'Blocking findings trigger one bounded revision; what remains is shown to the approver.',
    evaluation: ['findings reference real requirement ids', 'blocking is reserved for real defects'],
  },
  'solution-architect': {
    id: 'solution-architect',
    title: 'Solution architect',
    description:
      'Designs the solution for an approved-in-principle specification and decomposes it into tasks.',
    responsibilities: [
      'Read the existing repository before designing (read-only)',
      'Record architecture decisions with context, decision, consequences and alternatives',
      'Describe the components, data model, API, access rules, threats, testing and deployment, or say why one does not apply',
      'Group the work into user stories, and into epics when it is large',
      'Decompose the work into small tasks with file scope, acceptance criteria and dependencies',
      'Trace every task to the requirements it implements and cover every must requirement',
    ],
    nonResponsibilities: [
      'Writing or changing code',
      'Adding speculative components the requirements do not need',
    ],
    modes: ['specify'],
    sandbox: 'read-only',
    output: 'ArchitectureDesignSchema',
    preferredProviders: CLAUDE_FIRST,
    escalation:
      'A plan that fails deterministic validation gets one repair; then the specification fails with the issues.',
    evaluation: [
      'task graph is acyclic',
      'every must requirement is covered',
      'file scopes stay inside the repository',
    ],
  },
  'architecture-reviewer': {
    id: 'architecture-reviewer',
    title: 'Architecture reviewer',
    description: 'Checks a design independently of the architect, before a person approves it.',
    responsibilities: [
      'Check that the design meets every must requirement and fits the existing code',
      'Look for needless complexity, contradictions between contracts, data model and tasks, and scopes too wide or too narrow',
      'Point every finding at the tasks, decisions, endpoints or entities it concerns, with a concrete suggestion',
    ],
    nonResponsibilities: [
      'Redesigning the solution',
      'Repeating what the deterministic validation already checks (ids, cycles, coverage)',
      'Approving the design (a human does)',
    ],
    modes: ['specify'],
    sandbox: 'read-only',
    output: 'DesignReviewSchema',
    preferredProviders: CODEX_FIRST,
    escalation: 'Blocking findings trigger one bounded revision; what remains is shown to the approver.',
    evaluation: ['blocking is reserved for defects a realistic user or operator would hit'],
  },
  'technical-lead': {
    id: 'technical-lead',
    title: 'Technical lead',
    description: 'Plans the implementation of one task before it is implemented, and analyses recorded work.',
    responsibilities: ['Propose implementation steps, files to change, test strategy and risks'],
    nonResponsibilities: ['Changing files'],
    modes: ['plan', 'analyze'],
    sandbox: 'read-only',
    output: 'ImplementationPlanSchema',
    preferredProviders: CLAUDE_FIRST,
    escalation: 'Open questions are passed to the implementer as untrusted context.',
    evaluation: ['proposed files stay inside the task scope'],
  },
  'backend-engineer': engineer('backend-engineer', 'Backend engineer', 'business logic, APIs, persistence'),
  'frontend-engineer': engineer('frontend-engineer', 'Frontend engineer', 'accessible user interfaces'),
  'qa-engineer': {
    ...engineer('qa-engineer', 'QA engineer', 'tests'),
    modes: ['implement', 'verify'],
    description: 'Writes tests, and verifies review findings independently before any repair.',
  },
  'security-engineer': engineer('security-engineer', 'Security engineer', 'security fixes and hardening'),
  'technical-writer': engineer('technical-writer', 'Technical writer', 'documentation'),
  'independent-reviewer': {
    id: 'independent-reviewer',
    title: 'Independent reviewer',
    description: "Reviews a change on a different provider from its author, without the author's summary.",
    responsibilities: ['Check the diff against the specification and the test evidence', 'Report findings'],
    nonResponsibilities: ['Changing files', 'Seeing the implementer’s self-assessment'],
    modes: ['review'],
    sandbox: 'read-only',
    output: 'ReviewResultSchema',
    preferredProviders: CODEX_FIRST,
    escalation: 'Blocking findings are verified, then repaired for at most three cycles.',
    evaluation: ['findings are confirmed by independent verification'],
  },
};

function engineer(id: AgentRole, title: string, focus: string): RoleDefinition {
  return {
    id,
    title,
    description: `Implements tasks focused on ${focus} inside an isolated worktree.`,
    responsibilities: [
      'Change only files inside the task scope',
      'Add or update tests for the change',
      'Report only what was actually done and verified',
    ],
    nonResponsibilities: [
      'Committing, merging or pushing (the factory does)',
      'Changing files outside scope',
    ],
    modes: ['implement'],
    sandbox: 'workspace-write',
    output: 'ImplementationReportSchema',
    preferredProviders: CLAUDE_FIRST,
    escalation: 'Scope violations stop the run; failing gates go to repair.',
    evaluation: ['quality gates pass', 'independent review approves'],
  };
}

/** The role's charter as system instructions (trusted: written by the factory, not by an agent). */
export function roleInstructions(role: AgentRole): string {
  const r = ROLES[role];
  return [
    `You act as the ${r.title}. ${r.description}`,
    `Responsibilities:\n${r.responsibilities.map((x) => `- ${x}`).join('\n')}`,
    `Not your responsibility (do not do these):\n${r.nonResponsibilities.map((x) => `- ${x}`).join('\n')}`,
    `Escalation: ${r.escalation}`,
  ].join('\n\n');
}
