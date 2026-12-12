import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PrismaClient, databaseProblem, migrationProblem } from '@factory/db';
import { minimalEnv, runProcess } from '@factory/provider-sdk';

const row = (migration_name: string, finished = true, rolledBack = false) => ({
  migration_name,
  finished_at: finished ? new Date() : null,
  rolled_back_at: rolledBack ? new Date() : null,
});

describe('migrationProblem', () => {
  it('accepts an up-to-date database, also one that is newer than the code', () => {
    expect(migrationProblem(['a', 'b'], [row('a'), row('b')])).toBeNull();
    expect(migrationProblem(['a'], [row('a'), row('from-a-newer-version')])).toBeNull();
  });
  it('names what is missing and the command that fixes it', () => {
    expect(migrationProblem(['a', 'b'], [row('a')])).toBe(
      'the database is older than this code (1 migration to apply: b). Run: npx prisma migrate deploy',
    );
  });
  it('tells a failed migration apart, and accepts one that was rolled back and applied again', () => {
    expect(migrationProblem(['a'], [row('a', false)])).toContain('did not finish: a');
    expect(migrationProblem(['a'], [row('a', false, true), row('a')])).toBeNull();
    expect(migrationProblem(['a'], [row('a', false, true)])).toContain('npx prisma migrate deploy');
  });
});

describe.skipIf(!process.env.DATABASE_URL)('databaseProblem on PostgreSQL', () => {
  const withSchema = (schema: string) => {
    const u = new URL(process.env.DATABASE_URL!);
    u.searchParams.set('schema', schema);
    return u.toString();
  };
  it('accepts the migrated test schema and reports an empty one', async () => {
    const ok = new PrismaClient();
    expect(await databaseProblem(ok)).toBeNull();
    await ok.$disconnect();
    const empty = new PrismaClient({ datasourceUrl: withSchema('never_migrated') });
    expect(await databaseProblem(empty)).toMatch(/older than this code \(\d+ migrations to apply/);
    await empty.$disconnect();
  });
  it('an unreachable database is explained without connection details', async () => {
    const down = new PrismaClient({ datasourceUrl: 'postgresql://someone:hunter2@127.0.0.1:1/x' });
    const problem = await databaseProblem(down);
    expect(problem).toContain('docker compose up -d --wait db');
    expect(problem).not.toMatch(/hunter2|someone/);
  });
  it('the API refuses to start, with one clear line', async () => {
    const r = await runProcess(['node', '--import', 'tsx', 'apps/api/src/main.ts'], {
      cwd: fileURLToPath(new URL('../../..', import.meta.url)),
      env: minimalEnv([], {
        DATABASE_URL: withSchema('never_migrated'),
        FACTORY_API_PORT: '3196',
        FACTORY_WORKER: '0',
        FACTORY_PROVIDERS: 'mock',
      }),
      timeoutMs: 25_000,
    });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.trim()).toMatch(/^factory api: the database is older than this code .*migrate deploy$/);
  });
});
