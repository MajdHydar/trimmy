import { describe, it, expect } from 'vitest';
import {
  planSmall, videoKbpsFor, estimateSmallSeconds, SMALL, sourceVideoKbps, videoKbpsCap,
} from '../src/engine/sizing';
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
  it('30 s on amf', () => expect(estimateSmallSeconds(30, 'h264_amf')).toBe(20));
  it('never claims unmeasured QSV is faster than measured NVENC', () => {
    for (const d of [10, 30, 120, 600]) {
      expect(estimateSmallSeconds(d, 'h264_qsv')).toBeGreaterThanOrEqual(estimateSmallSeconds(d, 'h264_nvenc'));
    }
  });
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
  it('a portrait phone clip (displayed 1080x1920) keeps its portrait shape: 608x1080', () => {
    // parseProbe gives the displayed size, so a 1920x1080 stream with a 90-degree display matrix arrives as 1080x1920.
    const portrait = { ...info(1080, 1920, 30), video: { ...info(1080, 1920, 30).video, rotation: 90 as const } };
    expect(okPlan(portrait, 30)).toMatchObject({ width: 608, height: 1080, fps: 30 });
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

describe('planSmall never asks for more than the source has', () => {
  // The fixture h264_noaudio.mp4: 640x360 60 fps, 442,646 b/s video, 6 s, 337,137 bytes.
  const noaudio = (): MediaInfo => ({
    ...info(640, 360, 60), durationS: 6, sizeBytes: 337_137,
    video: { ...info(640, 360, 60).video, bitrateBps: 442_646 },
  });
  it('caps at the source video bitrate (it asked for 20000k and wrote a file 10x the source)', () => {
    expect(okPlan(noaudio(), 3, false)).toMatchObject({ width: 640, height: 360, fps: 60, videoKbps: 442 });
    expect(okPlan(noaudio(), 6, true).videoKbps).toBe(442);
  });
  it('without a stream bitrate (Matroska) the whole-file average is the cap', () => {
    const i = noaudio(); i.video.bitrateBps = null;
    expect(sourceVideoKbps(i)).toBeCloseTo((337_137 * 8) / 6 / 1000, 6);
    expect(okPlan(i, 3, false).videoKbps).toBe(Math.floor((337_137 * 8) / 6 / 1000));
  });
  it('with no bitrate and no size known, the bits-per-pixel ceiling still applies', () => {
    const i = info(640, 360, 60); // sizeBytes 0, bitrateBps null
    expect(sourceVideoKbps(i)).toBeNull();
    expect(okPlan(i, 3, false).videoKbps).toBe(Math.floor((SMALL.bppCeiling * 640 * 360 * 60) / 1000)); // 2764
  });
  it('the ceiling is taken at the output size, after the 1080p and 60 fps caps', () => {
    const i = info(3840, 2160, 120);
    const p = okPlan(i, 30, true);
    expect(p).toMatchObject({ width: 1920, height: 1080, fps: 60 });
    expect(videoKbpsCap(i, { w: 1920, h: 1080, fps: 30 })).toBe(Math.floor((0.2 * 1920 * 1080 * 30) / 1000)); // 12441
    expect(videoKbpsCap(i, { w: 1920, h: 1080, fps: 60 })).toBe(SMALL.maxVideoKbps);
  });
  it('never above maxVideoKbps, however high the source', () => {
    const i = info(3440, 1440, 119.99); i.video.bitrateBps = 110_000_000;
    expect(okPlan(i, 3, true).videoKbps).toBe(SMALL.maxVideoKbps);
  });
  it('the owner clip at 30 s is unchanged: the budget is lower than every cap', () => {
    const i = info(3440, 1440, 119.99); i.video.bitrateBps = 110_000_000;
    expect(okPlan(i, 30, true)).toMatchObject({ width: 2580, height: 1080, fps: 60, videoKbps: 4839 });
  });
  it('a low-bitrate 1080p60 source keeps 1080p60: the cap does not push it down the ladder', () => {
    const i = info(1920, 1080, 60); i.video.bitrateBps = 3_000_000;
    // 3000 kb/s is 0.024 bits per pixel at 1080p60, under the 0.025 step-down line, but the budget is not.
    expect(okPlan(i, 10, true)).toMatchObject({ height: 1080, fps: 60, videoKbps: 3000 });
  });
  it('the cap only lowers, never raises, a bitrate the budget set', () => {
    for (const d of [3, 10, 30, 60, 120, 250]) {
      const i = noaudio();
      const r = planSmall(i, d, true);
      if (!r.ok) continue;
      expect(r.plan.videoKbps).toBeLessThanOrEqual(videoKbpsFor(d, true));
      expect(r.plan.videoKbps).toBeLessThanOrEqual(442);
    }
  });
});

describe('planSmall edge cases', () => {
  it('sound off: too long returns ok:false with the largest fitting length', () => {
    const r = planSmall(owner, 100_000, false);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.maxDurationS).toBeGreaterThan(260); // more video budget than with sound
    expect(planSmall(owner, r.maxDurationS, false).ok).toBe(true);
    expect(planSmall(owner, r.maxDurationS + 1, false).ok).toBe(false);
  });
  it('returns maxDurationS 0 when even 1 s cannot meet the floor (sound off would otherwise scan forever)', () => {
    const huge = info(900_000, 1080, 60); // 720p step is 600000 px wide
    expect(planSmall(huge, 30, false)).toEqual({ ok: false, maxDurationS: 0 });
    expect(planSmall(huge, 30, true)).toEqual({ ok: false, maxDurationS: 0 });
  });
  it('fps, height or width of 0 or NaN is unusable input, not a plan', () => {
    for (const [w, h, f] of [[1920, 1080, 0], [1920, 0, 60], [0, 1080, 60], [1920, 1080, NaN], [1920, NaN, 60], [NaN, 1080, 60]]) {
      expect(planSmall(info(w, h, f), 30, true), `${w}x${h}@${f}`).toEqual({ ok: false, maxDurationS: 0 });
    }
  });
  it('merges identical ladder steps for a small source', () => {
    const small = info(640, 360, 30); // every step becomes 360p30
    expect(okPlan(small, 30)).toMatchObject({ width: 640, height: 360, fps: 30 });
    const r = planSmall(small, 100_000, true);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.maxDurationS).toBeGreaterThan(0);
    expect(okPlan(small, r.maxDurationS)).toMatchObject({ width: 640, height: 360, fps: 30 });
    expect(planSmall(small, r.maxDurationS + 1, true).ok).toBe(false);
  });
  it('a 1080p30 source skips the merged 1080p30 step straight to 720p30', () => {
    const src = info(1920, 1080, 30);
    expect(okPlan(src, 30)).toMatchObject({ height: 1080, fps: 30 });
    expect(okPlan(src, 120)).toMatchObject({ width: 1280, height: 720, fps: 30 });
  });
});
