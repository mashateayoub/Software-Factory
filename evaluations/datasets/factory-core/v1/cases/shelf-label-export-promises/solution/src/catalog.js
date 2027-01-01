import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promiseOrCallback } from './callback.js';

export class ItemError extends Error {
  constructor(code, sku, message) {
    super(message);
    this.name = 'ItemError';
    this.code = code;
    this.sku = sku;
  }
}

async function readItem(dir, sku) {
  let text;
  try {
    text = await readFile(join(dir, `${sku}.json`), 'utf8');
  } catch (err) {
    throw err.code === 'ENOENT' ? new ItemError('ITEM_NOT_FOUND', sku, `no item ${sku}`) : err;
  }
  let item;
  try {
    item = JSON.parse(text);
  } catch {
    throw new ItemError('ITEM_INVALID', sku, `item ${sku} is not JSON`);
  }
  if (!item || typeof item.name !== 'string') {
    throw new ItemError('ITEM_INVALID', sku, `item ${sku} has no name`);
  }
  return item;
}

export function loadItem(dir, sku, callback) {
  const check = () => {
    if (typeof dir !== 'string') throw new TypeError('dir must be a text');
    if (typeof sku !== 'string') throw new TypeError('sku must be a text');
  };
  return promiseOrCallback(callback, check, () => readItem(dir, sku));
}
