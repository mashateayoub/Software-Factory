import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { EvaluationCaseSchema, type EvaluationCase } from '@factory/contracts';
import { minimalEnv, runProcess } from '@factory/provider-sdk';
import {
  EvaluationService,
  listDatasets,
  loadDataset,
  publishDataset,
  staticProblems,
  validateCase,
  validateDataset,
} from '../src/index.js';

const committed = fileURLToPath(new URL('../../../evaluations/datasets', import.meta.url));
const example = join(committed, 'factory-core/v1/cases/slug-collapses-separators');
let root = '';
let dir = '';
const definition = () => JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as EvaluationCase;
const change = (patch: Record<string, unknown>) =>
  writeFileSync(join(dir, 'case.json'), JSON.stringify({ ...definition(), ...patch }));
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const load = async () => (await loadDataset(root, 'sample', 'v1')).cases[0]!;
const problems = async () => validateCase(await load(), { sandbox: 'host' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'datasets-'));
  dir = join(root, 'sample/v1/cases/slug-collapses-separators');
  cpSync(example, dir, { recursive: true });
});

describe('a case', () => {
  it('is valid when its hidden checks fail before the work and pass after it', async () => {
    expect(await problems()).toEqual([]);
  });

  it('is rejected when its hidden checks pass before any work is done', async () => {
    cpSync(join(dir, 'solution/src'), join(dir, 'repo/src'), { recursive: true });
    expect(await problems()).toEqual(['every hidden check passes before any work is done']);
  });

  it('is rejected when its own solution, or the second one, does not pass', async () => {
    cpSync(join(dir, 'repo/src'), join(dir, 'alternative/src'), { recursive: true });
    expect((await problems()).join()).toMatch(/hidden checks fail on alternative\/: separators/);
    cpSync(join(dir, 'repo/src'), join(dir, 'solution/src'), { recursive: true });
    const all = (await problems()).join();
    expect(all).toMatch(/hidden checks fail on solution\//);
    expect(all).toMatch(/visible checks fail on the solution/);
  });

  it('is rejected when a criterion has no hidden check, or a check runs no test', async () => {
    const [first] = definition().hidden;
    change({ hidden: [{ ...first, criteria: [1] }] });
    expect(await problems()).toEqual(['no hidden check is assigned to criterion 2, 3']);
    change({
      hidden: [
        {
          ...first,
          argv: ['node', '--test', '--test-name-pattern', 'nothing', 'test/none.js'],
          criteria: [1, 2, 3],
        },
      ],
    });
    expect((await problems()).join()).toMatch(/hidden checks fail on solution/);
  });

  it('names its origin and holds no secret, personal data or link', async () => {
    const { origin: _, ...without } = definition();
    expect(EvaluationCaseSchema.safeParse(without).success).toBe(false);
    expect(
      EvaluationCaseSchema.safeParse({
        ...definition(),
        origin: { ...definition().origin, licence: 'GPL-3.0' },
      }).success,
    ).toBe(false);
    put('repo/notes.md', 'ask someone@company.io; files are in /home/' + 'jane/work; fine: a@example.com');
    put('repo/key.txt', 'api_key = "sk-' + 'ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"');
    const found = (await staticProblems(await load())).join('\n');
    expect(found).toMatch(/notes.md contains an e-mail address/);
    expect(found).toMatch(/notes.md names a home folder/);
    expect(found).toMatch(/key.txt contains something that looks like a secret/);
    symlinkSync('/etc/hosts', join(dir, 'repo/link'));
    await expect(staticProblems(await load())).rejects.toThrow(/link is not a regular file/);
  });

  it('keeps hidden files apart from what the agent sees, and the solution inside the allowed paths', async () => {
    put('repo/test/slug.hidden.test.js', '');
    put('solution/package.json', '{}');
    const found = (await staticProblems(await load())).join('\n');
    expect(found).toMatch(/hidden\/test\/slug.hidden.test.js is also in repo/);
    expect(found).toMatch(/solution\/ changes files outside the allowed paths: package.json/);
  });

  it('for a review: a planted defect is proven by a failing check, and a clean change passes', async () => {
    const defect = {
      id: 'D1',
      severity: 'medium',
      category: 'correctness',
      file: 'src/slug.js',
      description: 'doubled dashes',
      terms: [['dash']],
    };
    // The bug of the example is the change under review; the check that only the bug fails proves it.
    cpSync(join(dir, 'repo/src'), join(dir, 'change/src'), { recursive: true });
    change({ expected: { outcome: 'review', kind: 'defective', defects: [defect] } });
    expect(await problems()).toEqual([]);
    change({ expected: { outcome: 'review', kind: 'clean', defects: [] } });
    expect((await problems()).join()).toMatch(/meant to be acceptable, but hidden checks fail/);
    expect(
      EvaluationCaseSchema.safeParse({
        ...definition(),
        expected: { outcome: 'review', kind: 'defective', defects: [] },
      }).success,
    ).toBe(false);
  });
});

describe('a dataset version', () => {
  it('cannot change once it is published', async () => {
    const m = await publishDataset(root, 'sample', 'v1');
    expect((await loadDataset(root, 'sample', 'v1')).manifest?.checksum).toBe(m.checksum);
    await expect(publishDataset(root, 'sample', 'v1')).rejects.toThrow(/already published/);

    put('repo/README.md', 'changed');
    await expect(loadDataset(root, 'sample', 'v1')).rejects.toThrow(/README.md was changed after/);
    cpSync(join(example, 'repo/README.md'), join(dir, 'repo/README.md'));
    put('repo/extra.md', 'new');
    await expect(loadDataset(root, 'sample', 'v1')).rejects.toThrow(/extra.md was added after/);
    rmSync(join(dir, 'repo/extra.md'));
    rmSync(join(dir, 'hidden'), { recursive: true });
    await expect(loadDataset(root, 'sample', 'v1')).rejects.toThrow(/slug.hidden.test.js is missing/);
  });

  it('notices a manifest that was adjusted to hide a change', async () => {
    await publishDataset(root, 'sample', 'v1');
    const path = join(root, 'sample/v1/manifest.json');
    const m = JSON.parse(readFileSync(path, 'utf8')) as { files: Record<string, string> };
    delete m.files['cases/slug-collapses-separators/repo/README.md'];
    rmSync(join(dir, 'repo/README.md'));
    writeFileSync(path, JSON.stringify(m));
    await expect(loadDataset(root, 'sample', 'v1')).rejects.toThrow(/the manifest itself was changed/);
  });

  it('with an unreadable manifest is refused as invalid, not as a crash', async () => {
    writeFileSync(join(root, 'sample/v1/manifest.json'), '{"name": "sample", ');
    await expect(loadDataset(root, 'sample', 'v1')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const [listed] = await new EvaluationService({ datasetsDir: root, scratchDir: root }).datasets();
    expect(listed?.problem).toMatch(/the manifest is not valid/);
  });

  it('is verified as a whole when one of its cases is checked on its own', async () => {
    await publishDataset(root, 'sample', 'v1');
    put('repo/README.md', 'changed');
    const script = fileURLToPath(new URL('../src/check.ts', import.meta.url));
    const run = await runProcess(
      [process.execPath, '--import', 'tsx', script, 'sample', 'v1', 'slug-collapses-separators', '--host'],
      { env: { ...minimalEnv(), FACTORY_EVALUATIONS_DIR: root } },
    );
    expect(run.stderr).toMatch(/README.md was changed after/);
    expect(run.exitCode).toBe(1);
  }, 60_000);

  it('is refused under a name or version its manifest could not carry', async () => {
    cpSync(join(root, 'sample/v1'), join(root, 'x/v1'), { recursive: true });
    cpSync(join(root, 'sample/v1'), join(root, 'sample/v12345'), { recursive: true });
    await expect(publishDataset(root, 'x', 'v1')).rejects.toThrow(/not a dataset name/);
    await expect(publishDataset(root, 'sample', 'v12345')).rejects.toThrow(/not a dataset name/);
  });

  it('is not found by a name that leaves the folder', async () => {
    await expect(loadDataset(root, '../sample', 'v1')).rejects.toThrow(/not a dataset name/);
  });
});

/** Every committed case, without any provider. */
describe('the committed datasets', async () => {
  for (const { name, version } of await listDatasets(committed))
    it(`${name}@${version} is valid`, async () => {
      const dataset = await loadDataset(committed, name, version);
      expect(dataset.cases.length).toBeGreaterThan(0);
      if (existsSync(join(dataset.dir, 'manifest.json'))) expect(dataset.manifest).not.toBeNull();
    });

  // Runs every case's checks against its starting and reference files. ci/run-ci.sh leaves this
  // out on a branch that changes nothing the result depends on.
  for (const { name, version } of await listDatasets(committed))
    it.skipIf(process.env.FACTORY_SKIP_DATASET_CHECK === '1')(
      `${name}@${version}: every case holds`,
      async () => {
        const dataset = await loadDataset(committed, name, version);
        expect(await validateDataset(dataset, { sandbox: 'host', concurrency: 6 })).toEqual([]);
      },
      600_000,
    );
});
