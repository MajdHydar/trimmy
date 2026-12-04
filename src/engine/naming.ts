/** `<stem> (trimmed).mp4` next to the source; `(trimmed 2)`, `(trimmed 3)`... on a clash. Never overwrites. */
export async function outputPath(
  inPath: string,
  kind: 'trimmed' | 'small',
  exists: (p: string) => Promise<boolean>,
): Promise<string> {
  const slash = Math.max(inPath.lastIndexOf('\\'), inPath.lastIndexOf('/'));
  const dir = inPath.slice(0, slash + 1);
  const file = inPath.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  for (let n = 1; ; n++) {
    const p = `${dir}${stem} (${n === 1 ? kind : `${kind} ${n}`}).mp4`;
    if (!(await exists(p))) return p;
  }
}
