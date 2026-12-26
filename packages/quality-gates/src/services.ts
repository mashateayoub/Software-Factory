import { FactoryError, type GateService } from '@factory/contracts';
import type { ProcessOutcome } from '@factory/provider-sdk';

export interface ServiceState {
  name: string;
  image: string;
  running: boolean;
  exitCode: number | null;
  log: string;
}

export interface Services {
  network: string;
  /** What the gate commands get to reach them. */
  env: Record<string, string>;
  describe: string;
  states(): Promise<ServiceState[]>;
  close(): Promise<void>;
}

type Docker = (args: string[], timeoutMs?: number, signal?: AbortSignal) => Promise<ProcessOutcome>;

const LOG_LINES = '500';

/**
 * The services of one run of the gates, on a network of their own: `internal` has no way out, and with an
 * isolated gateway not even this machine has an address on it. They get no mounts, no capabilities and
 * never root, because the code under test can make a database run commands for it.
 *
 * A service that does not start is not a defect of the change, so it is reported as unavailable.
 */
export async function startServices(
  services: readonly GateService[],
  id: string,
  user: string,
  docker: Docker,
  signal?: AbortSignal,
): Promise<Services> {
  const container = (s: GateService) => `${id}-${s.name}`;
  const close = async () => {
    // Volumes an image asks for go too: nothing of a run is left.
    await docker(['rm', '-f', '-v', ...services.map(container)], 60_000);
    await docker(['network', 'rm', id], 60_000);
  };
  const state = async (s: GateService): Promise<ServiceState> => {
    const [status, log] = await Promise.all([
      docker(['inspect', '--format', '{{.State.Running}} {{.State.ExitCode}}', container(s)], 30_000),
      docker(['logs', '--tail', LOG_LINES, container(s)], 30_000),
    ]);
    const [running, code] = status.stdout.trim().split(' ');
    return {
      name: s.name,
      image: s.image,
      running: running === 'true',
      exitCode: running === 'false' ? Number(code) : null,
      log: `${log.stdout}${log.stderr}`,
    };
  };
  const unavailable = (s: GateService, why: string) =>
    new FactoryError('GATE_UNAVAILABLE', `service ${s.name} (${s.image}) ${why}`);

  const start = async (s: GateService) => {
    const run = await docker(
      [
        ...['run', '-d', '--name', container(s), '--network', id, '--network-alias', s.name],
        ...['--user', s.user ?? user, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
        ...['--memory', `${s.memoryMb}m`, '--cpus', '1', '--pids-limit', '512'],
        ...['--label', 'software-factory=gate-service'],
        ...Object.entries(s.env).flatMap(([k, v]) => ['--env', `${k}=${v}`]),
        s.image,
        ...(s.command ?? []),
      ],
      600_000,
      signal,
    );
    if (run.exitCode !== 0)
      throw unavailable(s, `could not be started: ${(run.stderr || run.stdout).trim().slice(-500)}`);
    const until = Date.now() + s.readyTimeoutSeconds * 1000;
    let last = '';
    for (;;) {
      if (signal?.aborted) throw unavailable(s, 'was cancelled');
      const r = await docker(['exec', container(s), ...s.ready], 10_000, signal);
      if (r.exitCode === 0) return;
      last = (r.stderr || r.stdout).trim() || last;
      const now = await state(s);
      const why = !now.running
        ? `stopped with exit code ${now.exitCode} before it was ready`
        : Date.now() > until
          ? `was not ready after ${s.readyTimeoutSeconds} s (${s.ready.join(' ')}${last ? `: ${last.slice(-300)}` : ''})`
          : null;
      if (why) throw unavailable(s, `${why}. Its log ends with:\n${now.log.trim().slice(-1500)}`);
      await new Promise((done) => setTimeout(done, 300));
    }
  };

  try {
    const net = await docker([
      ...['network', 'create', '--internal', '--label', 'software-factory=gate-services'],
      ...['--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', id],
    ]);
    if (net.exitCode !== 0)
      throw new FactoryError(
        'GATE_UNAVAILABLE',
        `no network for the services of the gates: ${net.stderr.trim().slice(-500)}`,
      );
    // All of them settle before anything is removed: a container that is still being created would stay.
    const failed = (await Promise.allSettled(services.map(start))).find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  } catch (e) {
    await close();
    throw e;
  }
  return {
    network: id,
    env: Object.assign({}, ...services.map((s) => s.gateEnv)) as Record<string, string>,
    describe: services.map((s) => `${s.name} (${s.image})`).join(', '),
    states: () => Promise.all(services.map(state)),
    close,
  };
}
