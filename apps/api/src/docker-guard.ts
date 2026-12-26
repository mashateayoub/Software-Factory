/*
 * Docker for a factory that runs in a container (ADR 0027). The Docker socket is control of the host, so
 * only this small service has it. It offers the factory a socket of its own that does what the factory
 * needs: containers without privileges, as the factory's own user, that see the factory's own folders;
 * and only for containers and networks that were made here.
 *
 * Nothing is passed on as received. Every request to Docker is built here from the values that were
 * checked, and what is not known is refused: Docker reads JSON names in any case and spelling.
 */
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, chmodSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { posix } from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';

export interface GuardOptions {
  /** The real socket. */
  docker: string;
  /** Folders of the host whose content may be mounted. */
  roots: readonly string[];
  /** The only user, besides nobody, that containers may have. */
  uid: number;
  gid: number;
  /** The one seccomp profile besides Docker's own. */
  seccompProfile: string;
  log?: (line: string) => void;
}

type Json = Record<string, unknown>;
class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

const LABEL = 'software-factory.guard';
const NAME = /^[A-Za-z0-9][\w.-]{0,127}$/;
const IMAGE = /^[A-Za-z0-9][\w.\-/:@]{0,400}$/;
const MAX_BODY = 4 * 1024 * 1024;
const NOBODY = '65534:65534';
/** Numbers only: what a name means is up to the image, and it could be root. */
const OTHER_USER = /^[1-9]\d{0,8}(:[1-9]\d{0,8})?$/;

/** What the Docker command line sends for an option nobody used. */
function unused(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return true;
  if (Array.isArray(v)) return v.every((x) => x === 0);
  return typeof v === 'object' && Object.values(v as Json).every(unused);
}
const object = (v: unknown, what: string): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : refuse(`${what} is not an object`);
const texts = (v: unknown, what: string): string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string')
    ? (v as string[])
    : refuse(`${what} is not a list`);
const text = (v: unknown, what: string): string =>
  typeof v === 'string' ? v : refuse(`${what} is not a text`);
const count = (v: unknown, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : refuse(`${what} is not a number`);
const textMap = (v: unknown, what: string): Record<string, string> =>
  Object.fromEntries(Object.entries(object(v, what)).map(([k, x]) => [k, text(x, what)]));

/** The used options of an object, each through its check. An option without a check is refused. */
function checked(v: Json, checks: Record<string, (x: unknown, name: string) => unknown>, where = ''): Json {
  const out: Json = {};
  for (const [k, x] of Object.entries(v)) {
    if (unused(x) && !ALWAYS.has(k)) continue;
    const check = Object.hasOwn(checks, k) ? checks[k]! : refuse(`${where}${k} is not allowed`);
    out[k] = check(x, `${where}${k}`);
  }
  return out;
}
/** Empty says something here: nothing is covered. */
const ALWAYS = new Set(['MaskedPaths', 'ReadonlyPaths']);
const flag = (v: unknown, what: string) => (typeof v === 'boolean' ? v : refuse(`${what} is not yes or no`));
const only =
  (...allowed: unknown[]) =>
  (v: unknown, what: string) =>
    allowed.includes(v) ? v : refuse(`${what} must be ${allowed.join(' or ')}`);

export const volumeOf = (root: string) =>
  `factory-guard-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`;

export class DockerGuard {
  private readonly seccomp: string;
  private readonly roots: string[];
  constructor(private readonly o: GuardOptions) {
    if (o.uid === 0 || o.gid === 0) throw new Error('the factory must not run as root');
    if (!Number.isInteger(o.uid) || !Number.isInteger(o.gid)) throw new Error('a user and group are needed');
    this.roots = o.roots.map((r) => posix.normalize(r).replace(/\/$/, ''));
    if (!this.roots.length || this.roots.some((r) => !/^\/[^/]+\/./.test(r)))
      throw new Error('the folders must be absolute and not at the top of the file system');
    this.seccomp = JSON.stringify(JSON.parse(readFileSync(o.seccompProfile, 'utf8')));
  }

  // ---------- Docker ----------

  private headers(body: string | null, extra: Record<string, string> = {}) {
    return {
      host: 'docker',
      ...(body === null
        ? {}
        : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }),
      ...extra,
    };
  }
  private async ask(method: string, path: string, body?: Json): Promise<{ status: number; json: Json }> {
    const text = body ? JSON.stringify(body) : null;
    return new Promise((done, fail) => {
      const r = request({ socketPath: this.o.docker, method, path, headers: this.headers(text) }, (res) => {
        let all = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (all += d));
        res.on('error', fail);
        res.on('end', () => {
          try {
            done({ status: res.statusCode ?? 500, json: all.trim() ? (JSON.parse(all) as Json) : {} });
          } catch {
            done({ status: res.statusCode ?? 500, json: { message: all.slice(0, 300) } });
          }
        });
      });
      r.on('error', fail);
      r.end(text ?? undefined);
    });
  }

  /**
   * A volume for every folder. Containers get a path inside a volume instead of a path of the host:
   * Docker then never follows a link out of the folder, also not one that was put there after the check.
   */
  async prepare() {
    for (const root of this.roots) {
      const r = await this.ask('POST', '/volumes/create', {
        Name: volumeOf(root),
        Driver: 'local',
        DriverOpts: { type: 'none', o: 'bind', device: root },
        Labels: { [LABEL]: root },
      });
      if (r.status !== 201) throw new Error(`docker: ${JSON.stringify(r.json)}`);
      const options = object(r.json.Options ?? {}, 'volume options');
      if (options.device !== root || options.o !== 'bind')
        throw new Error(`the volume ${volumeOf(root)} exists and is not for ${root}`);
    }
  }

  /** The full identity of something made here. Names can be given to something else later. */
  private async own(kind: 'containers' | 'networks', name: string): Promise<string> {
    if (!NAME.test(name)) refuse(`${name.slice(0, 80)} is not a name`);
    const r = await this.ask('GET', kind === 'containers' ? `/containers/${name}/json` : `/networks/${name}`);
    if (r.status === 404)
      throw Object.assign(new Refused(`no such ${kind.slice(0, -1)}: ${name}`), { status: 404 });
    const labels = kind === 'containers' ? (r.json.Config as Json | undefined)?.Labels : r.json.Labels;
    if (r.status !== 200 || (labels as Json | null | undefined)?.[LABEL] !== '1')
      refuse(`${name} was not made by the factory`);
    return text(r.json.Id, 'Id');
  }

  // ---------- what may be created ----------

  private mount(v: unknown): Json {
    const m = checked(
      object(v, 'mount'),
      {
        Type: only('bind'),
        Source: text,
        Target: text,
        ReadOnly: flag,
      },
      'mount ',
    );
    const source = posix.normalize(text(m.Source, 'mount source')).replace(/(.)\/$/, '$1');
    const root = this.roots.find((r) => source === r || source.startsWith(`${r}/`));
    if (!root) return refuse(`${source} is not in a folder of the factory`);
    const inside = source.slice(root.length + 1);
    return {
      Type: 'volume',
      Source: volumeOf(root),
      Target: text(m.Target, 'mount target'),
      ReadOnly: m.ReadOnly === true,
      VolumeOptions: { NoCopy: true, ...(inside ? { Subpath: inside } : {}) },
    };
  }

  private securityOption(v: string): string {
    if (v === 'no-new-privileges' || v === 'apparmor=unconfined') return v;
    if (v.startsWith('seccomp=')) {
      let profile = '';
      try {
        profile = JSON.stringify(JSON.parse(v.slice('seccomp='.length)));
      } catch {
        // not a profile
      }
      if (profile === this.seccomp) return `seccomp=${this.seccomp}`;
    }
    return refuse(`security option ${v.slice(0, 60)} is not allowed`);
  }

  async container(body: Json): Promise<Json> {
    const out = checked(body, {
      User: text,
      AttachStdin: flag,
      AttachStdout: flag,
      AttachStderr: flag,
      OpenStdin: flag,
      StdinOnce: flag,
      Env: texts,
      Cmd: texts,
      Entrypoint: texts,
      Image: (v) => (IMAGE.test(text(v, 'image')) ? v : refuse('not an image')),
      WorkingDir: text,
      Labels: textMap,
      HostConfig: object,
      NetworkingConfig: object,
    });
    if (!out.User) refuse('a container needs a user');
    if (!out.Image) refuse('a container needs an image');
    const host = checked(
      object(out.HostConfig ?? {}, 'HostConfig'),
      {
        NetworkMode: text,
        RestartPolicy: (v) => checked(object(v, 'RestartPolicy'), { Name: only('no') }),
        AutoRemove: flag,
        CapDrop: (v) => (texts(v, 'CapDrop').includes('ALL') ? ['ALL'] : refuse('CapDrop must be ALL')),
        ReadonlyRootfs: flag,
        SecurityOpt: (v) => texts(v, 'SecurityOpt').map((s) => this.securityOption(s)),
        Tmpfs: textMap,
        Memory: count,
        MemorySwap: count,
        MemorySwappiness: only(-1),
        NanoCpus: count,
        PidsLimit: count,
        Ulimits: (v) =>
          (v as unknown[]).map((u) => {
            const l = object(u, 'limit');
            return {
              Name: only('core')(l.Name, 'limit'),
              Hard: count(l.Hard, 'limit'),
              Soft: count(l.Soft, 'limit'),
            };
          }),
        Mounts: (v) => (Array.isArray(v) ? v.map((m) => this.mount(m)) : refuse('Mounts is not a list')),
        // Uncovers /proc for the sandboxes inside. What is there belongs to root, and nobody here is root.
        MaskedPaths: (v) => (v === null || (v as unknown[]).length === 0 ? v : refuse('MaskedPaths')),
        ReadonlyPaths: (v) => (v === null || (v as unknown[]).length === 0 ? v : refuse('ReadonlyPaths')),
        Init: flag,
      },
      'option ',
    );
    if (!host.CapDrop) refuse('a container must drop all capabilities');
    if (!(host.SecurityOpt as string[] | undefined)?.includes('no-new-privileges'))
      refuse('a container needs no-new-privileges');
    if (!(Number(host.Memory) > 0)) refuse('a container needs a memory limit');
    // Files of the factory are for its own user only. A service (a database) sees none of them, and its
    // image may need the user its files belong to.
    const user = String(out.User);
    if (user !== `${this.o.uid}:${this.o.gid}` && user !== NOBODY)
      if (!OTHER_USER.test(user) || (host.Mounts as unknown[] | undefined)?.length)
        refuse('user is not allowed');
    const network = String(host.NetworkMode ?? 'bridge');
    const own = /^(none|bridge|default)$/.test(network) ? null : await this.own('networks', network);
    host.NetworkMode = own ?? network;
    const aliases = this.aliases(out.NetworkingConfig ?? {}, own ? network : null);
    // An image may ask for volumes of its own; they go when the container goes.
    return {
      ...out,
      HostConfig: host,
      NetworkingConfig: own && aliases.length ? { EndpointsConfig: { [own]: { Aliases: aliases } } } : {},
      Labels: { ...((out.Labels as Json) ?? {}), [LABEL]: '1' },
    };
  }
  /** The names a container gets on the network it starts on. Any other setting for a network is refused. */
  private aliases(v: unknown, network: string | null): string[] {
    let names: string[] = [];
    for (const [name, e] of Object.entries(object(object(v, 'network').EndpointsConfig ?? {}, 'network'))) {
      if (unused(e)) continue;
      const { Aliases, ...rest } = object(e, 'network');
      if (name !== network || !unused(rest)) refuse(`settings for the network ${name} are not allowed`);
      names = texts(Aliases, 'Aliases');
      if (!names.every((n) => NAME.test(n))) refuse('Aliases');
    }
    return names;
  }

  network(body: Json): Json {
    const out = checked(body, {
      Name: (v) => (/^factory-/.test(text(v, 'name')) && NAME.test(v as string) ? v : refuse('network name')),
      Driver: only('bridge'),
      IPAM: (v) => {
        const { Driver, ...rest } = object(v, 'IPAM');
        return (Driver === 'default' || unused(Driver)) && unused(rest) ? undefined : refuse('IPAM');
      },
      Internal: flag,
      Options: (v) => {
        const o = textMap(v, 'network option');
        return Object.entries(o).every(
          ([k, x]) => k === 'com.docker.network.bridge.gateway_mode_ipv4' && x === 'isolated',
        )
          ? o
          : refuse('network option');
      },
      Labels: textMap,
    });
    if (!out.Name || out.Internal !== true) refuse('only internal networks with a name are allowed');
    return { ...out, Labels: { ...((out.Labels as Json) ?? {}), [LABEL]: '1' } };
  }

  private exec(body: Json): Json {
    return checked(
      body,
      {
        AttachStdin: flag,
        AttachStdout: flag,
        AttachStderr: flag,
        Env: texts,
        Cmd: texts,
        WorkingDir: text,
      },
      'exec ',
    );
  }

  // ---------- requests ----------

  /** What to ask Docker for a request, or a refusal. `stream`: the body is data, not instructions. */
  private async plan(
    method: string,
    url: string,
    body: () => Promise<Json>,
  ): Promise<{ path: string; body?: Json; stream?: boolean }> {
    const u = new URL(url, 'http://docker');
    const [, version, path] = /^(\/v1\.\d{1,3})?(\/.*)$/.exec(u.pathname) ?? refuse('not a Docker address');
    const v = version ?? '';
    const query = (...names: string[]) => {
      const q = new URLSearchParams();
      for (const n of new Set(u.searchParams.keys()))
        if (names.includes(n)) q.set(n, u.searchParams.get(n)!);
        else refuse(`${n} is not allowed here`);
      const s = q.toString();
      return s ? `?${s}` : '';
    };
    const route = `${method} ${path}`;
    let m: RegExpExecArray | null;
    if (/^(GET|HEAD) \/_ping$/.test(route) || /^GET \/(version|info)$/.test(route)) return { path: v + path };

    if (route === 'POST /images/create')
      return {
        path: `${v}${path}${(() => {
          if (!IMAGE.test(u.searchParams.get('fromImage') ?? '')) refuse('not an image');
          return query('fromImage', 'tag', 'platform');
        })()}`,
      };
    if ((m = /^GET \/images\/(.+)\/json$/.exec(route))) {
      const image = decodeURIComponent(m[1]!);
      if (!IMAGE.test(image) || image.split('/').includes('..')) refuse('not an image');
      return { path: `${v}/images/${image}/json` };
    }

    if (route === 'POST /containers/create') {
      const name = u.searchParams.get('name');
      if (name !== null && !/^factory-[\w.-]{1,100}$/.test(name)) refuse('container name');
      return { path: `${v}${path}${query('name', 'platform')}`, body: await this.container(await body()) };
    }
    if ((m = /^(\w+) \/containers\/([^/]+)(?:\/(\w+))?$/.exec(route))) {
      const action = `${m[1]} ${m[3] ?? ''}`.trim();
      const allowed: Record<string, string[]> = {
        'GET json': ['size'],
        'GET logs': ['stdout', 'stderr', 'follow', 'tail', 'since', 'until', 'timestamps', 'details'],
        'POST start': [],
        'POST attach': ['stdin', 'stdout', 'stderr', 'stream', 'logs'],
        'POST wait': ['condition'],
        'POST kill': ['signal'],
        'POST stop': ['t', 'signal'],
        'POST exec': [],
        'GET archive': ['path'],
        'HEAD archive': ['path'],
        DELETE: ['force', 'v'],
      };
      const names = Object.hasOwn(allowed, action) ? allowed[action]! : refuse(`${action} is not allowed`);
      const id = await this.own('containers', m[2]!);
      const to = `${v}/containers/${id}${m[3] ? `/${m[3]}` : ''}${query(...names)}`;
      return action === 'POST exec' ? { path: to, body: this.exec(await body()) } : { path: to };
    }
    if ((m = /^(GET|POST) \/exec\/([0-9a-f]{64})\/(json|start)$/.exec(route))) {
      if ((m[1] === 'GET') !== (m[3] === 'json')) refuse(`${route} is not allowed`);
      const e = await this.ask('GET', `/exec/${m[2]}/json`);
      await this.own('containers', String(e.json.ContainerID ?? ''));
      if (m[3] === 'json') return { path: v + path };
      const start = checked(await body(), { Detach: flag, Tty: only(false) });
      return { path: v + path, body: { Detach: start.Detach === true, Tty: false } };
    }

    if (route === 'POST /networks/create') return { path: v + path, body: this.network(await body()) };
    if ((m = /^(GET|DELETE) \/networks\/([^/]+)$/.exec(route)))
      return { path: `${v}/networks/${await this.own('networks', m[2]!)}` };
    if ((m = /^POST \/networks\/([^/]+)\/connect$/.exec(route))) {
      const b = await body();
      const network = await this.own('networks', m[1]!);
      const aliases = (b.EndpointConfig as Json | undefined)?.Aliases;
      return {
        path: `${v}/networks/${network}/connect`,
        body: {
          Container: await this.own('containers', text(b.Container, 'Container')),
          EndpointConfig: { Aliases: aliases ? texts(aliases, 'Aliases') : [] },
        },
      };
    }
    if ((m = /^POST \/networks\/([^/]+)\/disconnect$/.exec(route))) {
      const b = await body();
      const network = m[1] === 'bridge' ? 'bridge' : await this.own('networks', m[1]!);
      return {
        path: `${v}/networks/${network}/disconnect`,
        body: {
          Container: await this.own('containers', text(b.Container, 'Container')),
          Force: b.Force === true,
        },
      };
    }
    return refuse(`${method} ${path!.slice(0, 100)} is not allowed`);
  }

  private read(from: IncomingMessage, head: Buffer = Buffer.alloc(0), raw?: Duplex): Promise<Json> {
    return new Promise((done, fail) => {
      const size = Number(from.headers['content-length'] ?? NaN);
      const source = raw ?? from;
      let all = Buffer.alloc(0);
      const parse = () => {
        try {
          done(all.length ? object(JSON.parse(all.toString('utf8')), 'the request') : {});
        } catch (e) {
          fail(e instanceof Refused ? e : new Refused('the request is not JSON'));
        }
      };
      const finished = () => {
        source.off('data', add);
        if (raw) raw.pause();
        parse();
      };
      const add = (d: Buffer) => {
        all = Buffer.concat([all, d]);
        if (all.length > MAX_BODY) {
          source.off('data', add);
          return fail(new Refused('the request is too large'));
        }
        // A connection that will be handed over has no end: the length says where the body stops.
        if (raw && all.length >= size) {
          const rest = all.subarray(size);
          all = all.subarray(0, size);
          if (rest.length) raw.unshift(rest);
          finished();
        }
      };
      source.on('error', fail);
      if (raw) {
        if (!Number.isFinite(size) || size === 0) {
          if (head.length) raw.unshift(head);
          return done({});
        }
        source.on('data', add);
        if (head.length) add(head);
      } else {
        source.on('data', add);
        source.on('end', parse);
      }
    });
  }

  private answer(e: unknown, method: string, url: string): { status: number; body: string } {
    const refused = e instanceof Refused;
    const status = refused ? ((e as { status?: number }).status ?? 403) : 502;
    const message = refused ? `refused by the factory's Docker guard: ${e.message}` : (e as Error).message;
    if (status !== 404)
      this.o.log?.(JSON.stringify({ refused: `${method} ${url.slice(0, 200)}`, why: (e as Error).message }));
    return { status, body: JSON.stringify({ message }) };
  }

  server(): Server {
    const server = createServer((req, res) => void this.handle(req, res));
    server.on('upgrade', (req, socket, head) => void this.handOver(req, socket, head));
    server.requestTimeout = 0;
    return server;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const method = req.method ?? '';
    const url = req.url ?? '';
    try {
      const p = await this.plan(method, url, () => this.read(req));
      req.resume();
      const body = p.body ? JSON.stringify(p.body) : method === 'POST' ? '' : null;
      const registry = /\/images\/create/.test(p.path) ? req.headers['x-registry-auth'] : undefined;
      const up = request(
        {
          socketPath: this.o.docker,
          method,
          path: p.path,
          headers: this.headers(body, typeof registry === 'string' ? { 'x-registry-auth': registry } : {}),
        },
        (from) => {
          res.writeHead(from.statusCode ?? 502, from.headers);
          res.flushHeaders();
          from.pipe(res);
        },
      );
      up.on('error', (e) => (res.headersSent ? res.destroy() : this.fail(res, e, method, url)));
      res.on('close', () => up.destroy());
      up.end(body ?? undefined);
    } catch (e) {
      req.resume();
      this.fail(res, e, method, url);
    }
  }
  private fail(res: ServerResponse, e: unknown, method: string, url: string) {
    const a = this.answer(e, method, url);
    res.writeHead(a.status, { 'content-type': 'application/json' });
    res.end(a.body);
  }

  /**
   * `attach` and `exec` turn the connection into the input and output of a process. The client's side is
   * passed on only after Docker has agreed to that: before, what follows could be another request.
   */
  private async handOver(req: IncomingMessage, client: Duplex, head: Buffer) {
    const method = req.method ?? '';
    const url = req.url ?? '';
    client.on('error', () => client.destroy());
    const end = (status: number, body: string) =>
      client.end(
        `HTTP/1.1 ${status} Refused\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    try {
      if (!/\/(attach|start)(\?|$)/.test(url)) refuse('this connection cannot be handed over');
      let rest = head;
      const p = await this.plan(method, url, async () => {
        rest = Buffer.alloc(0);
        return this.read(req, head, client);
      });
      const body = p.body ? JSON.stringify(p.body) : '';
      const up = request({
        method,
        path: p.path,
        headers: this.headers(body, { connection: 'Upgrade', upgrade: 'tcp' }),
        createConnection: () => connect({ path: this.o.docker, allowHalfOpen: true }),
      });
      up.on('upgrade', (res, docker, first) => {
        client.write(
          `HTTP/1.1 101 UPGRADED\r\nContent-Type: ${res.headers['content-type'] ?? 'application/vnd.docker.raw-stream'}\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n`,
        );
        if (first.length) client.write(first);
        if (rest.length) docker.write(rest);
        docker.on('error', () => client.destroy());
        docker.pipe(client);
        client.pipe(docker);
        client.on('close', () => docker.destroy());
      });
      up.on('response', (res) => {
        let all = '';
        res.on('data', (d) => (all += d));
        res.on('end', () => end(res.statusCode ?? 502, all));
      });
      up.on('error', (e) => end(502, JSON.stringify({ message: e.message })));
      up.end(body);
    } catch (e) {
      const a = this.answer(e, method, url);
      end(a.status, a.body);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is needed`);
    return v;
  };
  const socket = need('GUARD_SOCKET');
  const guard = new DockerGuard({
    docker: process.env.GUARD_DOCKER ?? '/var/run/docker.sock',
    roots: need('GUARD_FOLDERS').split(':').filter(Boolean),
    uid: Number(need('GUARD_UID')),
    gid: Number(need('GUARD_GID')),
    seccompProfile: fileURLToPath(new URL('../../../docker/agent/seccomp.json', import.meta.url)),
    log: (line) => console.log(line),
  });
  await guard.prepare();
  rmSync(socket, { force: true });
  guard.server().listen(socket, () => {
    chmodSync(socket, 0o666); // the folder it is in is given to the API only
    console.log(`Docker guard ready: ${socket}`);
  });
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit(0));
}
