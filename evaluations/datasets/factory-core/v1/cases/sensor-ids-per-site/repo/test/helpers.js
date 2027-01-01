import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../src/server.js';

export function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'cold-chain-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** Starts the server on a free port; returns (method, path, body) => { status, body }. */
export async function start(t, file) {
  const server = createServer({ file });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
}

export const FREEZER = { name: 'Freezer', unit: 'C', min: -25, max: -18 };
