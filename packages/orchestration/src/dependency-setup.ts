/*
 * How the dependencies of an existing repository are installed before its gates run. Gates have no
 * network, so a command that needs a package fails unless a setup command brought it (ADR 0024).
 */

type Text = (path: string) => string | undefined;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text: string, name: string) =>
  new RegExp(`(?:^|[^\\w-])${escape(name)}(?![\\w-])`, 'im').test(text);

/** One table of a TOML file, as text. */
const table = (toml: string, name: string) =>
  new RegExp(`^\\[${escape(name)}\\][^\\n]*\\n((?:(?!\\[[\\w"'.-]+\\]\\s*(?:#.*)?$).*(?:\\n|$))*)`, 'm').exec(
    toml,
  )?.[1] ?? '';

/** `name = [ … ]` entries of a table. A bracket inside a string, as in "uvicorn[standard]", is text. */
const lists = (text: string) =>
  [...text.matchAll(/^\s*["']?([\w.-]+)["']?\s*=\s*\[((?:"[^"\n]*"|'[^'\n]*'|#.*|[^\]"'#])*)\]/gm)].map(
    (m) => ({
      name: m[1]!,
      text: m[2]!,
    }),
  );

/**
 * One pip command: the requirement files, the project itself when it can be built, and the tools the
 * gates call when neither of those brings them (dependency groups, Poetry groups).
 */
export function pythonSetup(paths: readonly string[], text: Text, tools: readonly string[]): string[] | null {
  const files = paths.filter((p) =>
    /^(?:dev-|test-)?requirements(?:[-_.](?:dev|test|tests|ci|lint))?\.txt$/.test(p),
  );
  const args = files.sort().flatMap((f) => ['-r', f]);
  let brought = files.map((f) => text(f) ?? '').join('\n');
  const toml = text('pyproject.toml') ?? '';
  if (/^\[build-system\]/m.test(toml) && /^\[(?:project|tool\.poetry)\]/m.test(toml)) {
    const extras = lists(table(toml, 'project.optional-dependencies')).filter((l) =>
      tools.some((t) => mentions(l.text, t)),
    );
    args.push('-e', extras.length ? `.[${extras.map((x) => x.name).join(',')}]` : '.');
    brought += [...lists(table(toml, 'project')).filter((l) => l.name === 'dependencies'), ...extras]
      .map((l) => `\n${l.text}`)
      .join('');
  }
  args.push(...tools.filter((t) => !mentions(brought, t)));
  return args.length ? ['python', '-m', 'pip', 'install', ...args] : null;
}

/**
 * npm, pnpm or yarn exactly as the lockfile says. The image only has npm, so the others are started
 * through npx. Null when there is no safe proposal: a person has to say how it is installed.
 */
export function nodeSetup(
  has: (path: string) => boolean,
  text: Text,
  packageManager: string,
): string[] | null {
  const pinned = /^(pnpm|yarn)@(\d+\.\d+\.\d+)/.exec(packageManager);
  if (has('pnpm-lock.yaml')) {
    const lock = /^lockfileVersion:\s*['"]?(\d+)/m.exec(text('pnpm-lock.yaml') ?? '')?.[1];
    const version = pinned?.[1] === 'pnpm' ? pinned[2] : lock === '6' ? '8' : lock === '5' ? '7' : '10';
    return ['npx', '--yes', `pnpm@${version}`, 'install', '--frozen-lockfile'];
  }
  if (has('yarn.lock'))
    // Later versions of yarn install without node_modules unless told otherwise.
    return /^# yarn lockfile v1/m.test(text('yarn.lock') ?? '')
      ? [
          'npx',
          '--yes',
          `yarn@${pinned?.[1] === 'yarn' ? pinned[2] : '1.22.22'}`,
          'install',
          '--frozen-lockfile',
        ]
      : null;
  return has('package-lock.json') ? ['npm', 'ci'] : null;
}
