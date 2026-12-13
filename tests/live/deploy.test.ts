// A release and its deployment with the real Docker Compose and Trivy. Needs Docker and the images
// node:20-bookworm and aquasec/trivy; uses no AI quota: FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/deploy.test.ts
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobWorker } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import { createHarness, type Harness } from '../support/harness.js';

const freePort = () =>
  new Promise<number>((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

describe.skipIf(process.env.FACTORY_SCANNER_TESTS !== '1')(
  'real staging deployment',
  { timeout: 600_000 },
  () => {
    it('serves a healthy release, and serves it again after an unhealthy one', async () => {
      const port = await freePort();
      const h: Harness = await createHarness({
        implement: () => ({}),
        review: () => ({}),
        delivery: { probeEveryMs: 500 },
      });
      const compose = (status: number) =>
        `services:\n  app:\n    image: node:20-bookworm\n    environment: { V: "\${RELEASE_VERSION}" }\n    command: ["node", "-e", "require('http').createServer((q,s)=>{s.statusCode=${status};s.end(process.env.V)}).listen(80)"]\n    ports: ["127.0.0.1:${port}:80"]\n`;
      const commit = async (status: number) => {
        writeFileSync(join(h.repo, 'compose.yml'), compose(status));
        writeFileSync(
          join(h.repo, 'package-lock.json'),
          '{"name":"x","lockfileVersion":3,"packages":{"":{"name":"x"},"node_modules/ms":{"version":"2.1.3"}}}',
        );
        await git(h.repo, ['add', '-A']);
        await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qm', `status ${status}`]);
      };
      const work = async () => {
        const job = (await h.store.claimJob('w', 600_000))!;
        await new JobWorker(h.store, h.orchestrator, { owner: 'w', delivery: h.delivery }).process(job);
        expect((await h.store.getJob(job.id))!.lastError).toBeNull();
      };
      const ship = async (status: number) => {
        await commit(status);
        const r = await h.delivery.create(h.projectId, 'me');
        await work();
        expect(await h.delivery.sbom(r.id)).toContain('"ms"');
        await h.delivery.approve(r.id, 'me');
        const d = await h.delivery.requestDeployment(r.id, 'staging', 'me');
        await h.delivery.decideDeployment(d.id, 'approve', 'me', null);
        await work();
        return (await h.store.getDeployment(d.id))!;
      };
      await h.service.updateProject(
        h.projectId,
        {
          delivery: {
            build: [],
            artifacts: [],
            environments: [
              {
                name: 'staging',
                kind: 'compose',
                composeFile: 'compose.yml',
                healthUrl: `http://127.0.0.1:${port}/`,
                healthTimeoutMs: 20_000,
                dockerContext: '',
                envFile: '',
              },
            ],
          },
        },
        'me',
      );
      const served = () => fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
      try {
        const first = await ship(200);
        expect(first, first.log).toMatchObject({ state: 'HEALTHY' });
        expect(await served()).toBe('0.1.0');
        const second = await ship(500);
        expect(second, second.log).toMatchObject({ state: 'ROLLED_BACK' });
        expect(await served()).toBe('0.1.0');
      } finally {
        execFileSync(
          'docker',
          ['compose', '-p', `factory-${h.projectId.slice(0, 8)}-staging`, 'down', '-t', '1'],
          { stdio: 'ignore' },
        );
      }
    });
  },
);
