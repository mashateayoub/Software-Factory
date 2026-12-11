#!/usr/bin/env node
// Fake `codex` CLI for adapter tests. Driven by FAKE_* env vars.
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.FAKE_ARGV_OUT) writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify(args));
if (args[0] === '--version') { console.log('codex-cli 0.174.0'); process.exit(0); }
if (args[0] === 'sandbox') { if (process.env.FAKE_SANDBOX === 'broken') { console.error('bwrap: No permissions to create new namespace'); process.exit(1); } process.exit(0); }
if (args[0] === 'login' && args[1] === 'status') { console.log(process.env.FAKE_AUTH === 'none' ? 'Not logged in' : 'Logged in using ChatGPT'); process.exit(process.env.FAKE_AUTH === 'none' ? 1 : 0); }
if (args[0] === 'exec' && args.includes('--help')) { console.log('Usage: codex exec [OPTIONS] [PROMPT]\nCommands:\n  resume\n  --json\n  --output-schema <FILE>\n  -s, --sandbox <SANDBOX_MODE>' + (process.env.FAKE_OLD_HELP ? '' : '\n      --ignore-user-config')); process.exit(0); }
if (args[0] === 'features' && args[1] === 'list') { console.log('apps          stable  true\nhooks         stable  true\nplugins       stable  true\nshell_tool    stable  true'); process.exit(0); }
if (args[0] === 'exec') {
  const stdin = readFileSync(0, 'utf8');
  if (process.env.FAKE_STDIN_OUT) writeFileSync(process.env.FAKE_STDIN_OUT, stdin);
  const lines = process.env.FAKE_FIXTURE ? readFileSync(process.env.FAKE_FIXTURE, 'utf8').split('\n').filter(Boolean) : [];
  const o = args.indexOf('--output-last-message');
  let last = '';
  for (const l of lines) {
    console.log(l);
    try { const e = JSON.parse(l); if (e.type === 'item.completed' && e.item?.type === 'agent_message') last = e.item.text; } catch {}
  }
  if (o >= 0 && last) writeFileSync(args[o + 1], last);
  // FAKE_SELF_SIGNAL: die by this signal, as if the host stopped the process (e.g. a shutdown).
  if (process.env.FAKE_SELF_SIGNAL) process.kill(process.pid, process.env.FAKE_SELF_SIGNAL);
  const sleep = Number(process.env.FAKE_SLEEP_MS ?? 0);
  // FAKE_MARKER: written only if the process is still alive when its sleep ends (i.e. it was not killed).
  setTimeout(() => { if (process.env.FAKE_MARKER) writeFileSync(process.env.FAKE_MARKER, 'survived'); process.exit(Number(process.env.FAKE_EXIT ?? 0)); }, sleep);
} else { console.error('unknown args', args); process.exit(2); }
