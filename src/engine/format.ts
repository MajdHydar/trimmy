const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Clock text like 1:02:05.50 / 0:12.25 / 1:30. Rounds the total first, then splits. Negative or non-finite input shows as zero. */
export function formatClock(seconds: number, hundredths: boolean): string {
  const t = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = hundredths ? Math.round(t * 100) : Math.round(t);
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

/** MiB math, labelled MB like Explorer. The unit is picked after rounding, so 1023.6 MiB shows as 1.00 GB, not 1024 MB. */
export function formatSize(bytes: number): string {
  const mb = bytes / 1024 ** 2;
  if (Math.round(mb) >= 1024) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  const oneDecimal = mb.toFixed(1);
  return Number(oneDecimal) >= 100 ? `${Math.round(mb)} MB` : `${oneDecimal} MB`;
}
