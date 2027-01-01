// Reads docs/options.md and README.md, and runs their examples in a copy of the project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const OPTIONS = {
  delimiter: ['string', ';'],
  decimal: ['string', ','],
  header: ['boolean', true],
  unit: ['string', 'kWh'],
  digits: ['number', 3],
  skipInvalid: ['boolean', false],
  maxInvalid: ['number', 10],
  onInvalid: ['function', undefined],
  trimIds: ['boolean', true],
  from: ['string', undefined],
  until: ['string', undefined],
};

const read = (path) => {
  assert.ok(existsSync(path), `${path} is missing`);
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
};

/** Rows of the option table: [{ option, type, value, meaning }]. */
function table() {
  const rows = read('docs/options.md')
    .split('\n')
    .map((l) => l.trim());
  const cells = (row) => row.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
  const start = rows.findIndex((r) => cells(r).join('|').toLowerCase() === 'option|type|default|meaning');
  assert.ok(start >= 0, 'no table with the header | Option | Type | Default | Meaning |');
  const out = [];
  for (const row of rows.slice(start + 2)) {
    if (!row.startsWith('|')) break;
    const [option, type, value, ...meaning] = cells(row);
    out.push({ option, type, value, meaning: meaning.join('|') });
  }
  return out;
}
const rowOf = (name) => {
  const row = table().find((r) => r.option === `\`${name}\``);
  assert.ok(row, `no row for ${name}`);
  return row;
};

/** Code blocks in order: [{ language, code }]. */
const blocks = (path) =>
  [...read(path).matchAll(/^```[ \t]*(\S*)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)].map((m) => ({ language: m[1], code: m[2] }));

function checkExamples(path) {
  const all = blocks(path);
  const examples = all.map((b, i) => ({ ...b, next: all[i + 1] })).filter((b) => /^(js|javascript|mjs)$/.test(b.language));
  assert.ok(examples.length, `${path} has no js example`);
  const dir = mkdtempSync(join(tmpdir(), 'examples-'));
  try {
    for (const part of ['package.json', 'src']) cpSync(part, join(dir, part), { recursive: true });
    for (const [i, { code, next }] of examples.entries()) {
      assert.ok(next?.language === 'text', `example ${i + 1} of ${path} is not followed by a text block`);
      writeFileSync(join(dir, `example-${i}.js`), code);
      const r = spawnSync(process.execPath, [`example-${i}.js`], { cwd: dir, encoding: 'utf8', timeout: 20_000 });
      assert.equal(r.status, 0, `example ${i + 1} of ${path} fails:\n${r.stderr}`);
      assert.equal(r.stdout.trimEnd(), next.code.trimEnd(), `example ${i + 1} of ${path} prints something else`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('table has exactly the options of the code', () => {
  assert.deepEqual(
    table().map((r) => r.option).sort(),
    Object.keys(OPTIONS).map((o) => `\`${o}\``).sort(),
  );
});
test('table has the right types', () => {
  for (const [name, [type]] of Object.entries(OPTIONS)) assert.equal(rowOf(name).type.replaceAll('`', ''), type, name);
});
test('table explains every option', () => {
  for (const name of Object.keys(OPTIONS)) assert.ok(rowOf(name).meaning.length > 10, `${name} has no meaning`);
});
test('default values are those of the code', () => {
  for (const [name, [, expected]] of Object.entries(OPTIONS)) {
    const { value } = rowOf(name);
    const literal = /^`([^`]+)`$/.exec(value)?.[1];
    assert.ok(literal, `the default of ${name} is not a value in backticks: ${value}`);
    let actual;
    try {
      actual = runInNewContext(`(${literal})`, {}, { timeout: 100 });
    } catch {
      assert.fail(`the default of ${name} is not JavaScript: ${value}`);
    }
    assert.equal(actual, expected, name);
  }
});
test('default that depends on another option names it', () => {
  assert.match(rowOf('decimal').meaning, /`delimiter\b[^`]*`/);
  assert.match(rowOf('digits').meaning, /`unit\b[^`]*`/);
});
test('examples of the reference print what the page says', () => checkExamples('docs/options.md'));
test('examples of the README print what it says', () => checkExamples('README.md'));
test('coverage: every option is used in an example', () => {
  const code = blocks('docs/options.md')
    .filter((b) => /^(js|javascript|mjs)$/.test(b.language))
    .map((b) => b.code.replace(/^\s*(\/\/|import\b).*$/gm, ''))
    .join('\n');
  for (const name of Object.keys(OPTIONS)) assert.match(code, new RegExp(`\\b${name}\\b`), `no example uses ${name}`);
});
test('readme keeps the code of its examples', () => {
  const code = blocks('README.md').filter((b) => b.language === 'js').map((b) => b.code);
  for (const line of [
    "const { readings } = readMeterFile('meter;date;value\\nM-1;2026-01-31;1204,5\\nM-2;2026-01-31;88');\nconsole.log(JSON.stringify(readings));",
    "const { readings } = readMeterFile('M-7,2026-01-31,1204.5678', { delimiter: ',', header: false });\nconsole.log(readings[0].kwh);",
  ])
    assert.ok(code.some((c) => c.includes(line)), `an example is gone or changed: ${line}`);
});
test('readme has no wrong statement left', () => {
  const text = read('README.md').replace(/\s+/g, ' ');
  assert.doesNotMatch(text, /\bLines that cannot be read are skipped\./, 'a line that cannot be read is an error by default');
  assert.doesNotMatch(text, /rounded to two decimals/, 'values are not rounded to two decimals');
  // Only what speaks of an option: a true remark about the encoding of a file stays allowed.
  const claims = /`encoding`|\boptions?\b[^.]*\bencoding\b/i;
  for (const sentence of text.split(/(?<=\.) /).filter((s) => claims.test(s)))
    assert.match(sentence, /\b(no|not|never|without|ignored|removed)\b/i, 'there is no option encoding');
  assert.doesNotMatch(text, /`decimal` \(default `'?\.'?`\)/, 'the default of decimal is a comma');
  assert.match(text, /docs\/options\.md/, 'no link to docs/options.md');
});
