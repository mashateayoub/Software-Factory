import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { generatePipeline, type PipelineProject } from '@factory/domain';

const project: PipelineProject = {
  defaultBranch: 'main',
  sandbox: { image: 'node:20-bookworm', setup: ['npm', 'ci'] },
  gates: [
    {
      gate: 'D',
      name: 'unit: "fast"',
      argv: ['npm', 'test', '--', "it's $HOME"],
      timeoutMs: 600_000,
      report: { format: 'junit', path: 'out/junit.xml' },
    },
    { gate: 'C', name: 'lint', argv: ['npm', 'run', 'lint'], timeoutMs: 60_000 },
  ],
};

describe('generated pipelines', () => {
  it('GitHub Actions: valid, pinned, read-only, same commands and image as the gates', () => {
    const { path, content } = generatePipeline('github-actions', project);
    expect(path).toBe('.github/workflows/ci.yml');
    const w = parse(content) as {
      on: object;
      permissions: object;
      jobs: {
        quality: {
          container: string;
          'timeout-minutes': number;
          steps: Array<{ uses?: string; name?: string; run?: string }>;
        };
      };
    };
    expect(w.permissions).toEqual({ contents: 'read' });
    expect(w.on).toEqual({ push: { branches: ['main'] }, pull_request: null });
    const { steps, container, 'timeout-minutes': minutes } = w.jobs.quality;
    expect(container).toBe('node:20-bookworm');
    expect(minutes).toBe(21);
    expect(steps.filter((s) => s.run).map((s) => [s.name, s.run])).toEqual([
      ['Setup', 'npm ci'],
      ['lint', 'npm run lint'],
      ['unit: "fast"', "npm test -- 'it'\\''s $HOME'"], // quoted: the shell changes nothing
    ]);
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(content).not.toMatch(/secrets\./);
  });

  it('Jenkins: same commands, quoted for Groovy', () => {
    const { path, content } = generatePipeline('jenkins', project);
    expect(path).toBe('Jenkinsfile');
    expect(content).toContain("image 'node:20-bookworm'");
    expect(content).toContain("stage('lint') { steps { sh 'npm run lint' } }");
    expect(content).toContain(String.raw`sh 'npm test -- \'it\'\\\'\'s $HOME\''`);
  });

  it('needs something to run', () => {
    expect(() => generatePipeline('jenkins', { ...project, gates: [] })).toThrow(/no gate commands/);
  });
});
