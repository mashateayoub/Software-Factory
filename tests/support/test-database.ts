/**
 * Tests use their own PostgreSQL schema (`test`) so they never read or write development data,
 * and a developer's running API (or leftovers from earlier runs) cannot interfere with tests.
 */
export function testDatabaseUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const u = new URL(url);
  u.searchParams.set('schema', process.env.FACTORY_TEST_SCHEMA ?? 'test');
  return u.toString();
}

/** Load .env (if present) and point DATABASE_URL at the test schema. Idempotent. */
export function useTestDatabase(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* no .env file: rely on the environment */
  }
  if (process.env.DATABASE_URL && !process.env.FACTORY_TEST_DATABASE_APPLIED) {
    process.env.DATABASE_URL = testDatabaseUrl(process.env.DATABASE_URL);
    process.env.FACTORY_TEST_DATABASE_APPLIED = '1';
  }
}
