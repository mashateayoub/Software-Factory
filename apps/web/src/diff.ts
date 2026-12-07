/** A unified git diff split into files, hunks and typed lines (for the diff viewer). */
export interface DiffLine {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  oldNo: number | null;
  newNo: number | null;
}
export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}
export interface DiffFile {
  path: string;
  status: 'added' | 'deleted' | 'modified';
  hunks: DiffHunk[];
  binary: boolean;
}

export function parseUnifiedDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(raw);
      file = { path: m?.[1] ?? raw.slice(11), status: 'modified', hunks: [], binary: false };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (raw.startsWith('new file mode')) file.status = 'added';
    else if (raw.startsWith('deleted file mode')) file.status = 'deleted';
    else if (raw.startsWith('Binary files')) file.binary = true;
    else if (raw.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
      oldNo = Number(m?.[1] ?? 0);
      newNo = Number(m?.[2] ?? 0);
      hunk = { header: raw, lines: [] };
      file.hunks.push(hunk);
    } else if (hunk && !raw.startsWith('\\')) {
      if (raw.startsWith('+') && !raw.startsWith('+++'))
        hunk.lines.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo: newNo++ });
      else if (raw.startsWith('-') && !raw.startsWith('---'))
        hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++, newNo: null });
      else if (raw.startsWith(' '))
        hunk.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return files;
}
