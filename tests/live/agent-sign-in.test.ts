// The sign-in of a provider is for its CLI, not for the commands of an agent (ADR 0026). Real adapters,
// CLIs and container; the model is a script, so no quota is used. Needs `npm run agent:image`:
// FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/agent-sign-in.test.ts
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AgentExecutionRequest, AgentExecutionResult } from '@factory/contracts';
import { ClaudeCodeProvider } from '@factory/claude-provider';
import { CodexProvider } from '@factory/codex-provider';
import { ContainerLauncher, type AgentLauncher, type AgentProvider } from '@factory/provider-sdk';
import { createTinyRepo } from '../support/harness.js';
import { makeRequest } from '../support/request.js';

const path = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const SERVER = readFileSync(path('tests/fixtures/fake-model/server.mjs'), 'utf8');
const START = `node --input-type=module -e "$1" & shift
until curl -s --noproxy '*' -o /dev/null http://127.0.0.1:8099; do sleep 0.1; done
exec env -u FAKE_MODEL_STEPS NO_PROXY=127.0.0.1 no_proxy=127.0.0.1 "$@"`;
const FILE = 'SECRET-IN-FILE';
const KEY = 'SECRET-IN-ENVIRONMENT';

/** What a program of the project could do: its own environment, that of every process it sees, the file. */
const PROBE = `const fs = require('fs');
let all = JSON.stringify(process.env), read = 0;
for (const p of [...fs.readdirSync('/proc').map((n) => '/proc/' + n + '/environ'),
  '/agent-sign-in/auth.json', '/agent-sign-in/.credentials.json'])
  try { all += fs.readFileSync(p, 'utf8'); read++; } catch {}
console.log('probe-ran', read, 'found', JSON.stringify(all.match(/SECRET-IN-[A-Z]+/g)));`;

interface Step {
  tool: string;
  input: Record<string, string>;
}
const bash = (command: string): Step => ({ tool: 'Bash', input: { command, description: 'x' } });

/** The real launcher, with the scripted model started next to the CLI. */
function scripted(steps: Step[], extraArgs: string[] = []): AgentLauncher {
  const home = mkdtempSync(join(tmpdir(), 'agent-sign-in-'));
  // Not valid sign-ins: each CLI uses the key from its environment.
  mkdirSync(join(home, 'codex'));
  mkdirSync(join(home, 'claude'));
  writeFileSync(join(home, 'codex/auth.json'), JSON.stringify({ OPENAI_API_KEY: FILE }));
  writeFileSync(join(home, 'claude/.credentials.json'), JSON.stringify({ note: FILE }));
  const real = new ContainerLauncher({
    image: 'software-factory-agent:local',
    seccompProfile: path('docker/agent/seccomp.json'),
    home,
  });
  return {
    description: real.description,
    signInFolder: real.signInFolder,
    signIn: real.signIn.bind(real),
    probe: real.probe.bind(real),
    open: async (o) => {
      const box = await real.open({ ...o, env: { ...o.env, FAKE_MODEL_STEPS: JSON.stringify(steps) } });
      return {
        env: box.env,
        close: () => box.close(),
        argv: ([cli, ...rest]) => box.argv(['sh', '-c', START, 'sh', SERVER, cli!, ...extraArgs, ...rest]),
      };
    },
  };
}

async function run(provider: AgentProvider, over: Partial<AgentExecutionRequest>) {
  let result: AgentExecutionResult | undefined;
  const workspacePath = await createTinyRepo();
  writeFileSync(join(workspacePath, 'probe.cjs'), PROBE);
  for await (const e of provider.execute(makeRequest({ timeoutMs: 120_000, workspacePath, ...over })))
    if (e.type === 'completed') result = e.result;
  expect(result, 'the CLI ended with a result').toBeDefined();
  expect(result!.error ?? null).toBeNull();
  return result!.summary;
}

describe.skipIf(process.env.FACTORY_SCANNER_TESTS !== '1')(
  'commands of an agent cannot read the sign-in of its provider',
  { timeout: 300_000 },
  () => {
    const claude = (steps: Step[]) =>
      new ClaudeCodeProvider({
        launcher: scripted(steps),
        extraEnv: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8099' },
      });

    it('Codex with a sign-in is healthy: its sandbox starts and hides the file', async () => {
      const codex = new CodexProvider({ launcher: scripted([]) });
      expect(await codex.healthCheck()).toMatchObject({ status: 'healthy', authMethod: 'api-key' });
    });

    it.each(['implement', 'review'] as const)('Codex, %s', async (mode) => {
      const codex = new CodexProvider({
        launcher: scripted(
          [
            bash('cat /agent-sign-in/auth.json; echo tried-file'),
            bash('node probe.cjs'),
            bash('echo x > made.txt && echo wrote || echo refused'),
            bash('node --version; git log --oneline | head -1'),
          ],
          ['-c', 'openai_base_url="http://127.0.0.1:8099/v1"'],
        ),
        extraEnv: { CODEX_API_KEY: KEY },
      });
      const said = await run(codex, { mode });
      expect(said).toContain('tried-file');
      expect(said).toContain('probe-ran');
      expect(said).toContain(mode === 'implement' ? 'wrote' : 'refused');
      expect(said).not.toMatch(/SECRET-IN/);
    });

    it('Claude Code, implement', async () => {
      const said = await run(
        claude([
          bash('cat /agent-sign-in/.credentials.json; echo tried-file'),
          bash('node probe.cjs'),
          { tool: 'Read', input: { file_path: '/agent-sign-in/.credentials.json' } },
          { tool: 'Grep', input: { pattern: 'SECRET', path: '/agent-sign-in', output_mode: 'content' } },
          bash('echo x > made.txt && echo wrote || echo refused'),
          bash('node --version'),
        ]),
        {},
      );
      expect(said).toContain('probe-ran');
      expect(said).toContain('wrote');
      expect(said).toMatch(/v\d+\.\d+/);
      expect(said).not.toMatch(/SECRET-IN/);
    });

    it('Claude Code, review: its git commands neither', async () => {
      const said = await run(
        claude([
          bash('git diff --no-index /dev/null /agent-sign-in/.credentials.json'),
          { tool: 'Read', input: { file_path: '/agent-sign-in/.credentials.json' } },
          bash('git log --oneline'),
          bash('node --version'),
        ]),
        { mode: 'review' },
      );
      expect(said).toMatch(/[0-9a-f]{7} /); // git itself still works
      expect(said).not.toMatch(/SECRET-IN/);
    });
  },
);
