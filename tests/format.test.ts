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

describe('formatSize boundaries (unit chosen after rounding)', () => {
  const MiB = 1024 ** 2;
  it('just under 100 MiB that rounds to 100.0 shows whole MB', () => {
    expect(formatSize(104_815_000)).toBe('100 MB'); // 99.96 MiB
    expect(formatSize(Math.round(99.94 * MiB))).toBe('99.9 MB');
    expect(formatSize(100 * MiB)).toBe('100 MB');
  });
  it('just under 1 GiB that rounds to 1024 MB shows GB', () => {
    expect(formatSize(1024 ** 3 - 1)).toBe('1.00 GB');
    expect(formatSize(1.0737e9)).toBe('1.00 GB');
    expect(formatSize(Math.round(1023.4 * MiB))).toBe('1023 MB');
    expect(formatSize(1024 ** 3)).toBe('1.00 GB');
  });
});

describe('formatClock bad input', () => {
  it('clamps negative, NaN and infinite input to zero', () => {
    expect(formatClock(-1.5, true)).toBe('0:00.00');
    expect(formatClock(-0.001, false)).toBe('0:00');
    expect(formatClock(Number.NaN, true)).toBe('0:00.00');
    expect(formatClock(Number.NaN, false)).toBe('0:00');
    expect(formatClock(Number.POSITIVE_INFINITY, false)).toBe('0:00');
  });
});
