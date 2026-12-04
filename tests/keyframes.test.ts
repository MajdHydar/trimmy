import { describe, it, expect } from 'vitest';
import { snapStart, keyframeArgs, parseKeyframes } from '../src/engine/keyframes';
import { parseProgress } from '../src/engine/progress';

describe('snapStart', () => {
  it('snaps to the keyframe at or before start', () => {
    expect(snapStart([0, 0.5, 1, 1.5], 1.2)).toBe(1);
    expect(snapStart([0, 0.5, 1], 1)).toBe(1);
    expect(snapStart([0, 0.5], 0)).toBe(0);
  });
  it('falls back to the first keyframe', () => {
    expect(snapStart([2, 4], 1)).toBe(2);
  });
});

describe('parseKeyframes', () => {
  it('parses csv lines with CRLF and trailing commas', () => {
    expect(parseKeyframes('0.000000,\r\n0.500000\r\n1.000000\r\n')).toEqual([0, 0.5, 1]);
  });
});

describe('keyframeArgs', () => {
  it('formats the interval with fixed decimals, never exponent notation', () => {
    const a = keyframeArgs('a.mp4', 0, 1.7763568394002505e-15, 3);
    expect(a).toContain('0.000000%3.000000');
    expect(a).toContain('0');
    expect(a[a.length - 1]).toBe('a.mp4');
  });
});

describe('parseProgress', () => {
  it('maps ffmpeg progress lines to 0..1', () => {
    expect(parseProgress('out_time_us=3000000', 6)).toBe(0.5);
    expect(parseProgress('out_time_us=N/A', 6)).toBeNull();
    expect(parseProgress('progress=end\n', 6)).toBe(1);
    expect(parseProgress('out_time_us=9000000', 6)).toBe(1);
    expect(parseProgress('fps=60', 6)).toBeNull();
  });
});
