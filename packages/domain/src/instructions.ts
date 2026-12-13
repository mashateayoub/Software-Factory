import {
  FactoryError,
  type ArchitectureRule,
  type GateCommandSpec,
  type TestMatrixEntry,
} from '@factory/contracts';

const BEGIN = '<!-- software-factory:begin -->';
const END = '<!-- software-factory:end -->';

export interface InstructionSource {
  name: string;
  description: string;
  gates: readonly GateCommandSpec[];
  setup: readonly string[];
  rules: readonly ArchitectureRule[];
  tests: readonly TestMatrixEntry[];
  /** Active entries, in a stable order. */
  knowledge: ReadonlyArray<{
    kind: 'convention' | 'decision' | 'skill' | 'lesson';
    title: string;
    body: string;
    appliesTo: readonly string[];
  }>;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const code = (globs: readonly string[]) => globs.map((g) => `\`${g}\``).join(', ');
const ruleText = (r: ArchitectureRule) =>
  r.kind === 'no-cycles'
    ? `No import cycles in ${code(r.within)}`
    : r.kind === 'entry'
      ? `Import ${code([r.area])} only through ${code(r.entry)}`
      : `${code(r.from)} ${r.kind === 'only' ? 'may import only' : 'must not import'} ${code(r.to)}`;

/** What everyone working in the project has to know: the text of AGENTS.md between the markers. */
export function instructionText(s: InstructionSource): string {
  const entries = (kind: 'convention' | 'decision') =>
    s.knowledge
      .filter((k) => k.kind === kind)
      .flatMap((k) => [
        `### ${oneLine(k.title)}`,
        '',
        ...(k.appliesTo.length ? [`Applies to: ${code(k.appliesTo)}`, ''] : []),
        // Headings inside an entry must not end the section they are in.
        k.body.trim().replace(/^(#{1,3})(?=\s)/gm, '####'),
        '',
      ]);
  const section = (title: string, lines: string[]) => (lines.length ? [`## ${title}`, '', ...lines] : []);
  const description = oneLine(s.description);
  return [
    `# ${oneLine(s.name)}`,
    '',
    ...(description ? [description, ''] : []),
    ...section('Checks', [
      ...(s.gates.length
        ? [
            'Run these before you call a change finished:',
            '',
            '```sh',
            ...(s.setup.length ? [s.setup.join(' ')] : []),
            ...s.gates.map((g) => g.argv.join(' ')),
            '```',
            '',
          ]
        : []),
    ]),
    ...section(
      'Tests',
      s.tests.filter((t) => t.required).length
        ? [
            ...s.tests.filter((t) => t.required).map((t) => `- ${t.type}: ${oneLine(t.reason)}`),
            '- Never remove, skip or weaken a test to make a change pass.',
            '',
          ]
        : [],
    ),
    ...section(
      'Architecture rules',
      s.rules.length
        ? [...s.rules.map((r) => `- ${ruleText(r)}. ${oneLine(r.reason).replace(/\.$/, '')}.`), '']
        : [],
    ),
    ...section('Conventions', entries('convention')),
    ...section('Decisions', entries('decision')),
  ]
    .join('\n')
    .trim();
}

const NOTE =
  'Written by the Software Factory from the project knowledge. Change it there; text outside these markers is yours.';

/** Put `text` into the managed section of a file. Everything outside the markers stays byte for byte. */
export function withManagedSection(existing: string | null, text: string, file: string): string {
  const block = `${BEGIN}\n<!-- ${NOTE} -->\n\n${text}\n\n${END}`;
  if (existing === null || !existing.trim()) return `${block}\n`;
  const [starts, ends] = [existing.split(BEGIN).length - 1, existing.split(END).length - 1];
  if (!starts && !ends) return `${existing}${existing.endsWith('\n') ? '' : '\n'}\n${block}\n`;
  const [from, to] = [existing.indexOf(BEGIN), existing.indexOf(END)];
  if (starts !== 1 || ends !== 1 || to < from)
    throw new FactoryError(
      'VALIDATION_FAILED',
      `the markers of the managed section in ${file} are damaged: repair or remove them by hand`,
    );
  return existing.slice(0, from) + block + existing.slice(to + END.length);
}

export const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'] as const;
/** Claude Code reads CLAUDE.md, the others AGENTS.md. One text, one reference to it. */
export const sectionFor = (file: (typeof INSTRUCTION_FILES)[number], text: string) =>
  file === 'AGENTS.md' ? text : 'The instructions for this project are shared by all agents:\n\n@AGENTS.md';
