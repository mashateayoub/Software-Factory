import type { AgentExecutionEvent, Usage } from '@factory/contracts';
import { arr, num, obj, parseJsonLine, str } from '@factory/provider-sdk';

export interface CodexParseState {
  sessionId?: string;
  lastMessage?: string;
  commands: string[];
  files: Map<string, 'created' | 'modified' | 'deleted'>;
  usage?: Usage;
  errors: string[];
  /** Codex reported how its turn ended (completed, failed or an error). */
  turnEnded?: boolean;
}

export const newCodexState = (): CodexParseState => ({ commands: [], files: new Map(), errors: [] });

const FILE_KIND: Record<string, 'created' | 'modified' | 'deleted'> = {
  add: 'created',
  delete: 'deleted',
  update: 'modified',
};

/**
 * Translate one `codex exec --json` JSONL line into normalized events.
 * Unknown event types are kept as debug logs (forward compatible).
 */
export function parseCodexLine(
  line: string,
  executionId: string,
  state: CodexParseState,
  at = new Date().toISOString(),
): AgentExecutionEvent[] {
  const ev = parseJsonLine(line);
  if (!ev)
    return line.trim() ? [{ type: 'log', executionId, at, level: 'debug', text: line.slice(0, 2000) }] : [];
  const type = str(ev.type) ?? 'unknown';
  const base = { executionId, at };
  switch (type) {
    case 'thread.started':
      state.sessionId = str(ev.thread_id);
      return [{ ...base, type: 'log', level: 'info', text: `codex thread ${state.sessionId ?? '?'}` }];
    case 'turn.completed': {
      state.turnEnded = true;
      const u = obj(ev.usage);
      if (!u) return [];
      state.usage = {
        source: 'reported',
        inputTokens: num(u.input_tokens),
        outputTokens: num(u.output_tokens),
        cachedInputTokens: num(u.cached_input_tokens),
      };
      return [{ ...base, type: 'usage', usage: state.usage }];
    }
    case 'turn.failed':
    case 'error': {
      state.turnEnded = true;
      const msg = str(obj(ev.error)?.message) ?? str(ev.message) ?? JSON.stringify(ev).slice(0, 500);
      state.errors.push(msg);
      return [{ ...base, type: 'log', level: 'error', text: msg }];
    }
    case 'item.started':
    case 'item.updated':
    case 'item.completed': {
      const item = obj(ev.item);
      if (!item) return [];
      const itemType = str(item.type) ?? str(item.item_type);
      const completed = type === 'item.completed';
      if (itemType === 'agent_message' && completed) {
        const text = str(item.text) ?? '';
        state.lastMessage = text;
        return [{ ...base, type: 'message', text }];
      }
      if (itemType === 'command_execution' && completed) {
        const command = str(item.command) ?? '';
        state.commands.push(command);
        const exit = num(item.exit_code);
        return [{ ...base, type: 'command', command, exitCode: exit ?? null }];
      }
      if (itemType === 'file_change' && completed) {
        return arr(item.changes).flatMap((c) => {
          const change = obj(c);
          const path = str(change?.path);
          if (!path) return [];
          const kind = FILE_KIND[str(change?.kind) ?? 'update'] ?? 'modified';
          state.files.set(path, kind);
          return [{ ...base, type: 'file_change' as const, path, change: kind }];
        });
      }
      if (itemType === 'mcp_tool_call' || itemType === 'web_search') {
        const tool =
          itemType === 'web_search' ? 'web_search' : `${str(item.server) ?? 'mcp'}.${str(item.tool) ?? '?'}`;
        return [{ ...base, type: 'tool_call', tool, status: completed ? 'completed' : 'started' }];
      }
      if (itemType === 'error' && completed) {
        const msg = str(item.message) ?? 'codex item error';
        return [{ ...base, type: 'log', level: 'warn', text: msg }];
      }
      return [];
    }
    default:
      return [{ ...base, type: 'log', level: 'debug', text: `codex event ${type}` }];
  }
}
