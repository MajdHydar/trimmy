import { describe, expect, it } from 'vitest';
import type { MediaInfo } from '../src/engine/types';
import { fill, S } from '../src/strings';
import { fileName } from '../src/ui/saved';
import { earlierLine, fullLine, smallLine } from '../src/ui/trim';

const info: MediaInfo = {
  path: 'C:\Videos\clip.mp4',
  durationS: 1000,
  sizeBytes: 1e9 * (1000 / 90),
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  video: {
    index: 0, codec: 'h264', width: 3440, height: 1440, fps: 60, pixFmt: 'yuv420p', bitDepth: 8,
    isHdr: false, bitrateBps: null, transfer: null, primaries: null, matrix: null,
  },
  audio: [{ index: 1, codec: 'aac', channels: 2 }],
};

describe('fill', () => {
  it('replaces each placeholder and leaves unknown ones', () => {
    expect(fill(S.keeping, { len: '29.4 s', total: '1:30' })).toBe('Keeping 29.4 s of 1:30');
    expect(fill('{a} {b}', { a: 1 })).toBe('1 {b}');
  });
});

describe('save button lines', () => {
  it('full quality line comes from the size and time estimates', () => {
    expect(fullLine(info, 12.25, 41.65)).toBe('About 312 MB, identical to the original. Takes about 2 seconds.');
  });

  it('earlier note shows only for a gap over 0.5 s', () => {
    expect(earlierLine(12.25, 10.15)).toBe('Starts 2.1 s earlier than your handle so it stays full quality.');
    expect(earlierLine(12.25, 11.8)).toBeNull();
    expect(earlierLine(12.25, null)).toBeNull();
  });

  it('small line names the planned resolution, fps and time', () => {
    expect(smallLine(info, 12.25, 41.65, true, 'h264_nvenc')).toEqual({
      enabled: true,
      text: 'Under 20 MB at 1080p, 60 fps. Easy to send in any chat. Takes about 25 seconds.',
    });
  });

  it('small button is disabled when too long, with no encoder, or while detecting', () => {
    const long = smallLine(info, 0, 1000, true, 'h264_nvenc');
    expect(long.enabled).toBe(false);
    expect(long.text).toMatch(/^Too long to fit in 20 MB\. Keep it under \d+:\d\d\.$/);
    expect(smallLine(info, 0, 10, true, null)).toEqual({ enabled: false, text: "This PC can't make smaller files." });
    expect(smallLine(info, 0, 10, true, undefined)).toEqual({ enabled: false, text: '' });
  });
});

describe('fileName', () => {
  it('takes the last segment of a Windows or forward-slash path', () => {
    expect(fileName(String.raw`C:\Videos\A Gentlemen's ملف\clip (trimmed).mp4`)).toBe('clip (trimmed).mp4');
    expect(fileName('C:/x/y.mp4')).toBe('y.mp4');
  });
});
