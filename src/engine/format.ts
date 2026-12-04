const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Clock text like 1:02:05.50 / 0:12.25 / 1:30. Rounds the total first, then splits. */
export function formatClock(seconds: number, hundredths: boolean): string {
  const total = hundredths ? Math.round(seconds * 100) : Math.round(seconds);
  const perSecond = hundredths ? 100 : 1;
  const whole = Math.floor(total / perSecond);
  const frac = total % perSecond;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const head = h > 0 ? `${h}:${pad2(m)}` : `${m}`;
  const tail = hundredths ? `${pad2(s)}.${pad2(frac)}` : pad2(s);
  return `${head}:${tail}`;
}

export function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

/** MiB math, labelled MB like Explorer. */
export function formatSize(bytes: number): string {
  const gib = 1024 ** 3;
  if (bytes >= gib) return `${(bytes / gib).toFixed(2)} GB`;
  const mb = bytes / 1024 ** 2;
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}
