import { useEffect, useRef, useState } from 'react';
import { headers } from './api';
import type { FactoryEvent } from './model';

export type StreamStatus = 'connecting' | 'live' | 'down';

/** Parse server-sent events out of a text chunk stream; returns the unconsumed remainder. */
export function drainSse(buffer: string, onData: (data: string) => void): string {
  let idx: number;
  while ((idx = buffer.indexOf('\n\n')) >= 0) {
    const frame = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 2);
    const data = frame
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (data) onData(data);
  }
  return buffer;
}

/**
 * Follow /events with fetch (EventSource cannot send the bearer token), reconnecting with backoff.
 * `onEvent` always sees the latest callback without restarting the stream.
 */
export function useEventStream(projectId: string | null, onEvent: (e: FactoryEvent) => void): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (!projectId) return;
    const abort = new AbortController();
    let attempt = 0;
    const run = async () => {
      while (!abort.signal.aborted) {
        try {
          setStatus('connecting');
          const res = await fetch(`/events?projectId=${encodeURIComponent(projectId)}`, {
            headers: { ...headers(), accept: 'text/event-stream' },
            signal: abort.signal,
          });
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          setStatus('live');
          attempt = 0;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf = drainSse(buf + value, (d) => {
              try {
                handler.current(JSON.parse(d) as FactoryEvent);
              } catch {
                /* ignore malformed frames */
              }
            });
          }
        } catch {
          if (abort.signal.aborted) return;
        }
        setStatus('down');
        attempt++;
        await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
      }
    };
    void run();
    return () => abort.abort();
  }, [projectId]);
  return status;
}
