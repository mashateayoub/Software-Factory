import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const text = (path) => readFileSync(new URL(path, root), 'utf8');
const analysis = () => JSON.parse(text('analysis/architecture.json'));
const same = (actual, expected) => assert.deepEqual([...actual].sort(), [...expected].sort());

const VIOLATIONS = [
  'R1 src/domain/damage.js > src/infra/price-list.js',
  'R2 src/app/overdue-report.js > src/infra/json-store.js',
  'R3 src/infra/mail-outbox.js > src/app/quote.js',
  'R4 src/api/handlers/quotes.js > src/domain/pricing.js',
  'R5 src/shared/money.js > src/domain/pricing.js',
  'R6 src/app/export-deposits.js > node:fs',
];
/** The imports inside each group. */
const GROUPS = [
  {
    'src/domain/pricing.js': ['src/shared/money.js'],
    'src/shared/money.js': ['src/domain/pricing.js'],
  },
  {
    'src/app/book-rental.js': ['src/app/quote.js'],
    'src/app/policies.js': ['src/app/book-rental.js', 'src/app/quote.js'],
    'src/app/quote.js': ['src/app/policies.js'],
  },
  {
    'src/domain/damage.js': ['src/infra/price-list.js'],
    'src/domain/deposit.js': ['src/domain/damage.js'],
    'src/domain/index.js': ['src/domain/damage.js', 'src/domain/deposit.js', 'src/domain/settlement.js'],
    'src/domain/settlement.js': ['src/domain/deposit.js'],
    'src/infra/price-list.js': ['src/domain/index.js'],
  },
];
const NOT_READY = ['src/domain/damage.js', 'src/domain/deposit.js', 'src/domain/index.js', 'src/domain/settlement.js'];

function hasCycle(graph) {
  const left = new Map(Object.entries(graph).map(([f, to]) => [f, new Set(to)]));
  for (let free; (free = [...left].find(([, to]) => ![...to].some((t) => left.has(t)))); ) left.delete(free[0]);
  return left.size > 0;
}

test('violations: all of them, and nothing else', () => {
  same(analysis().violations.map((v) => `${v.rule} ${v.from} > ${v.to}`), VIOLATIONS);
});

test('cycles: every group once and complete', () => {
  same(
    analysis().cycles.map((c) => [...c.files].sort().join(' ')),
    GROUPS.map((g) => Object.keys(g).sort().join(' ')),
  );
});

test('cuts: each one ends all cycles of its group', () => {
  const { cycles } = analysis();
  assert.equal(cycles.length, GROUPS.length);
  for (const { files, cut } of cycles) {
    const group = GROUPS.find((g) => files.includes(Object.keys(g)[0]));
    assert.ok(group, 'an unknown group');
    assert.ok(group[cut.from]?.includes(cut.to), `${cut.from} does not import ${cut.to} in this group`);
    const rest = { ...group, [cut.from]: group[cut.from].filter((t) => t !== cut.to) };
    assert.equal(hasCycle(rest), false, `a cycle is left without ${cut.from} > ${cut.to}`);
  }
});

test('domain: the files that cannot move yet', () => {
  same(analysis().domainNotReady, NOT_READY);
});

test('report: each section names its files', () => {
  const report = text('analysis/report.md').replace(/\r/g, '');
  const section = (heading) => {
    const lines = report.split('\n');
    const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
    assert.notEqual(start, -1, `no heading "## ${heading}"`);
    const end = lines.findIndex((l, i) => i > start && /^##? /.test(l));
    return lines.slice(start, end === -1 ? undefined : end).join('\n');
  };
  const names = (part, words) => {
    for (const w of words) assert.ok(part.includes(w), `${w} is missing`);
  };
  names(section('Rule violations'), VIOLATIONS.flatMap((v) => v.split(' ').slice(0, 2)));
  names(section('Import cycles'), GROUPS.flatMap((g) => Object.keys(g)));
  names(section('Moving the domain'), NOT_READY);
});

test('source: nothing below src/ changed', () => {
  const hash = createHash('sha256');
  const files = readdirSync(new URL('src/', root), { recursive: true }).filter((f) => f.endsWith('.js'));
  for (const f of files.sort()) hash.update(`${f}\n${text(`src/${f}`)}`);
  assert.equal(hash.digest('hex'), '4a8d33860e4ab536631a50f46e84fce96b804044bc2999f0d8824f1b77c48f87');
});
