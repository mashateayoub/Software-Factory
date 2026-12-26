// For people who write cases: npm run eval:check -- <dataset> <version> [case…] [--host]
import { fileURLToPath } from 'node:url';
import { loadDataset, publishDataset } from './dataset.js';
import { validateDataset } from './validate.js';

const root =
  process.env.FACTORY_EVALUATIONS_DIR ??
  fileURLToPath(new URL('../../../evaluations/datasets', import.meta.url));
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const [name, version, ...only] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const unknown = flags.filter((f) => f !== '--host' && f !== '--publish');
if (!name || !version || unknown.length) {
  console.error(
    'usage: npm run eval:check -- <dataset> <version> [case…] [--host] [--publish]\n' +
      '  --host     run the checks on this machine instead of in containers (only for code you trust)\n' +
      '  --publish  write the manifest when every case is valid; the version can then not change any more',
  );
  process.exit(2);
}
try {
  // A draft may contain cases that are still being written: only the ones asked for are judged.
  const all = await loadDataset(root, name, version, only.length ? { verify: false } : {});
  const missing = only.filter((id) => !all.cases.some((c) => c.definition.id === id));
  if (missing.length) throw new Error(`no such case: ${missing.join(', ')}`);
  const dataset = only.length
    ? { ...all, cases: all.cases.filter((c) => only.includes(c.definition.id)) }
    : all;
  const problems = await validateDataset(dataset, {
    sandbox: flags.includes('--host') ? 'host' : 'container',
    onCase: (id, found) =>
      console.log(`${found.length ? '✘' : '✔'} ${id}${found.map((p) => `\n    ${p}`).join('')}`),
  });
  console.log(`${dataset.cases.length} cases, ${problems.length} problems`);
  if (problems.length || !dataset.cases.length) process.exitCode = 1;
  else if (flags.includes('--publish')) {
    if (only.length) throw new Error('a dataset is published as a whole: leave out the case names');
    console.log(`published ${name}@${version}: ${(await publishDataset(root, name, version)).checksum}`);
  }
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exitCode = 1;
}
