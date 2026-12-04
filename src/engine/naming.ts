/**
 * A Windows path in one comparable form: the `\\?\` prefix dropped, `/` and doubled separators made one `\`, `.` and
 * `..` segments resolved, the trailing dots and spaces Windows ignores removed, and lower case. A UNC path keeps a
 * leading `\\`. (Short 8.3 names and links are not resolved.)
 */
function comparablePath(p: string): string {
  const unc = /^[\\/]{2}(?![?.][\\/])/.test(p);
  const parts: string[] = [];
  for (const raw of p.replace(/^[\\/]{2}[?.][\\/]/, '').split(/[\\/]+/)) {
    const seg = raw.replace(/[. ]+$/, (m) => (raw === m ? m : ''));
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return (unc ? '\\\\' : '') + parts.join('\\').toLowerCase();
}

/** Whether two Windows paths name the same file (case-insensitive, normalised; see comparablePath). */
export function samePath(a: string, b: string): boolean {
  return comparablePath(a) === comparablePath(b);
}

/**
 * The name typed in the Save dialog, made to end in `.mp4`: every output is MP4, and ffmpeg picks the format from the
 * extension, so a name without one (or with another one) gets `.mp4` added.
 */
export function asMp4Path(p: string): string {
  return /\.mp4$/i.test(p) ? p : `${p}.mp4`;
}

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
