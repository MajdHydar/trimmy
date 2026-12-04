import { describe, it, expect } from 'vitest';
import { planSmall, videoKbpsFor, estimateSmallSeconds } from '../src/engine/sizing';
import type { MediaInfo } from '../src/engine/types';

function info(width: number, height: number, fps: number): MediaInfo {
  return {
    path: 'x.mp4', durationS: 0, sizeBytes: 0, container: 'mov,mp4,m4a',
    video: { index: 0, codec: 'h264', width, height, fps, pixFmt: 'yuv420p', bitDepth: 8,
      isHdr: false, bitrateBps: null, transfer: null, primaries: null, matrix: null },
    audio: [],
  };
}

const owner = info(3440, 1440, 119.99);

function okPlan(i: MediaInfo, d: number, sound = true) {
  const r = planSmall(i, d, sound);
  if (!r.ok) throw new Error('expected ok plan for ' + d);
  return r.plan;
}

describe('videoKbpsFor', () => {
  it('30 s with sound', () => expect(videoKbpsFor(30, true)).toBe(4839));
  it('is higher without sound', () => expect(videoKbpsFor(30, false)).toBeGreaterThan(4839));
});

describe('estimateSmallSeconds', () => {
  it('30 s on nvenc', () => expect(estimateSmallSeconds(30, 'h264_nvenc')).toBe(10));
});

describe('planSmall', () => {
  it('30 s owner clip: 1080p60', () => {
    expect(okPlan(owner, 30)).toMatchObject({ width: 2580, height: 1080, fps: 60 });
  });
  it('45 s owner clip: 1080p30', () => {
    expect(okPlan(owner, 45)).toMatchObject({ height: 1080, fps: 30 });
  });
  it('150 s owner clip: 720p30', () => {
    expect(okPlan(owner, 150)).toMatchObject({ width: 1720, height: 720, fps: 30 });
  });
  it('600 s owner clip does not fit', () => {
    const r = planSmall(owner, 600, true);
    expect(r).toEqual({ ok: false, maxDurationS: 260 });
  });
  it('boundary: 260 fits, 261 does not', () => {
    expect(planSmall(owner, 260, true).ok).toBe(true);
    expect(planSmall(owner, 261, true).ok).toBe(false);
  });
  it('never upscales a 720p30 source', () => {
    expect(okPlan(info(1280, 720, 30), 20)).toMatchObject({ height: 720, fps: 30, width: 1280 });
  });
  it('caps video bitrate on very short clips', () => {
    expect(okPlan(owner, 3).videoKbps).toBe(20000);
  });
  it('sound off gives null audio and more video bitrate', () => {
    const on = okPlan(owner, 30, true);
    const off = okPlan(owner, 30, false);
    expect(off.audioKbps).toBeNull();
    expect(on.audioKbps).toBe(128);
    expect(off.videoKbps).toBeGreaterThan(on.videoKbps);
  });
  it('widths are always even', () => {
    for (const [w, h] of [[1919, 1081], [3441, 1441], [1001, 563]]) {
      for (const d of [10, 40, 120]) {
        expect(okPlan(info(w, h, 60), d).width % 2).toBe(0);
      }
    }
  });
});
