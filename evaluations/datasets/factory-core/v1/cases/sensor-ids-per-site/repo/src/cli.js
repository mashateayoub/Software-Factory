import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { InvalidError, NotFoundError } from './errors.js';
import { Registry } from './registry.js';
import { createServer } from './server.js';

const HEADER = 'device,at,value';

function parseCsv(text) {
  const [header, ...lines] = text.trimEnd().split(/\r?\n/);
  if (header !== HEADER) throw new InvalidError(`the first line must be ${HEADER}`);
  return lines.map((line, i) => {
    const fields = line.split(',');
    if (fields.length !== 3 || !fields[2].trim()) throw new InvalidError(`line ${i + 2} does not have 3 fields`);
    const [device, at, value] = fields;
    return { device, at, value: Number(value) };
  });
}

const COMMANDS = {
  serve(file, port = '8080') {
    const server = createServer({ file });
    server.listen(Number(port), () => console.log(`listening on port ${server.address().port}`));
  },
  import(file, csv) {
    let text;
    try {
      text = readFileSync(csv ?? '', 'utf8');
    } catch (e) {
      throw new InvalidError(`cannot read ${csv}: ${e.code}`);
    }
    console.log(`${new Registry(file).addReadings(parseCsv(text)).length} readings added`);
  },
  report(file) {
    const registry = new Registry(file);
    for (const { id, unit } of registry.list()) {
      const readings = registry.readings(id);
      const last = readings.at(-1);
      console.log(last ? `${id}: ${readings.length} readings, last ${last.value} ${unit} at ${last.at}` : `${id}: no readings`);
    }
  },
};

export function main([file, command, ...args]) {
  try {
    if (!file || !Object.hasOwn(COMMANDS, command ?? '')) throw new InvalidError('usage: cli.js FILE serve|import|report');
    COMMANDS[command](file, ...args);
    return 0;
  } catch (e) {
    if (!(e instanceof InvalidError || e instanceof NotFoundError)) throw e;
    console.error(`error: ${e.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
