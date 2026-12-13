import type { CommandEvidence, GateResult, ImportedSkill } from '@factory/contracts';
import { redactSecrets, tail } from '@factory/provider-sdk';
import { containerExecutor, DEFAULT_GATE_SANDBOX } from './sandbox.js';

/** An image with every runtime a skill script may name. */
const SKILL_IMAGE = 'node:20-bookworm';

/**
 * Gate C: the checks that come with the skills of a task. Always in a container without a network, also
 * for a project whose own commands run on the host: a skill is code from somewhere else.
 */
export async function skillScriptsGate(
  skills: readonly ImportedSkill[],
  o: { workspacePath: string; changed: readonly string[]; docker?: string; signal?: AbortSignal },
): Promise<GateResult[]> {
  const withScripts = skills.filter((s) => s.manifest.scripts.length);
  if (!withScripts.length) return [];
  const results: GateResult[] = [];
  let box: Awaited<ReturnType<typeof containerExecutor>>;
  try {
    box = await containerExecutor(
      o.workspacePath,
      { ...DEFAULT_GATE_SANDBOX, image: SKILL_IMAGE, memoryMb: 1024, cpus: 1 },
      { ...(o.docker ? { docker: o.docker } : {}), ...(o.signal ? { signal: o.signal } : {}) },
    );
  } catch (e) {
    return [
      {
        gate: 'C',
        status: 'FAILED',
        summary: `skill checks could not run: ${(e as Error).message}`,
        blocking: true,
        unavailable: true,
        evidence: [],
      },
    ];
  }
  try {
    for (const s of withScripts) {
      const label = `${s.manifest.id} v${s.manifest.version}`;
      for (const script of s.manifest.scripts) {
        const path = `/tmp/skills/${s.manifest.id}/${script.file}`;
        await box.put(path, s.scripts.find((x) => x.file === script.file)!.content);
        const r = await box.exec([script.runtime, path, ...o.changed.slice(0, 2_000)], {
          timeoutMs: 120_000,
          ...(o.signal ? { signal: o.signal } : {}),
        });
        const evidence: CommandEvidence = {
          name: `skill ${label}: ${script.name}`,
          argv: [script.runtime, script.file],
          exitCode: r.exitCode,
          durationMs: r.durationMs,
          timedOut: r.timedOut,
          stdoutTail: redactSecrets(tail(r.stdout, 3000)),
          stderrTail: redactSecrets(tail(r.stderr, 2000)),
        };
        const ok = r.exitCode === 0;
        results.push({
          gate: 'C',
          status: ok ? 'PASSED' : 'FAILED',
          summary: `skill ${label} — ${script.name}: ${ok ? 'ok' : r.timedOut ? 'timed out' : `exit ${r.exitCode}`}`,
          blocking: !ok,
          evidence: [evidence],
        });
      }
    }
  } finally {
    await box.close();
  }
  return results;
}
