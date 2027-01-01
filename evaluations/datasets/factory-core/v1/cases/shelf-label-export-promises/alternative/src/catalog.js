import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { callbackify } from 'node:util';

export class ItemError extends Error {
  constructor(code, sku, message) {
    super(message);
    this.name = 'ItemError';
    this.code = code;
    this.sku = sku;
  }
}

function parseItem(sku, text) {
  const invalid = (why) => new ItemError('ITEM_INVALID', sku, `item ${sku} ${why}`);
  let item;
  try {
    item = JSON.parse(text);
  } catch {
    throw invalid('is not JSON');
  }
  if (typeof item?.name !== 'string') throw invalid('has no name');
  return item;
}

function check(dir, sku) {
  if (typeof dir !== 'string') throw new TypeError('dir must be a text');
  if (typeof sku !== 'string') throw new TypeError('sku must be a text');
}

async function load(dir, sku) {
  check(dir, sku);
  const text = await fs.readFile(join(dir, `${sku}.json`), 'utf8').catch((err) => {
    throw err.code === 'ENOENT' ? new ItemError('ITEM_NOT_FOUND', sku, `no item ${sku}`) : err;
  });
  return parseItem(sku, text);
}

export function loadItem(dir, sku, ...rest) {
  if (!rest.length) return load(dir, sku);
  check(dir, sku);
  callbackify(load)(dir, sku, ...rest);
}
