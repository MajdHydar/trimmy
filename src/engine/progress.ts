/** Maps one line of `ffmpeg -progress pipe:1` output to a fraction in 0..1, or null if it carries none. */
export function parseProgress(line: string, totalS: number): number | null {
  const t = line.trim();
  if (t === 'progress=end') return 1;
  const m = /^out_time_us=(\d+)$/.exec(t);
  if (!m || !(totalS > 0)) return null;
  return Math.min(1, Math.max(0, Number(m[1]) / 1e6 / totalS));
}
