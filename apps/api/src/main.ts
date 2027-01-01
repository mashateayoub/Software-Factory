import { databaseProblem } from '@factory/db';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { describeModelSettings } from './model-settings.js';

try {
  process.loadEnvFile('.env');
} catch {
  /* environment provided externally */
}

const container = createContainer();
const problem = container.prisma ? await databaseProblem(container.prisma) : null;
if (problem) {
  console.error(`factory api: ${problem}`);
  await container.close();
  process.exit(1);
}
const app = await createApp(container, { token: process.env.FACTORY_API_TOKEN || undefined });
const port = Number(process.env.FACTORY_API_PORT ?? 3100);
const host = process.env.FACTORY_API_HOST ?? '127.0.0.1';
try {
  await app.listen(port, host);
} catch (e) {
  if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `factory api: ${host}:${port} is already in use (another factory API?). ` +
        `Stop it, or start this one on another port: FACTORY_API_PORT=3101 npm run api`,
    );
    await container.close();
    process.exit(1);
  }
  throw e;
}
if (process.env.FACTORY_WORKER !== '0') container.worker.start();
// Pull-request integration: periodically advance tasks whose PR was merged or closed on the host.
const prSyncMs = Number(process.env.FACTORY_PR_SYNC_MS ?? 120_000);
const prSync =
  process.env.FACTORY_WORKER !== '0' && prSyncMs > 0
    ? setInterval(() => void container.service.syncPullRequests().catch(() => undefined), prSyncMs)
    : null;
// Approvals nobody decided in time must not look open until someone happens to click on them.
const expiry =
  process.env.FACTORY_WORKER !== '0'
    ? setInterval(() => void container.service.expireApprovals().catch(() => undefined), 5 * 60_000)
    : null;
if (expiry) void container.service.expireApprovals().catch(() => undefined);
// Looks for recurring problems once a day (#24); it reads the factory's own records and asks no agent.
const scanMs = Number(process.env.FACTORY_PATTERN_SCAN_MS ?? 24 * 60 * 60_000);
const patternScan =
  process.env.FACTORY_WORKER !== '0' && scanMs > 0
    ? setInterval(
        () => void container.insights.analyzePatterns({}, 'scheduler').catch(() => undefined),
        scanMs,
      )
    : null;
// Which model and effort each provider runs with, so it never has to be inferred from logs.
for (const line of describeModelSettings(container.config.modelSettings ?? {}))
  console.log(`models: ${line}`);
console.log(
  `factory api listening on http://${host}:${port} (worker ${process.env.FACTORY_WORKER === '0' ? 'disabled' : container.worker.owner})`,
);

const shutdown = async () => {
  if (prSync) clearInterval(prSync);
  if (expiry) clearInterval(expiry);
  if (patternScan) clearInterval(patternScan);
  await container.close();
  await app.close();
  process.exit(0);
};
const stop = () =>
  void shutdown().catch((e: Error) => {
    console.error(`shutdown failed: ${e.message}`);
    process.exit(1);
  });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
