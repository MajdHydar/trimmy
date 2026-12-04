import { describe, expect, it } from 'vitest';
import { formatClock, formatSeconds, formatSize } from '../src/engine/format';

describe('formatClock', () => {
  it('formats with hundredths', () => {
    expect(formatClock(12.25, true)).toBe('0:12.25');
    expect(formatClock(0.29, true)).toBe('0:00.29');
    expect(formatClock(59.996, true)).toBe('1:00.00');
    expect(formatClock(3725.5, true)).toBe('1:02:05.50');
  });
  it('formats without hundredths', () => {
    expect(formatClock(90.155, false)).toBe('1:30');
  });
});

describe('formatSeconds', () => {
  it('shows one decimal', () => {
    expect(formatSeconds(29.4)).toBe('29.4 s');
  });
});

describe('formatSize', () => {
  it('uses MiB math labelled MB', () => {
    expect(formatSize(18_600_000)).toBe('17.7 MB');
    expect(formatSize(403_701_760)).toBe('385 MB');
  });
  it('switches to GB with two decimals', () => {
    expect(formatSize(2_400_000_000)).toBe('2.24 GB');
  });
});
