/** The shortest selection the handles allow. */
export const MIN_SELECTION_S = 0.1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Time under a point `x` pixels from the bar's left edge. */
export function timeAt(x: number, width: number, durationS: number): number {
  if (!(width > 0)) return 0;
  return clamp(x / width, 0, 1) * durationS;
}

export function clampStart(t: number, end: number): number {
  return clamp(t, 0, Math.max(0, end - MIN_SELECTION_S));
}

export function clampEnd(t: number, start: number, duration: number): number {
  return clamp(t, Math.min(duration, start + MIN_SELECTION_S), duration);
}
