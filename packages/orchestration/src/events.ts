import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { FactoryEvent, FactoryEventType } from '@factory/contracts';
import { redactDeep } from '@factory/provider-sdk';

/** Redact a payload by serializing and scrubbing credential-looking values. */
/** Redact every string value first: serialising first escapes quotes and defeats patterns such as password="…". */
export function redactPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return redactDeep(payload);
}

export function makeEvent(
  type: FactoryEventType,
  ids: {
    projectId: string;
    taskId?: string | null;
    executionId?: string | null;
    workflowId?: string | null;
    correlationId: string;
  },
  actor: string,
  payload: Record<string, unknown> = {},
): FactoryEvent {
  return {
    id: randomUUID(),
    type,
    at: new Date().toISOString(),
    projectId: ids.projectId,
    workflowId: ids.workflowId ?? null,
    taskId: ids.taskId ?? null,
    executionId: ids.executionId ?? null,
    correlationId: ids.correlationId,
    actor,
    payloadVersion: 1,
    payload: redactPayload(payload),
  };
}

/** In-process event bus feeding SSE subscribers (persistence is done by the store). */
export class EventBus {
  private readonly emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(1000);
  }
  publish(e: FactoryEvent): void {
    this.emitter.emit('event', e);
  }
  subscribe(listener: (e: FactoryEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
