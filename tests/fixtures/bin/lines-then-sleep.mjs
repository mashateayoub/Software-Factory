#!/usr/bin/env node
// Test helper: prints N lines, then sleeps SLEEP_MS (ignores nothing; killed by SIGTERM).
const n = Number(process.argv[2] ?? 3);
const sleepMs = Number(process.argv[3] ?? 0);
for (let i = 0; i < n; i++) process.stdout.write(JSON.stringify({ i }) + '\n');
process.stdout.write('ENV_DB=' + (process.env.DATABASE_URL ?? 'unset') + '\n');
if (sleepMs > 0) setTimeout(() => process.exit(0), sleepMs);
