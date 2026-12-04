import { describe, expect, it } from 'vitest';
import { clampEnd, clampStart, MIN_SELECTION_S, timeAt } from '../src/app/trimbar';

describe('trimbar', () => {
  it('maps a bar position to a time', () => {
    expect(timeAt(150, 600, 90)).toBe(22.5);
    expect(timeAt(-20, 600, 90)).toBe(0);
    expect(timeAt(700, 600, 90)).toBe(90);
    expect(timeAt(10, 0, 90)).toBe(0);
  });

  it('keeps the start at least the minimum selection before the end', () => {
    expect(MIN_SELECTION_S).toBe(0.1);
    expect(clampStart(50, 41.65)).toBe(41.55);
    expect(clampStart(-1, 10)).toBe(0);
    expect(clampStart(3, 10)).toBe(3);
  });

  it('keeps the end within the clip and after the start', () => {
    expect(clampEnd(95, 10, 90)).toBe(90);
    expect(clampEnd(5, 10, 90)).toBeCloseTo(10.1, 9);
    expect(clampEnd(40, 10, 90)).toBe(40);
  });
});
