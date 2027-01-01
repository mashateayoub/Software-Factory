import { randomUUID } from 'node:crypto';

/** `R-3f2a90c1`: short enough to read out over the phone. */
export const newId = (prefix) => `${prefix}-${randomUUID().slice(0, 8)}`;
