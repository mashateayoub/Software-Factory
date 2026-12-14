// The real agent image and CLIs, not signed in, so no quota is used. Needs `npm run agent:image`:
// FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/agent-sandbox.test.ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ClaudeCodeProvider } from '@factory/claude-provider';
import { CodexProvider } from '@factory/codex-provider';
import { ContainerLauncher, runProcess } from '@factory/provider-sdk';
import { createTinyRepo } from '../support/harness.js';
import { makeRequest } from '../support/request.js';

const launcher = () =>
  new ContainerLauncher({
    image: 'software-factory-agent:local',
    seccompProfile: fileURLToPath(new URL('../../docker/agent/seccomp.json', import.meta.url)),
    home: mkdtempSync(join(tmpdir(), 'agent-live-')),
  });

describe.skipIf(process.env.FACTORY_SCANNER_TESTS !== '1')(
  'real CLIs in the container',
  { timeout: 300_000 },
  () => {
    it('both start, their own sandboxes work inside, and they say how to sign in', async () => {
      const codex = new CodexProvider({ launcher: launcher() });
      const claude = new ClaudeCodeProvider({ launcher: launcher() });
      expect(await codex.getCapabilities()).toMatchObject({ installed: true, structuredOutput: true });
      expect(await claude.getCapabilities()).toMatchObject({ installed: true, structuredOutput: true });
      expect(await codex.healthCheck()).toMatchObject({
        status: 'unavailable',
        authenticated: false,
        detail: expect.stringMatching(/CODEX_HOME=\S+ codex login/),
      });
      expect(await claude.healthCheck()).toMatchObject({
        status: 'unavailable',
        authenticated: false,
        detail: expect.stringMatching(/CLAUDE_CONFIG_DIR=\S+ claude auth login/),
      });
      for (const argv of [
        ['codex', 'sandbox', '--', 'true'],
        ['bwrap', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-all', 'true'],
      ])
        expect((await launcher().probe('codex', argv, {})).exitCode).toBe(0);
      // With its own sandbox working, Claude Code gives an implementer a shell.
      const argv = claude.buildArgv(makeRequest());
      expect(argv).toContain('--settings');
    });

    it('the proxy lets the provider through, and only the provider', async () => {
      const workspacePath = await createTinyRepo();
      const box = await launcher().open({
        provider: 'claude-code',
        request: makeRequest({ workspacePath }),
        env: {},
      });
      const r = await runProcess(
        box.argv([
          'sh',
          '-c',
          'for h in api.anthropic.com api.openai.com; do curl -s -m 20 -o /dev/null -w "$h %{http_code}\\n" https://$h/v1/models; done',
        ]),
        { env: box.env, timeoutMs: 60_000 },
      );
      await box.close();
      expect(r.stdout).toMatch(/api\.anthropic\.com [1-5]\d\d/);
      expect(r.stdout).toContain('api.openai.com 000');
    });
  },
);
