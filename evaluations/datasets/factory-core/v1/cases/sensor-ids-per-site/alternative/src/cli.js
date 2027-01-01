import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { InvalidError, NotFoundError } from './errors.js';
import { MAIN } from './model.js';
import { Registry } from './registry.js';
import { createServer } from './server.js';

/** The first header is from before there were sites. */
const HEADERS = ['device,at,value', 'site,device,at,value'];

function parseCsv(text) {
  const [header, ...lines] = text.trimEnd().split(/\r?\n/);
  if (!HEADERS.includes(header)) throw new InvalidError(`the first line must be ${HEADERS.join(' or ')}`);
  const columns = header.split(',');
  return lines.map((line, i) => {
    const fields = line.split(',');
    if (fields.length !== columns.length || !fields.at(-1).trim()) throw new InvalidError(`line ${i + 2} does not have ${columns.length} fields`);
    const row = Object.fromEntries(columns.map((c, n) => [c, fields[n]]));
    return { ...row, site: row.site || MAIN, value: Number(row.value) };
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
    console.log(`${new Registry(file).addReadings(parseCsv(text))} readings added`);
  },
  report(file) {
    for (const site of new Registry(file).sites()) {
      const prefix = site.name === MAIN ? '' : `${site.name}/`;
      for (const { id, unit } of site.list()) {
        const readings = site.readings(id);
        const last = readings.at(-1);
        const text = last ? `${readings.length} readings, last ${last.value} ${unit} at ${last.at}` : 'no readings';
        console.log(`${prefix}${id}: ${text}`);
      }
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
