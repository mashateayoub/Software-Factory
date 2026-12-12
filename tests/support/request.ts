import { fileURLToPath } from 'node:url';
import type { AgentExecutionRequest } from '@factory/contracts';

export const fixture = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

export function makeRequest(over: Partial<AgentExecutionRequest> = {}): AgentExecutionRequest {
  return {
    projectId: 'proj-1',
    taskId: 'task-1',
    executionId: `exec-${Math.random().toString(36).slice(2, 8)}`,
    correlationId: 'corr-1',
    mode: 'implement',
    role: 'backend-engineer',
    systemInstructions: 'Follow factory policy.',
    modeInstructions: 'You are IMPLEMENTING the task.',
    taskSpecification: 'Add multiply(a,b) to src/math.js',
    acceptanceCriteria: ['multiply(2,3) === 6'],
    context: [],
    workspacePath: process.cwd(),
    allowedTools: [],
    deniedTools: [],
    policy: { sandbox: 'workspace-write', networkAccess: false, autonomyLevel: 2 },
    timeoutMs: 10_000,
    ...over,
  };
}
