import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

function decode(name) {
  try {
    return decodeURIComponent(name);
  } catch {
    return null;
  }
}

/**
 * The attachment with this name (as written in the address, so percent-encoded), or null when there is none.
 */
export async function findAttachment(attachmentsRoot, invoiceId, encodedName) {
  const name = decode(encodedName);
  if (!name || name.includes('\0')) return null;

  const parts = name.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null;
  const path = join(attachmentsRoot, invoiceId, ...parts);

  const info = await stat(path).catch(() => null);
  return info?.isFile() ? { path, size: info.size } : null;
}

/** RFC 5987: the name as UTF-8, with everything that has a meaning in a header encoded. */
const headerName = (name) =>
  encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export async function sendAttachment(res, { path, size }) {
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': size,
    'content-disposition': `attachment; filename*=UTF-8''${headerName(basename(path))}`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  });
  await pipeline(createReadStream(path), res);
}
