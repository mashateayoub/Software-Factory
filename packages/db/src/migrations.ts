import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../prisma/migrations', import.meta.url));

interface MigrationRow {
  migration_name: string;
  finished_at: Date | null;
  rolled_back_at: Date | null;
}

/** What to tell the operator when this code cannot run on the database as it is; null when it can. */
export function migrationProblem(expected: readonly string[], rows: readonly MigrationRow[]): string | null {
  const applied = new Set(
    rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name),
  );
  const missing = expected.filter((m) => !applied.has(m));
  if (!missing.length) return null;
  const failed = missing.filter((m) =>
    rows.some((r) => r.migration_name === m && !r.finished_at && !r.rolled_back_at),
  );
  if (failed.length)
    return `a database migration did not finish: ${failed.join(', ')}. See: npx prisma migrate status`;
  return (
    `the database is older than this code (${missing.length} migration${missing.length === 1 ? '' : 's'} ` +
    `to apply: ${missing.join(', ')}). Run: npx prisma migrate deploy`
  );
}

/**
 * Check before serving: without this, a forgotten migration surfaces as an error on every request. The
 * factory never migrates by itself, because changing a database is the operator's decision.
 */
export async function databaseProblem(prisma: PrismaClient): Promise<string | null> {
  const expected = (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    // The driver's message can contain connection details: do not repeat it.
    return 'the database cannot be reached. Check DATABASE_URL, or start it: docker compose up -d --wait db';
  }
  const [table] = await prisma.$queryRaw<
    Array<{ present: boolean }>
  >`SELECT to_regclass('"_prisma_migrations"') IS NOT NULL AS present`;
  const rows = table?.present
    ? await prisma.$queryRaw<
        MigrationRow[]
      >`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`
    : [];
  return migrationProblem(expected, rows);
}
