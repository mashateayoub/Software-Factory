import type { GateCommandSpec, TestReport } from '@factory/contracts';
import type { GateExecutor } from './sandbox.js';

/** What a test run actually did. `null` totals mean it could not be told. */
export interface TestCounts {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  failures: string[];
}

const MAX_FAILURES = 20;
const num = (v: string | undefined) => Number(v ?? 0) || 0;
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const unescape = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

function junit(text: string): TestCounts {
  if (!/<testsuites?\b/.test(text)) throw new Error('not a JUnit report');
  const out: TestCounts = { total: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
  // Counted from the cases themselves: the totals on the suites are optional and often wrong.
  for (const m of text.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[2] ?? '';
    out.total++;
    if (/<(?:failure|error)\b/.test(body)) {
      out.failed++;
      out.failures.push(
        unescape([attr(m[1]!, 'classname'), attr(m[1]!, 'name')].filter(Boolean).join(' > ')),
      );
    } else if (/<skipped\b/.test(body)) out.skipped++;
    else out.passed++;
  }
  return out;
}

interface VitestJson {
  testResults?: Array<{ assertionResults?: Array<{ status: string; fullName: string }> }>;
}
/** Vitest and Jest write the same structure. */
function vitest(text: string): TestCounts {
  const files = (JSON.parse(text) as VitestJson).testResults;
  if (!Array.isArray(files)) throw new Error('not a Vitest or Jest JSON report');
  const cases = files.flatMap((f) => f.assertionResults ?? []);
  const failed = cases.filter((c) => c.status === 'failed');
  const passed = cases.filter((c) => c.status === 'passed').length;
  return {
    total: cases.length,
    passed,
    failed: failed.length,
    skipped: cases.length - passed - failed.length,
    failures: failed.map((c) => c.fullName),
  };
}

interface PlaywrightSuite {
  title?: string;
  suites?: PlaywrightSuite[];
  specs?: Array<{ title: string; ok: boolean; tests: Array<{ status: string }> }>;
}
function playwright(text: string): TestCounts {
  const { suites } = JSON.parse(text) as { suites?: PlaywrightSuite[] };
  if (!Array.isArray(suites)) throw new Error('not a Playwright JSON report');
  const out: TestCounts = { total: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
  const visit = (s: PlaywrightSuite): void => {
    for (const spec of s.specs ?? [])
      for (const t of spec.tests) {
        out.total++;
        if (t.status === 'skipped') out.skipped++;
        else if (t.status === 'unexpected') {
          out.failed++;
          out.failures.push(spec.title);
        } else out.passed++;
      }
    s.suites?.forEach(visit);
  };
  suites.forEach(visit);
  return out;
}

export function parseTestReport(format: TestReport['format'], text: string): TestCounts {
  const r = format === 'junit' ? junit(text) : format === 'vitest-json' ? vitest(text) : playwright(text);
  return { ...r, failures: r.failures.slice(0, MAX_FAILURES) };
}

// Test names are arbitrary text, so only the runner's own summary lines are trusted: whole lines, last one wins.
const SUMMARIES: Array<(out: string) => TestCounts | null> = [
  // node:test (TAP or spec reporter)
  (o) => {
    const get = (k: string) => [...o.matchAll(new RegExp(`^(?:#|ℹ) ${k} (\\d+)$`, 'gm'))].at(-1)?.[1];
    if (get('tests') === undefined) return null;
    return counts(
      num(get('pass')),
      num(get('fail')),
      num(get('skipped')) + num(get('todo')),
      num(get('tests')),
    );
  },
  // Vitest: "Tests  2 failed | 30 passed | 1 skipped (33)"; Jest: "Tests: 1 failed, 2 passed, 3 total"
  (o) => {
    const line = [...o.matchAll(/^\s*Tests:?\s+(.*(?:\(\d+\)|\d+ total))\s*$/gm)].at(-1)?.[1];
    if (!line) return /^\s*No test files? found/m.test(o) ? counts(0, 0, 0, 0) : null;
    const n = (k: string) => num(new RegExp(`(\\d+) ${k}`).exec(line)?.[1]);
    return counts(
      n('passed') + n('expected fail'),
      n('failed'),
      n('skipped') + n('todo'),
      num(/\((\d+)\)|(\d+) total/.exec(line)?.slice(1).find(Boolean)),
    );
  },
  // pytest: "==== 3 passed, 1 skipped in 0.12s ===="
  (o) => {
    const line = [...o.matchAll(/^=*\s*((?:\d+ \w+(?:, )?)+|no tests ran) in [\d.]+s.*$/gm)].at(-1)?.[1];
    if (!line) return null;
    const n = (k: string) => num(new RegExp(`(\\d+) ${k}`).exec(line)?.[1]);
    return counts(n('passed') + n('xpassed'), n('failed') + n('error'), n('skipped') + n('xfailed'));
  },
  // go test -v
  (o) => {
    const n = (k: string) => o.match(new RegExp(`^--- ${k}: `, 'gm'))?.length ?? 0;
    const total = n('PASS') + n('FAIL') + n('SKIP');
    return total ? counts(n('PASS'), n('FAIL'), n('SKIP')) : null;
  },
  // go test, one line for each package. It does not say how many tests ran, but it does say when none did.
  (o) => {
    const packages = [...o.matchAll(/^(?:(?:ok|FAIL|\?) *\t\S+\t.*|\t\S+\t+coverage: .*)$/gm)].map(
      (m) => m[0],
    );
    // With -cover, a package without test files is a line of its own that starts with a tab.
    const none = (l: string) => l.startsWith('\t') || /\[no test(?: files|s to run)\]\s*$/.test(l);
    return packages.length && packages.every(none) ? counts(0, 0, 0) : null;
  },
];
function counts(
  passed: number,
  failed: number,
  skipped: number,
  total = passed + failed + skipped,
): TestCounts {
  return { total, passed, failed, skipped, failures: [] };
}

/** Counts from what a test runner prints at the end, for commands without a report file. */
export function countsFromOutput(output: string): TestCounts | null {
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  for (const read of SUMMARIES) {
    const r = read(plain);
    if (r) return r;
  }
  return null;
}

/** Names of failed tests in the output of common runners: TAP, Vitest, Jest, Playwright, pytest, go test. */
export function failuresFromOutput(output: string): string[] {
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  const names = [
    ...plain.matchAll(/^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/gm),
    ...plain.matchAll(/^\s*[×✕✖✘]\s+(.+?)(?:\s+\(?[\d.]+\s?m?s\)?)?$/gm),
    ...plain.matchAll(/^FAILED \S+::(\w+)/gm),
    ...plain.matchAll(/^\s*--- FAIL: (\w+)/gm),
  ].map((m) => m[1]!.trim());
  return [...new Set(names)].slice(0, 200);
}

/** Lines added by a patch, by file. */
export type AddedLines = ReadonlyMap<string, ReadonlySet<number>>;

/** How much of the change the tests executed, from an lcov file. Only lines lcov knows about count. */
export function changedLineCoverage(
  lcov: string,
  added: AddedLines,
): { covered: number; total: number } | null {
  if (!/^SF:/m.test(lcov)) return null;
  let covered = 0;
  let total = 0;
  for (const record of lcov.split('end_of_record')) {
    const file = /^SF:(.+)$/m.exec(record)?.[1]?.trim();
    if (!file) continue;
    // lcov paths are absolute or relative to the project
    const lines = [...added].find(([p]) => file === p || file.endsWith(`/${p}`))?.[1];
    if (!lines) continue;
    for (const m of record.matchAll(/^DA:(\d+),(\d+)/gm))
      if (lines.has(Number(m[1]))) {
        total++;
        if (Number(m[2]) > 0) covered++;
      }
  }
  return { covered, total };
}

/** What a test command did: from its report file when it has one, else from its output. */
export async function readTests(cmd: GateCommandSpec, stdout: string, executor: GateExecutor) {
  if (!cmd.report) return { counts: countsFromOutput(stdout) };
  const text = await executor.read(cmd.report.path);
  if (text === null)
    return { counts: countsFromOutput(stdout), unreadable: `no test report at ${cmd.report.path}` };
  try {
    return { counts: parseTestReport(cmd.report.format, text) };
  } catch {
    return {
      counts: countsFromOutput(stdout),
      unreadable: `the test report at ${cmd.report.path} is not readable as ${cmd.report.format}`,
    };
  }
}
