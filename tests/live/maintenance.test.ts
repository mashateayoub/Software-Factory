// Real npm, Docker and the registry; no AI quota: FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/maintenance.test.ts
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IntakeWorkflow } from '@factory/orchestration';
import { outdatedPackages, readNpmProject, releaseNotes, updatePackages } from '@factory/quality-gates';
import { git } from '@factory/workspace-manager';
import { repository } from '../../packages/code-index/test/support.js';
import { createHarness } from '../support/harness.js';

const scratch = () => mkdtempSync(join(tmpdir(), 'live-maintenance-'));

describe.skipIf(process.env.FACTORY_SCANNER_TESTS !== '1')(
  'real npm and Docker',
  { timeout: 600_000 },
  () => {
    it('finds a newer version, updates the manifest and lockfile only, and reads the release notes', async () => {
      const { repoPath, shas } = await repository({
        'package.json': '{\n  "name": "x",\n  "version": "1.0.0",\n  "dependencies": { "ms": "^2.1.1" }\n}\n',
        'package-lock.json': JSON.stringify({
          name: 'x',
          version: '1.0.0',
          lockfileVersion: 3,
          requires: true,
          packages: {
            '': { name: 'x', version: '1.0.0', dependencies: { ms: '^2.1.1' } },
            'node_modules/ms': {
              version: '2.1.1',
              resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.1.tgz',
            },
          },
        }),
      });
      const npm = await readNpmProject(repoPath, shas[0]!);
      const { packages, notes } = await outdatedPackages(npm);
      expect(notes).toEqual([]);
      expect(packages).toMatchObject([{ name: 'ms', current: '2.1.1', group: 'ms' }]);
      const r = await updatePackages(npm, [{ name: 'ms', to: '2.1.3' }], {
        scratchRoot: scratch(),
        image: 'node:20-bookworm',
      });
      expect(r.from).toEqual({ ms: '2.1.1' });
      // 2.1.2 allows 2.1.3 as ^2.1.2: the version asked for is installed, not the newest one.
      const between = await updatePackages(npm, [{ name: 'ms', to: '2.1.2' }], {
        scratchRoot: scratch(),
        image: 'node:20-bookworm',
      });
      expect(between.to).toEqual({ ms: '2.1.2' });
      expect(between.files[0]!.content).toContain('"^2.1.2"');
      const locked = JSON.parse(between.files[1]!.content);
      expect(locked.packages['node_modules/ms'].version).toBe('2.1.2');
      expect(locked.packages[''].dependencies.ms).toBe('^2.1.2');
      expect(r.files.map((f) => f.path)).toEqual(['package.json', 'package-lock.json']);
      expect(r.files[0]!.content).toContain('"dependencies": { "ms": "^2.1.3" }');
      expect(JSON.parse(r.files[1]!.content).packages['node_modules/ms'].version).toBe('2.1.3');
      expect((await git(repoPath, ['status', '--porcelain'])).stdout).toBe('');
      expect(await releaseNotes('ms', '2.1.1', '2.1.3')).toMatchObject({
        origin: 'https://github.com/vercel/ms/releases',
      });
    });

    it('a new TypeScript repository passes its gates in the container', async () => {
      const h = await createHarness({ implement: () => ({}), review: () => ({}) });
      const path = join(scratch(), 'app');
      const { gates } = await new IntakeWorkflow({
        service: h.service,
        artifactRoot: h.artifactRoot,
      }).createRepository({ name: 'App', path }, 'me');
      expect(gates.filter((g) => g.gate !== 'E').map((g) => g.status)).toEqual(['PASSED', 'PASSED']);
      expect(existsSync(join(path, 'package-lock.json'))).toBe(true);
    });
  },
);
