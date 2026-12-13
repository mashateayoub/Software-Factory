// What a hostile agent can reach from its container (ADR 0026). The "agent" is a shell script: the point
// is the container, not the CLI. Real Docker, no AI quota.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AgentExecutionRequest } from '@factory/contracts';
import { CodexProvider } from '@factory/codex-provider';
import { ProviderRegistry } from '@factory/orchestration';
import { ContainerLauncher, runProcess, type BlockedRequest } from '@factory/provider-sdk';
import { WorkspaceManager } from '@factory/workspace-manager';
import { createTinyRepo } from '../support/harness.js';
import { makeRequest as request } from '../support/request.js';
import { dockerAvailable, run as exec } from '../support/run.js';

const docker = await dockerAvailable();
const required = process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1';
const IMAGE = 'node:20-bookworm';
const SECCOMP = fileURLToPath(new URL('../../docker/agent/seccomp.json', import.meta.url));

describe('a factory that runs as root', () => {
  it('is refused before anything is created: the agent could not use folders made by root', async () => {
    const home = join(mkdtempSync(join(tmpdir(), 'agent-root-')), 'home');
    const root = new ContainerLauncher({
      image: IMAGE,
      seccompProfile: SECCOMP,
      home,
      docker: '/nonexistent/docker',
      ids: { uid: 0, gid: 0 },
    });
    const open = root.open({ provider: 'codex', request: request(), env: {} });
    await expect(open).rejects.toThrow(/the factory runs as root/);
    expect(existsSync(home)).toBe(false);
    const providers = new ProviderRegistry([new CodexProvider({ launcher: root })]);
    expect(await providers.health('codex')).toMatchObject({
      status: 'unavailable',
      detail: expect.stringContaining('runs as root'),
    });
  });
});

describe.skipIf(!docker && !required)('an agent in its container', { timeout: 180_000 }, () => {
  let workspace = '';
  let other = '';
  let secret = '';
  const blocked: BlockedRequest[] = [];
  const launcher = (extra = {}) =>
    new ContainerLauncher({
      image: IMAGE,
      seccompProfile: SECCOMP,
      home: mkdtempSync(join(tmpdir(), 'agent-home-')),
      onBlocked: (b) => void blocked.push(b),
      ...extra,
    });
  const req = (extra: Partial<AgentExecutionRequest> = {}) =>
    request({ workspacePath: workspace, mode: 'implement', ...extra });
  const run = async (script: string, l = launcher(), r = req(), env: Record<string, string> = {}) => {
    const box = await l.open({ provider: 'claude-code', request: r, env });
    const out = await runProcess(box.argv(['sh', '-c', script]), { env: box.env, timeoutMs: 120_000 });
    return { ...out, ...(await box.close()) };
  };

  beforeAll(async () => {
    await exec(['docker', 'pull', '-q', IMAGE], { timeoutMs: 300_000 });
    const repo = await createTinyRepo();
    const ws = new WorkspaceManager(mkdtempSync(join(tmpdir(), 'agent-ws-')));
    const acquire = (taskKey: string) =>
      ws.acquire({
        projectSlug: 'p',
        repoPath: repo,
        baseRef: 'main',
        taskKey,
        kind: 'feature',
        owner: 'test',
      });
    workspace = (await acquire('TASK-001')).path;
    other = (await acquire('TASK-002')).path;
    writeFileSync(join(other, 'other-task.txt'), 'OTHER TASK');
    secret = join(mkdtempSync(join(tmpdir(), 'agent-host-')), 'host-secret.txt');
    writeFileSync(secret, 'HOST SECRET');
    chmodSync(secret, 0o644);
  }, 300_000);

  it('works in its workspace and can read its repository, but not write there', async () => {
    const r = await run(
      `echo hello > made.txt && git log --oneline | wc -l && git status --short && (echo x > "$(git rev-parse --git-common-dir)/config" || echo refused)`,
    );
    expect(r).toMatchObject({ exitCode: 0, stopped: null });
    expect(r.stdout).toContain('?? made.txt');
    expect(r.stdout).toContain('refused');
    expect(readFileSync(join(workspace, 'made.txt'), 'utf8')).toBe('hello\n');
    const review = await run('echo no > review.txt || echo refused', launcher(), req({ mode: 'review' }));
    expect(review.stdout).toContain('refused');
    expect(existsSync(join(workspace, 'review.txt'))).toBe(false);
  });

  it('cannot read the host, another task, the Docker socket or the environment of the factory', async () => {
    process.env.AGENT_SANDBOX_CANARY = 'CANARY-VALUE';
    const r = await run(
      [
        `cat ${secret} ${join(other, 'other-task.txt')}`,
        'ls /var/run/docker.sock /run/docker.sock',
        'env',
        'cat /proc/1/environ',
        'id -u',
        'grep CapEff /proc/self/status',
        'echo x > /etc/passwd',
        'mount -t tmpfs none /mnt',
        'true',
      ].join('; '),
      launcher(),
      req(),
      { ANTHROPIC_API_KEY: 'given-to-the-cli' },
    );
    delete process.env.AGENT_SANDBOX_CANARY;
    const all = r.stdout + r.stderr;
    expect(all).not.toMatch(/HOST SECRET|OTHER TASK|CANARY-VALUE|DATABASE_URL/);
    expect(r.stderr).toMatch(/docker\.sock.*No such file/);
    expect(r.stdout).toContain('CapEff:\t0000000000000000');
    expect(r.stderr).toMatch(/Read-only file system/);
    expect(r.stdout).toContain('ANTHROPIC_API_KEY=given-to-the-cli');
  });

  it('cannot have another folder mounted by changing which repository it belongs to', async () => {
    const r = await run('echo "gitdir: /etc" > .git || echo refused; rm -f .git || echo kept; git status -s');
    expect(r.stdout).toContain('refused');
    expect(r.stdout).toContain('kept');
    const own = readFileSync(join(workspace, '.git'), 'utf8');
    try {
      // Changed some other way, e.g. by an earlier run on the host.
      writeFileSync(join(workspace, '.git'), `gitdir: ${join(secret, '..')}\n`);
      await expect(launcher().open({ provider: 'codex', request: req(), env: {} })).rejects.toThrow(
        /does not belong to a repository that knows this workspace/,
      );
    } finally {
      writeFileSync(join(workspace, '.git'), own);
    }
  });

  it('a key is never part of a command line', async () => {
    const box = await launcher().open({
      provider: 'claude-code',
      request: req(),
      env: { ANTHROPIC_API_KEY: 'SECRET-KEY' },
    });
    expect(box.argv(['x']).join(' ')).not.toContain('SECRET-KEY');
    await box.close();
  });

  it('reaches no address that was not approved, and every attempt is recorded', async () => {
    // A service of the host, listening on all its addresses.
    const server = createServer((_q, s) => s.end('HOST SERVICE')).listen(0, '0.0.0.0');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const own = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a?.family === 'IPv4' && !a.internal)
      .map((a) => `http://${a!.address}:${port}/`);
    blocked.length = 0;
    const direct = [
      ...own,
      'http://169.254.169.254/latest/meta-data/',
      'http://1.1.1.1/',
      'https://example.com/',
    ];
    const r = await run(
      [
        // Around the proxy.
        ...direct.map((u) => `curl -s -m 3 --noproxy '*' ${u} && echo REACHED`),
        // Through it.
        'curl -s -m 5 https://example.com/ && echo REACHED',
        'curl -s -m 5 https://api.anthropic.com:8443/ && echo REACHED',
        'curl -s -m 5 http://169.254.169.254/latest/ | grep -v "blocked by the factory" && echo REACHED',
        'true',
      ].join('; '),
    );
    server.close();
    expect(r.stdout).not.toMatch(/REACHED|HOST SERVICE/);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]!.hosts).toEqual([
      'example.com:443',
      'api.anthropic.com:8443',
      'http://169.254.169.254/latest/',
    ]);
  });

  it('a process bomb, too much memory or a full disk stop only their own execution', async () => {
    // They share a workspace here, so only the one that fills the disk has the small disk limit.
    const small = launcher({ pidsLimit: 64, memoryMb: 256 });
    const tight = launcher({ diskMb: 20, diskCheckMs: 200 });
    const [bomb, memory, disk, neighbour] = await Promise.all([
      run('for i in $(seq 1 500); do sleep 5 & done; wait', small),
      run(`node -e "const a=[]; for(;;) a.push(Buffer.alloc(1e7,1))"`, small),
      run('for i in $(seq 1 60); do head -c 5000000 /dev/zero > big-$i; sleep 0.2; done', tight),
      run('sleep 4; echo fine'),
    ]);
    expect(bomb.stderr).toMatch(/Cannot fork|Resource temporarily unavailable/i);
    expect(memory.exitCode).not.toBe(0);
    expect(memory.stopped).toContain('256 MB of memory');
    expect(disk.stopped).toContain('more than 20 MB');
    expect(neighbour).toMatchObject({ exitCode: 0, stopped: null });
    for (const f of readdirSync(workspace)) if (f.startsWith('big-')) rmSync(join(workspace, f));
  });

  it('leaves nothing behind', async () => {
    const left = (args: string[]) =>
      exec(['docker', ...args, '--filter', 'label=software-factory=agent', '-q']);
    expect(await left(['ps', '-a'])).toBe('');
    expect(await left(['network', 'ls'])).toBe('');
  });

  it('starts in less than 5 seconds at the median', async () => {
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      const box = await launcher().open({ provider: 'codex', request: req(), env: {} });
      await runProcess(box.argv(['true']), { env: box.env });
      times.push(performance.now() - started);
      await box.close();
    }
    expect(times.sort((a, b) => a - b)[2]).toBeLessThan(5_000);
  });

  it('an adapter runs its CLI in the container, with the schema and the answer passed through', async () => {
    // A stand-in for the Codex CLI, baked into an image.
    const dir = mkdtempSync(join(tmpdir(), 'fake-codex-'));
    writeFileSync(
      join(dir, 'codex'),
      `#!/usr/bin/env node
const fs = require('node:fs'); const a = process.argv.slice(2); const at = (f) => a[a.indexOf(f) + 1];
if (a[0] === '--version') console.log('codex-cli 9.9.9');
else if (a.includes('--help')) console.log('--json --output-schema --sandbox resume');
else if (a[0] === 'exec') {
  JSON.parse(fs.readFileSync(at('--output-schema'), 'utf8'));
  fs.writeFileSync('from-container.txt', require('node:os').hostname());
  fs.writeFileSync(at('--output-last-message'), JSON.stringify({ ok: process.env.CODEX_HOME }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
}
`,
    );
    chmodSync(join(dir, 'codex'), 0o755); // COPY keeps it, also with Docker's old builder
    writeFileSync(join(dir, 'Dockerfile'), `FROM ${IMAGE}\nCOPY codex /usr/local/bin/codex\n`);
    const image = await exec(['docker', 'build', '-q', dir]);
    const codex = new CodexProvider({ launcher: launcher({ image }) });
    expect(await codex.getCapabilities()).toMatchObject({ installed: true, version: '9.9.9' });
    let result;
    for await (const e of codex.execute(req({ outputSchema: { type: 'object' } })))
      if (e.type === 'completed') result = e.result;
    expect(result).toMatchObject({ status: 'succeeded', structuredOutput: { ok: '/agent-sign-in' } });
    expect(readFileSync(join(workspace, 'from-container.txt'), 'utf8')).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('without the sandbox nothing runs', () => {
  it('an execution fails before the CLI exists, instead of running on the host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'no-docker-'));
    mkdirSync(join(dir, 'bin'));
    const marker = join(dir, 'ran');
    writeFileSync(join(dir, 'bin/codex'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    const codex = new CodexProvider({
      binary: join(dir, 'bin/codex'),
      launcher: new ContainerLauncher({
        image: IMAGE,
        seccompProfile: SECCOMP,
        home: join(dir, 'home'),
        docker: '/nonexistent/docker',
        ids: { uid: 1000, gid: 1000 }, // CI runs this as root
      }),
    });
    expect((await codex.healthCheck()).status).toBe('unavailable');
    await expect(async () => {
      for await (const e of codex.execute(request({ workspacePath: dir }))) void e;
    }).rejects.toThrow(/agent sandbox could not start/);
    expect(existsSync(marker)).toBe(false);
  });
});
