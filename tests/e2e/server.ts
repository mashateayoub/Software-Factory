// End-to-end test server: the real API + dashboard + job worker, with an in-memory store,
// deterministic mock providers (registered as codex / claude-code) and a real git repository.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { GateResult } from '@factory/contracts';
import { DEMO_MOCK_SCRIPT, MockAgentProvider, type MockScript } from '@factory/mock-provider';
import { InMemoryFactoryStore } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import { createApp } from '../../apps/api/src/app.js';
import { createContainer } from '../../apps/api/src/container.js';

const port = Number(process.env.E2E_PORT ?? 3199);
const tmp = mkdtempSync(join(tmpdir(), 'factory-e2e-'));
const repo = join(tmp, 'repo');
mkdirSync(join(repo, 'src'), { recursive: true });
writeFileSync(join(repo, 'src/math.js'), 'export const add = (a, b) => a + b;\n');
await git(repo, ['init', '-q', '-b', 'main']);
await git(repo, ['add', '.']);
await git(repo, [
  '-c',
  'user.name=e2e',
  '-c',
  'user.email=e2e@example.com',
  '-c',
  'commit.gpgsign=false',
  'commit',
  '-qm',
  'init',
]);

// The first try of a task about a "usage limit" is refused until an hour from now.
let refused = false;
const script: MockScript = (req, i) => {
  // Slow enough that a page can ask for it before it is written, on a busy machine too.
  if (/written slowly/.test(req.taskSpecification)) return { ...DEMO_MOCK_SCRIPT(req, i), delayMs: 700 };
  if (refused || !/usage limit/.test(req.taskSpecification)) return DEMO_MOCK_SCRIPT(req, i);
  refused = true;
  return {
    status: 'failed',
    error: {
      code: 'PROVIDER_RATE_LIMITED',
      message: "You've hit your usage limit.",
      retryable: true,
      retryAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  };
};

const container = createContainer(
  {
    FACTORY_WORKSPACE_ROOT: join(tmp, 'ws'),
    FACTORY_ARTIFACT_ROOT: join(tmp, 'art'),
    FACTORY_EXECUTION_TIMEOUT_MS: '30000',
  } as NodeJS.ProcessEnv,
  {
    store: new InMemoryFactoryStore(),
    providers: [
      new MockAgentProvider(script, { id: 'codex' }),
      new MockAgentProvider(script, { id: 'claude-code' }),
    ],
  },
);
await container.service.createProject({ name: 'E2E line', repositoryPath: repo }, 'e2e');
// What the image scan of a real project would report: there is no Docker here.
container.bus.subscribe((e) => {
  const { taskId } = e;
  if (e.type !== 'task.transitioned' || e.payload.to !== 'READY' || !taskId) return;
  const finding = (n: string, place: string) => ({
    scan: 'infrastructure' as const,
    fingerprint: n.repeat(16),
    id: `CVE-2026-${n}`,
    subject: 'postgres:16-alpine',
    severity: 'critical' as const,
    detail: `postgres:16-alpine has CVE-2026-${n}, critical, in stdlib v1.24.6 of ${place} (fixed in 1.24.13)`,
  });
  const results: GateResult[] = [
    {
      gate: 'E',
      status: 'FAILED',
      summary: 'security — infrastructure scan: 2 new findings',
      blocking: true,
      evidence: [],
      findings: [finding('1', 'usr/local/bin/gosu'), finding('2', 'usr/local/bin/other')],
    },
  ];
  void container.store.getTask(taskId).then((t) => {
    if (t?.title === 'Known finding') return container.store.saveGateResults(taskId, 1, 0, results);
  });
});
const app = await createApp(container, { logger: false, dashboardDir: resolve('apps/web/dist') });
await app.listen(port, '127.0.0.1');
container.worker.start();
console.log(`e2e server on http://127.0.0.1:${port}/ui/ (repo ${repo})`);

const stop = async () => {
  await container.close();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
