import { readFileSync } from 'node:fs';

/** The version of this factory, as the CLI compares it with its own. */
export const FACTORY_VERSION = (
  JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;
