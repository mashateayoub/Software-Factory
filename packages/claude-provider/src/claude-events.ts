import type { AgentExecutionEvent, Usage } from '@factory/contracts';
import { arr, num, obj, parseJsonLine, str } from '@factory/provider-sdk';

export interface ClaudeParseState {
  sessionId?: string;
  model?: string;
  commands: string[];
  files: Map<string, 'created' | 'modified' | 'deleted'>;
  final?: {
    subtype: string;
    isError: boolean;
    resultText?: string;
    structuredOutput?: unknown;
    numTurns?: number;
  };
  usage?: Usage;
  /** ISO time at which the limit that refused a request ends. */
  limitResetsAt?: string;
}

export const newClaudeState = (): ClaudeParseState => ({ commands: [], files: new Map() });

/** Translate one `claude -p --output-format stream-json --verbose` line into normalized events. */
export function parseClaudeLine(
  line: string,
  executionId: string,
  state: ClaudeParseState,
  at = new Date().toISOString(),
): AgentExecutionEvent[] {
  const ev = parseJsonLine(line);
  if (!ev)
    return line.trim() ? [{ type: 'log', executionId, at, level: 'debug', text: line.slice(0, 2000) }] : [];
  const base = { executionId, at };
  const type = str(ev.type);
  if (type === 'system') {
    if (str(ev.subtype) === 'init') {
      state.sessionId = str(ev.session_id);
      state.model = str(ev.model);
      return [
        {
          ...base,
          type: 'log',
          level: 'info',
          text: `claude session ${state.sessionId ?? '?'} model ${state.model ?? '?'}`,
        },
      ];
    }
    return [];
  }
  if (type === 'assistant') {
    const content = arr(obj(ev.message)?.content);
    const out: AgentExecutionEvent[] = [];
    for (const raw of content) {
      const block = obj(raw);
      if (!block) continue;
      if (block.type === 'text' && str(block.text))
        out.push({ ...base, type: 'message', text: str(block.text)! });
      if (block.type === 'tool_use') {
        const name = str(block.name) ?? 'tool';
        const input = obj(block.input) ?? {};
        if (name === 'Bash' && str(input.command)) {
          state.commands.push(str(input.command)!);
          out.push({ ...base, type: 'command', command: str(input.command)! });
        } else {
          out.push({
            ...base,
            type: 'tool_call',
            tool: name,
            status: 'started',
            input: JSON.stringify(input).slice(0, 500),
          });
        }
        const filePath = str(input.file_path) ?? str(input.notebook_path);
        if (
          filePath &&
          (name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit')
        ) {
          const change = name === 'Write' && !state.files.has(filePath) ? 'created' : 'modified';
          state.files.set(filePath, state.files.get(filePath) ?? change);
          out.push({ ...base, type: 'file_change', path: filePath, change });
        }
      }
    }
    return out;
  }
  if (type === 'rate_limit_event') {
    const info = obj(ev.rate_limit_info);
    const resetsAt = num(info?.resetsAt); // Unix seconds
    if (info?.status === 'rejected' && resetsAt)
      state.limitResetsAt = new Date(resetsAt * 1000).toISOString();
    return [];
  }
  if (type === 'result') {
    const u = obj(ev.usage);
    state.usage = {
      source: u || num(ev.total_cost_usd) !== undefined ? 'reported' : 'unknown',
      inputTokens: num(u?.input_tokens),
      outputTokens: num(u?.output_tokens),
      cachedInputTokens: num(u?.cache_read_input_tokens),
      costUsd: num(ev.total_cost_usd),
      durationMs: num(ev.duration_ms),
      model: state.model,
    };
    state.final = {
      subtype: str(ev.subtype) ?? 'unknown',
      isError: ev.is_error === true,
      resultText: str(ev.result),
      structuredOutput: ev.structured_output,
      numTurns: num(ev.num_turns),
    };
    state.sessionId = str(ev.session_id) ?? state.sessionId;
    return [{ ...base, type: 'usage', usage: state.usage }];
  }
  return [];
}
