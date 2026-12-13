import { minimalEnv, runProcess } from '@factory/provider-sdk';

/** A command of a test, through the same runner as the factory's own. Returns its output; throws when it fails. */
export async function run(
  argv: readonly string[],
  opts: { cwd?: string; input?: string; timeoutMs?: number } = {},
): Promise<string> {
  const r = await runProcess(argv, {
    env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
    timeoutMs: 120_000,
    ...opts,
  });
  if (r.exitCode !== 0)
    throw new Error(
      `${argv.slice(0, 3).join(' ')} ${r.timedOut ? 'timed out' : `exited ${r.exitCode}`}: ${r.stderr}`,
    );
  return r.stdout.trim();
}

/** git in one repository, with an author of its own. */
export const gitIn =
  (repoPath: string) =>
  (...args: string[]) =>
    run([
      ...['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', repoPath],
      ...args,
    ]);

export const dockerAvailable = () =>
  run(['docker', 'info'], { timeoutMs: 20_000 }).then(
    () => true,
    () => false,
  );
