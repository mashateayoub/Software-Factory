// Refuses a SQL migration that removes data without a comment that says why that is safe.
import { existsSync, readFileSync } from 'node:fs';

const DESTRUCTIVE =
  /\b(?:DROP\s+(?:TABLE|COLUMN|SCHEMA|DATABASE)|TRUNCATE\b|DELETE\s+FROM|ALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE)\b/i;
const problems = [];
for (const path of process.argv.slice(2)) {
  if (!/(?:^|\/)(?:migrations|migrate)\/.*\.sql$/.test(path) || !existsSync(path)) continue;
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!DESTRUCTIVE.test(line.replace(/--.*$/, ''))) return;
    // The comment may be on the same line or in the comment block directly above.
    let above = i - 1;
    const comment = [line];
    while (above >= 0 && /^\s*--/.test(lines[above])) comment.push(lines[above--]);
    if (!comment.some((c) => /--\s*destructive:\s*\S/i.test(c)))
      problems.push(`${path}:${i + 1}: ${line.trim()}`);
  });
}
if (problems.length) {
  console.error(`Data is removed without a "-- destructive: <reason>" comment:\n${problems.join('\n')}`);
  process.exit(1);
}
