// Runs once before the suite: migrate the isolated test schema when a database is configured.
import { minimalEnv, runProcess } from '@factory/provider-sdk';
import { useTestDatabase } from './test-database.js';

export default async function setup(): Promise<void> {
  useTestDatabase();
  if (!process.env.DATABASE_URL) return;
  const r = await runProcess(['npx', 'prisma', 'migrate', 'deploy'], {
    env: minimalEnv(['DATABASE_URL']),
    timeoutMs: 120_000,
  });
  if (r.exitCode !== 0) throw new Error(`migrating the test schema failed:\n${r.stderr || r.stdout}`);
}
