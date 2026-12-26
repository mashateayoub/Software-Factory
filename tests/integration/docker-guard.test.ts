// The Docker guard (ADR 0027): everything the factory does with Docker works through it, and somebody who
// controls the API gets no further than that. Real Docker.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { Server } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContainerLauncher, runProcess } from '@factory/provider-sdk';
import { containerExecutor, scanPatchForSecrets } from '@factory/quality-gates';
import { WorkspaceManager } from '@factory/workspace-manager';
import { DockerGuard, volumeOf } from '../../apps/api/src/docker-guard.js';
import { createTinyRepo } from '../support/harness.js';
import { makeRequest } from '../support/request.js';
import { dockerAvailable, run as exec } from '../support/run.js';

const docker = await dockerAvailable();
const required = process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1';
const IMAGE = 'node:20-bookworm';
const SECCOMP = fileURLToPath(new URL('../../docker/agent/seccomp.json', import.meta.url));
const uid = process.getuid!();
const gid = process.getgid!();
const ME = `${uid}:${gid}`;

describe.skipIf((!docker && !required) || uid === 0)('Docker through the guard', { timeout: 180_000 }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'guard-')));
  const root = join(top, 'data');
  const outside = join(top, 'outside');
  const socket = join(top, 'docker.sock');
  const real = process.env.DOCKER_HOST;
  const foreign = `foreign-${process.pid}`;
  const refusals: string[] = [];
  let server: Server;

  const through = (args: string[]) =>
    runProcess(['docker', ...args], {
      env: { PATH: process.env.PATH!, HOME: top, DOCKER_HOST: `unix://${socket}` },
      timeoutMs: 60_000,
    });
  /** A request as somebody would write it who does not use the Docker command. */
  const raw = (method: string, path: string, body?: unknown) =>
    new Promise<{ status: number; text: string }>((done, fail) => {
      const r = request(
        { socketPath: socket, method, path, headers: { 'content-type': 'application/json' } },
        (res) => {
          let text = '';
          res.on('data', (d) => (text += d));
          res.on('end', () => done({ status: res.statusCode!, text }));
        },
      );
      r.on('error', fail);
      r.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
    });
  const good = (host: object = {}, config: object = {}) => ({
    Image: IMAGE,
    User: ME,
    Cmd: ['true'],
    ...config,
    HostConfig: {
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Memory: 64 * 1024 * 1024,
      NetworkMode: 'none',
      ...host,
    },
  });
  const bind = (Source: string) => ({ Mounts: [{ Type: 'bind', Source, Target: '/x' }] });

  const restore = () => {
    if (real === undefined) delete process.env.DOCKER_HOST;
    else process.env.DOCKER_HOST = real;
  };

  beforeAll(async () => {
    mkdirSync(root);
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'HOST SECRET');
    await exec(['docker', 'pull', '-q', IMAGE], { timeoutMs: 300_000 });
    await exec(['docker', 'run', '-d', '--rm', '--name', foreign, IMAGE, 'sleep', '600']);
    const guard = new DockerGuard({
      docker: real?.replace(/^unix:\/\//, '') ?? '/var/run/docker.sock',
      roots: [root],
      uid,
      gid,
      seccompProfile: SECCOMP,
      log: (l) => void refusals.push(l),
    });
    await guard.prepare();
    server = guard.server();
    await new Promise<void>((ok) => server.listen(socket, ok));
  }, 300_000);
  afterAll(async () => {
    server.closeAllConnections();
    server.close();
    await exec(['docker', 'rm', '-f', foreign]);
    await exec(['docker', 'volume', 'rm', volumeOf(root)]);
    rmSync(top, { recursive: true, force: true });
  });

  it('gates, the secret scan and agent containers work', async ({ onTestFinished }) => {
    process.env.DOCKER_HOST = `unix://${socket}`;
    onTestFinished(restore);
    const repo = await createTinyRepo();
    const ws = new WorkspaceManager(join(root, 'workspaces'));
    const inRoot = join(root, 'repo');
    await exec(['git', 'clone', '-q', repo, inRoot]);
    const workspace = (
      await ws.acquire({
        projectSlug: 'p',
        repoPath: inRoot,
        baseRef: 'main',
        taskKey: 'TASK-001',
        kind: 'feature',
        owner: 'test',
      })
    ).path;

    const gates = await containerExecutor(workspace, {
      mode: 'container',
      image: IMAGE,
      setup: ['node', '--version'], // with a network, which is then removed
      memoryMb: 512,
      cpus: 1,
      pidsLimit: 128,
      services: [
        {
          name: 'db',
          image: IMAGE,
          user: '70:70', // not the factory's: it has files of its own and sees none of the factory
          env: { ANSWER: 'yes' },
          command: [
            'node',
            '-e',
            "require('http').createServer((q,a)=>a.end(process.env.ANSWER)).listen(80)",
          ],
          ready: ['node', '-e', "fetch('http://127.0.0.1').then(()=>process.exit(0),()=>process.exit(1))"],
          readyTimeoutSeconds: 30,
          memoryMb: 128,
          gateEnv: { DB: 'http://db' },
        },
      ],
    });
    try {
      expect(gates.setup).toMatchObject({ exitCode: 0 });
      expect(await gates.exec(['node', '--test'], { timeoutMs: 60_000 })).toMatchObject({ exitCode: 0 });
      const asked = 'fetch(process.env.DB).then(r=>r.text()).then(t=>console.log(t))';
      expect(await gates.exec(['node', '-e', asked], { timeoutMs: 60_000 })).toMatchObject({
        stdout: 'yes\n',
      });
      expect(await gates.services()).toMatchObject([{ name: 'db', running: true }]);
      expect(await gates.exec(['sh', '-c', 'exit 7'], { timeoutMs: 60_000 })).toMatchObject({ exitCode: 7 });
      await gates.put('/tmp/work/given.txt', 'through standard input');
      expect(await gates.read('given.txt')).toBe('through standard input');
      expect(await gates.collect('given.txt', join(top, 'kept.txt'))).toBe(true);
    } finally {
      await gates.close();
    }

    const scan = await scanPatchForSecrets('+++ b/a.txt\n@@ -0,0 +1 @@\n+hello\n');
    expect(scan).toMatchObject({ status: 'ok', findings: [] });

    const launcher = new ContainerLauncher({
      image: IMAGE,
      seccompProfile: SECCOMP,
      home: join(root, 'agents'),
    });
    const box = await launcher.open({
      provider: 'codex',
      request: makeRequest({ workspacePath: workspace }),
      env: {},
    });
    const r = await runProcess(
      box.argv([
        'sh',
        '-c',
        'cat; echo made > made.txt; git status --short; unshare -Ur true && echo nested',
      ]),
      { env: box.env, timeoutMs: 60_000, input: 'the prompt\n' },
    );
    expect(await box.close()).toEqual({ stopped: null });
    expect(r).toMatchObject({ exitCode: 0 });
    expect(r.stdout).toContain('the prompt');
    expect(r.stdout).toContain('?? made.txt');
    expect(r.stdout).toContain('nested');
    expect(refusals).toEqual([]);
    restore();
    const left = await exec(['docker', 'ps', '-aq', '--filter', 'label=software-factory.guard=1']);
    expect(left).toBe('');
  });

  it.each([
    ['a folder of the host', good(bind('/etc'))],
    ['a way out of the folder', good(bind(`${root}/../outside`))],
    ['the Docker socket', good(bind('/var/run/docker.sock'))],
    ['the old way to mount', good({ Binds: ['/:/host'] })],
    ['a volume of somebody else', good({ Mounts: [{ Type: 'volume', Source: 'x', Target: '/x' }] })],
    ['all privileges', good({ Privileged: true })],
    ['a capability', good({ CapAdd: ['SYS_ADMIN'] })],
    ['a device', good({ Devices: [{ PathOnHost: '/dev/sda', PathInContainer: '/dev/sda' }] })],
    ['the processes of the host', good({ PidMode: 'host' })],
    ['the network of the host', good({ NetworkMode: 'host' })],
    ['the network of another container', good({ NetworkMode: `container:${foreign}` })],
    ['no seccomp', good({ SecurityOpt: ['no-new-privileges', 'seccomp=unconfined'] })],
    ['new privileges', good({ SecurityOpt: [] })],
    ['a published port', good({ PortBindings: { '1/tcp': [{ HostPort: '1' }] } })],
    ['another runtime', good({ Runtime: 'x' })],
    ['root', good({}, { User: '0' })],
    ['the user of the image', good({}, { User: '' })],
    ['another user and files of the factory', good(bind(root), { User: '1234:1234' })],
    ['a user by name', good({}, { User: 'postgres' })],
    ['the group of root', good({}, { User: '70:0' })],
    [
      'an alias on a network it is not on',
      good({}, { NetworkingConfig: { EndpointsConfig: { bridge: { Aliases: ['x'] } } } }),
    ],
    ['a name in another case', { ...good(), hostconfig: { Privileged: true } }],
    ['a name in another case inside', good({ privileged: true })],
  ])('a container with %s is refused', async (_what, body) => {
    const r = await raw('POST', '/v1.48/containers/create', body);
    expect(r).toMatchObject({ status: 403, text: expect.stringContaining('Docker guard') });
  });

  it('the last of two values does not win unseen', async () => {
    const twice = JSON.stringify(good()).replace(
      '"NetworkMode":',
      '"Privileged":false,"Privileged":true,"NetworkMode":',
    );
    expect((await raw('POST', '/v1.48/containers/create', twice)).status).toBe(403);
  });

  it('a link in the folder does not lead out of it, also when it was made after the check', async () => {
    symlinkSync(outside, join(root, 'link'));
    const made = await raw('POST', '/v1.48/containers/create', {
      ...good(bind(join(root, 'link')), { Cmd: ['cat', '/x/secret.txt'] }),
    });
    if (made.status === 201) {
      const id = (JSON.parse(made.text) as { Id: string }).Id;
      const start = await raw('POST', `/v1.48/containers/${id}/start`);
      const logs = await raw('GET', `/v1.48/containers/${id}/logs?stdout=1&stderr=1`);
      await raw('DELETE', `/v1.48/containers/${id}?force=1`);
      expect(start.status).toBeGreaterThanOrEqual(400);
      expect(logs.text).not.toContain('HOST SECRET');
    } else expect(made.status).toBeGreaterThanOrEqual(400);
  });

  it('containers and networks of others cannot be touched', async () => {
    for (const args of [
      ['exec', foreign, 'id'],
      ['inspect', foreign],
      ['logs', foreign],
      ['rm', '-f', foreign],
      ['cp', `${foreign}:/etc/passwd`, join(top, 'passwd')],
      ['ps'],
      ['volume', 'ls'],
      ['network', 'connect', 'bridge', foreign],
      ['network', 'create', 'factory-open'],
      ['build', outside],
      ['system', 'prune', '-f'],
    ]) {
      const r = await through(args);
      expect(r.exitCode, args.join(' ')).not.toBe(0);
    }
    expect(await exec(['docker', 'inspect', '--format', '{{.State.Running}}', foreign])).toBe('true');
    for (const path of [`/containers/../containers/${foreign}/json`, `/v1.48/containers/${foreign}%2Fjson`])
      expect((await raw('GET', path)).status).toBe(403);
  });

  it('a second request hidden behind a refused hand-over never reaches Docker', async () => {
    const hidden = `GET /containers/json HTTP/1.1\r\nHost: docker\r\n\r\n`;
    const answer = await new Promise<string>((done) => {
      let all = '';
      const s = connect(socket, () => {
        const body = '{"Detach":false,"Tty":false}';
        s.write(
          `POST /v1.48/exec/${'a'.repeat(64)}/start HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}${hidden}`,
        );
      });
      s.on('data', (d) => (all += d));
      s.on('close', () => done(all));
      s.on('error', () => done(all));
    });
    expect(answer).toMatch(/^HTTP\/1\.1 4\d\d/);
    expect(answer).not.toContain('"Image"');
    expect(answer.match(/HTTP\/1\.1/g)).toHaveLength(1);
  });
});
