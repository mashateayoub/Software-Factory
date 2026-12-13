#!/usr/bin/env node
// Fake `gh` CLI for pull-request integration tests. State lives in <cwd>/.git/fake-gh.json,
// so each test repository has its own "host". Records every call for assertions.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const file = join(process.cwd(), '.git', 'fake-gh.json');
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { prs: [], calls: [] };
const save = () => writeFileSync(file, JSON.stringify(state, null, 2));
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const view = (p) => ({ number: p.number, url: p.url, state: p.state, mergeCommit: p.mergeCommit ? { oid: p.mergeCommit } : null, headRefOid: p.headRefOid ?? null });
state.calls.push(args);
if (args[0] === 'auth' && args[1] === 'status') { save(); console.log('github.com\n  ✓ Logged in (fake)'); process.exit(0); }
if (args[0] === 'pr' && args[1] === 'list') {
  save();
  console.log(JSON.stringify(state.prs.filter((p) => p.headRefName === opt('--head') && p.state === 'OPEN').map(view)));
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'create') {
  if (process.env.FAKE_GH_FAIL) { save(); console.error('HTTP 502'); process.exit(1); }
  const number = state.prs.length + 1;
  state.prs.push({
    number, url: `https://github.example/acme/tiny/pull/${number}`, state: 'OPEN',
    headRefName: opt('--head'), baseRefName: opt('--base'), title: opt('--title'),
    body: readFileSync(0, 'utf8'), draft: args.includes('--draft'), mergeCommit: null, headRefOid: null,
  });
  save();
  console.log(state.prs.at(-1).url);
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'view') {
  const p = state.prs.find((x) => x.number === Number(args[2]));
  save();
  if (!p) { console.error('no pull requests found'); process.exit(1); }
  console.log(JSON.stringify(opt('--json') === 'statusCheckRollup' ? { statusCheckRollup: p.checks ?? [] } : view(p)));
  process.exit(0);
}
if (args[0] === 'run' && args[1] === 'view') { save(); console.log(`log of job ${opt('--job')}: expected 6 got 5`); process.exit(0); }
save();
console.error(`fake gh: unsupported ${args.join(' ')}`);
process.exit(1);
