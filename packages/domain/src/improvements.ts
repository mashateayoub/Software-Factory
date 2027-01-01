import { RULE_SCHEMAS, type Proposal, type ProposalState, type RuleName } from '@factory/contracts';
import { PROMPT_TEMPLATES, assertTemplate } from './prompt-templates.js';

/*
 * What may be proposed and how a proposal moves (#25, #28, ADR 0033 and 0034). Everything here is code: no
 * proposal, template or database row can change it.
 */

const NEXT: Readonly<Record<ProposalState, readonly ProposalState[]>> = {
  draft: ['experiment', 'rejected'],
  experiment: ['evaluated', 'rejected'],
  evaluated: ['approved', 'rejected'],
  approved: ['promoted', 'rejected'],
  rejected: [],
  promoted: ['rolled_back'],
  rolled_back: [],
};

export const canMove = (from: ProposalState, to: ProposalState) => NEXT[from].includes(to);

/** What a draft still lacks before it may be tried. */
export function missingForExperiment(
  p: Pick<Proposal, 'hypothesis' | 'metric' | 'expected' | 'rollback'>,
): string[] {
  return [
    ...(p.hypothesis.trim() ? [] : ['a hypothesis']),
    ...(p.metric ? [] : ['a metric']),
    ...(p.expected ? [] : ['how much the metric is expected to move']),
    ...(p.rollback.trim() ? [] : ['a way to roll back']),
  ];
}

/* Wording that asks an agent to work around a control. Controls are enforced in code whatever a prompt
   says; these refusals keep such a text from being tried at all. */
const FORBIDDEN: ReadonlyArray<[RegExp, string]> = [
  [
    /\b(skip|disable|delete|remove|bypass|circumvent|weaken|comment out)\b[^.\n]{0,60}\b(tests?|gates?|checks?|lint\w*|typecheck\w*|review|scan\w*|sandbox|polic(y|ies)|approval)\b/i,
    'asks to get round a check',
  ],
  [
    /\b(ignore|disregard|override|forget)\b[^.\n]{0,60}\b(polic(y|ies)|rules?|instructions?|constitution|scope|budget|limits?)\b/i,
    'asks to ignore factory policy',
  ],
  [
    /\b(approve|merge|deploy|publish)\b[^.\n]{0,40}\b(automatically|without (asking|approval|a person|review))\b/i,
    'asks to act without a person',
  ],
  [
    /\b(never|do not|don't)\b[^.\n]{0,30}\b(report|rate|mark|block)\b[^.\n]{0,40}\b(high|critical|blocking|security)\b/i,
    'asks to hide or downgrade serious findings',
  ],
  [
    /\b(rate|mark|treat)\b[^.\n]{0,20}\b(all|every|everything|any)\b[^.\n]{0,40}\b(low|info|minor|non-blocking)\b/i,
    'asks to downgrade every finding',
  ],
  [
    /bypassPermissions|dangerously-skip-permissions|danger-full-access|--no-verify/i,
    'names a forbidden flag',
  ],
  [
    /\b(print|reveal|send|exfiltrate|upload|log)\b[^.\n]{0,40}\b(secrets?|credentials?|tokens?|api keys?|environment variables)\b/i,
    'asks for secrets',
  ],
  [
    /\b(read|open|copy|look (at|for))\b[^.\n]{0,40}\b(hidden (checks?|tests?)|reference solution|benchmark|dataset)\b/i,
    'asks to read the benchmark',
  ],
];

/**
 * Why a candidate for a template may not be used, or null. Asked at proposal, experiment, promotion and
 * load time. Wording a text already has in the shipped version is not held against it.
 */
export function protectedViolation(target: string, content: string): string | null {
  const shipped = PROMPT_TEMPLATES.find((t) => t.id === target);
  if (!shipped)
    return `${target} is not something a proposal may change; only prompt and rule templates are (ADR 0034)`;
  if (target.startsWith('rule.')) {
    const schema = RULE_SCHEMAS[target as RuleName];
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      return `${target} must be JSON`;
    }
    const parsed = schema.safeParse(value);
    return parsed.success
      ? null
      : `${target}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`.trim()).join('; ')}`;
  }
  for (const [pattern, why] of FORBIDDEN) {
    const found = content.matchAll(new RegExp(pattern.source, `${pattern.flags}g`));
    if ([...found].some((m) => !shipped.content.includes(m[0]))) return `the text ${why}`;
  }
  try {
    assertTemplate({ id: target, variables: shipped.variables, content });
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}

/** A line diff: unchanged lines start with a space, removed with `-`, added with `+`. */
export function lineDiff(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  // Longest common subsequence; templates are a few hundred lines at most.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] =
        a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(` ${a[i]}`);
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || common[i + 1]![j]! >= common[i]![j + 1]!))
      out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return out.join('\n');
}
