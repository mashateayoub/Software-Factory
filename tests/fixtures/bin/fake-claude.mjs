#!/usr/bin/env node
// Fake `claude` CLI for adapter tests. Driven by FAKE_* env vars.
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.FAKE_ARGV_OUT) writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify(args));
if (args[0] === '--version') { console.log('2.1.337 (Claude Code)'); process.exit(0); }
if (args[0] === '--help') { console.log('-p, --print\n--output-format stream-json\n--json-schema\n--resume\n--permission-mode\n--max-budget-usd\n--allowedTools\n--mcp-config' + (process.env.FAKE_OLD_HELP ? '' : '\n  --tools <tools...>  Built-in tools to make available\n  --effort <level>  Effort level for the current session (low, medium, high, xhigh, max)')); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify({ loggedIn: process.env.FAKE_AUTH !== 'none', authMethod: 'claude.ai', apiProvider: 'firstParty' }, null, 2)); process.exit(0); }
if (args[0] === '-p') {
  readFileSync(0, 'utf8');
  const lines = process.env.FAKE_FIXTURE ? readFileSync(process.env.FAKE_FIXTURE, 'utf8').split('\n').filter(Boolean) : [];
  for (const l of lines) console.log(l);
  // FAKE_SELF_SIGNAL: die by this signal, as if the host stopped the process (e.g. a shutdown).
  if (process.env.FAKE_SELF_SIGNAL) process.kill(process.pid, process.env.FAKE_SELF_SIGNAL);
  const sleep = Number(process.env.FAKE_SLEEP_MS ?? 0);
  // FAKE_MARKER: written only if the process is still alive when its sleep ends (i.e. it was not killed).
  setTimeout(() => { if (process.env.FAKE_MARKER) writeFileSync(process.env.FAKE_MARKER, 'survived'); process.exit(Number(process.env.FAKE_EXIT ?? 0)); }, sleep);
} else { console.error('unknown args', args); process.exit(2); }
