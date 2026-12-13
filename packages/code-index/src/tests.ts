import { createHash } from 'node:crypto';
import ts from 'typescript';
import { isModule, parseSource } from './modules.js';

export interface TestCase {
  name: string;
  skipped: boolean;
  /** Assertions inside the test; a drop means it checks less than before. */
  assertions: number;
  /** Its code without layout, to recognise exactly this version of it. */
  code: string;
}

export const isTestFile = (path: string) =>
  !path.split('/').includes('node_modules') &&
  (/(?:^|\/)(?:test|tests|__tests__|spec|e2e)\//.test(path) ||
    /[._-](?:test|spec)\.[cm]?[jt]sx?$/.test(path) ||
    /(?:^|\/)test_[^/]*\.py$|_test\.py$|_test\.go$/.test(path)) &&
  (isModule(path) || /\.(?:py|go)$/.test(path));

const CALL = /^(?:it|test|specify)$/;
const ASSERT = /\b(?:expect|assert)\w*(?:\.\w+)*\s*\(/g;
const bare = (text: string) => text.replace(/\s+/g, ' ').trim();
const count = (text: string) => text.match(ASSERT)?.length ?? 0;

function javascriptTests(path: string, text: string): TestCase[] {
  const sf = parseSource(path, text);
  const out: TestCase[] = [];
  const visit = (n: ts.Node, suite: string[], skipped: boolean): void => {
    if (ts.isCallExpression(n)) {
      // it(…), it.skip(…), test.describe.skip(…), it.each([…])(…)
      const callee = (ts.isCallExpression(n.expression) ? n.expression.expression : n.expression)
        .getText(sf)
        .split('.');
      const [name, body] = [n.arguments[0], n.arguments.at(-1)];
      const isSuite = callee.includes('describe') || callee[0] === 'suite';
      const isTest = CALL.test(callee[0]!) && !isSuite;
      if ((isSuite || isTest) && name && (ts.isStringLiteralLike(name) || ts.isTemplateExpression(name))) {
        const title = ts.isStringLiteralLike(name) ? name.text : name.getText(sf);
        const options = n.arguments[1]?.getText(sf) ?? '';
        const off =
          skipped ||
          callee.some((c) => /^(?:skip|todo|fixme|fails)$/.test(c)) ||
          (n.arguments.length > 2 && /\b(?:skip|todo)\s*:\s*(?!false)/.test(options)) ||
          // it('name') without a body is a placeholder
          (isTest && n.arguments.length === 1);
        if (isTest) {
          out.push({
            name: [...suite, title].join(' > '),
            skipped: off || /\b(?:t|ctx|context)\.(?:skip|todo)\(/.test(body?.getText(sf) ?? ''),
            assertions: count(body?.getText(sf) ?? ''),
            code: bare(n.getText(sf)),
          });
          return;
        }
        ts.forEachChild(n, (c) => visit(c, [...suite, title], off));
        return;
      }
    }
    ts.forEachChild(n, (c) => visit(c, suite, skipped));
  };
  visit(sf, [], false);
  return out;
}

/** Python and Go tests, split at their definitions. */
function definedTests(text: string, start: RegExp, skip: RegExp, before: RegExp | null): TestCase[] {
  const lines = text.split('\n');
  const at = lines.flatMap((l, i) => (start.test(l) ? [i] : []));
  return at.map((i, n) => {
    const body = lines.slice(i, at[n + 1] ?? lines.length).join('\n');
    const decorators: string[] = [];
    for (let j = i - 1; before && j >= 0 && before.test(lines[j]!); j--) decorators.push(lines[j]!);
    return {
      name: start.exec(lines[i]!)![1]!,
      skipped: skip.test(body) || decorators.some((d) => /skip|xfail/.test(d)),
      code: bare([...decorators, body].join('\n')),
      assertions: count(body) + (body.match(/^\s*assert\s|\bt\.(?:Error|Fatal)f?\(/gm)?.length ?? 0),
    };
  });
}

/** The tests a file declares. Nothing is executed, so generated names appear as written. */
export function testCases(path: string, text: string): TestCase[] {
  if (path.endsWith('.py'))
    return definedTests(
      text,
      /^\s*(?:async\s+)?def (test_\w+)/,
      /pytest\.(?:skip|xfail)\(|self\.skipTest\(/,
      /^\s*@/,
    );
  if (path.endsWith('.go')) return definedTests(text, /^func (Test\w+)\(/, /\bt\.Skip(?:f|Now)?\(/, null);
  return javascriptTests(path, text);
}

export interface WeakenedTest {
  /**
   * What a person accepts, as `kind:file:name#fingerprint`. The same weakening has the same id in every
   * run; the fingerprint is of the code before and after, so weakening the test further is another one.
   */
  id: string;
  kind: 'removed' | 'skipped' | 'fewer-assertions';
  name: string;
  file: string;
}

/**
 * Tests that check less after a change than before. Compared by name over all the files, so moving a
 * test is not removing it.
 */
export function weakenedTests(
  base: ReadonlyArray<{ path: string; text: string }>,
  head: ReadonlyArray<{ path: string; text: string }>,
): WeakenedTest[] {
  const after = new Map<string, TestCase[]>();
  for (const f of head)
    for (const t of testCases(f.path, f.text)) after.set(t.name, [...(after.get(t.name) ?? []), t]);
  const out: WeakenedTest[] = [];
  for (const f of base)
    for (const t of testCases(f.path, f.text)) {
      if (t.skipped) continue; // it checked nothing before either
      const same = after.get(t.name);
      // The same name may exist several times: each earlier test uses up one.
      const now = same?.find((x) => !x.skipped && x.assertions >= t.assertions) ?? same?.[0];
      if (now) same!.splice(same!.indexOf(now), 1);
      const kind = !now
        ? 'removed'
        : now.skipped
          ? 'skipped'
          : now.assertions < t.assertions
            ? 'fewer-assertions'
            : null;
      if (!kind) continue;
      const change = createHash('sha256')
        .update(`${t.code}\0${now?.code ?? ''}`)
        .digest('hex')
        .slice(0, 12);
      let id = `${kind}:${f.path}:${t.name}#${change}`;
      // Two identical tests in one file: each is accepted by itself.
      for (let n = 2; out.some((w) => w.id === id); n++) id = `${kind}:${f.path}:${t.name}#${change}-${n}`;
      out.push({ id, kind, name: t.name, file: f.path });
    }
  return out;
}
