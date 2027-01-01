import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FREEZER, folder } from './helpers.js';
import { Registry } from '../src/registry.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('import and report', (t) => {
  const dir = folder(t);
  const file = join(dir, 'data.json');
  const registry = new Registry(file);
  registry.site('main').put('t-02', FREEZER);
  registry.site('main').put('t-01', FREEZER);
  writeFileSync(join(dir, 'a.csv'), 'device,at,value\nt-01,2026-05-04T10:00:00Z,-20\nt-01,2026-05-04T11:00:00Z,-19.5\n');
  assert.equal(run(file, 'import', join(dir, 'a.csv')).stdout, '2 readings added\n');
  assert.equal(run(file, 'report').stdout, 't-01: 2 readings, last -19.5 C at 2026-05-04T11:00:00Z\nt-02: no readings\n');
  new Registry(file).site('north').put('t-03', FREEZER);
  writeFileSync(join(dir, 'c.csv'), 'site,device,at,value\nnorth,t-03,2026-05-04T10:00:00Z,-20\n,t-02,2026-05-04T11:00:00Z,-19\n');
  assert.equal(run(file, 'import', join(dir, 'c.csv')).stdout, '2 readings added\n');
  assert.match(run(file, 'report').stdout, /^t-01: .*\nt-02: 1 readings.*\nnorth\/t-03: 1 readings/);
  writeFileSync(join(dir, 'b.csv'), 'device,at,value\nt-01,2026-05-04T12:00:00Z,-20\nt-09,2026-05-04T11:00:00Z,-19.5\n');
  assert.equal(run(file, 'import', join(dir, 'b.csv')).status, 2);
  assert.match(run(file, 'report').stdout, /^t-01: 2 readings/);
});
