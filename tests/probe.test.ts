import { describe, it, expect, beforeAll } from 'vitest';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { parseProbe, probe, classifyFailure } from '../src/engine/probe';
import { EngineError } from '../src/engine/types';

const FIX = 'tests/fixtures';

function json(streams: object[], size = '1000'): string {
  return JSON.stringify({ streams, format: { format_name: 'mov,mp4,m4a', duration: '10.5', size } });
}

describe('parseProbe', () => {
  it('reads the owner clip shape (3440x1440, ~120 fps VFR)', () => {
    const info = parseProbe(
      json([
        { index: 0, codec_type: 'video', codec_name: 'h264', width: 3440, height: 1440,
          avg_frame_rate: '19472400/162269', r_frame_rate: '120/1', pix_fmt: 'yuv420p',
          color_transfer: 'bt709', bit_rate: '50000000' },
        { index: 1, codec_type: 'audio', codec_name: 'aac', channels: 2 },
      ]),
      'x.mp4',
    );
    expect(info.video.fps).toBeCloseTo(120.0, 1);
    expect(info.video.bitDepth).toBe(8);
    expect(info.video.isHdr).toBe(false);
    expect(info.video.width).toBe(3440);
    expect(info.video.bitrateBps).toBe(50000000);
    expect(info.audio.length).toBe(1);
    expect(info.durationS).toBeCloseTo(10.5);
    expect(info.sizeBytes).toBe(1000);
  });

  it('flags PQ and HLG as HDR and reads 10-bit', () => {
    const v = (t: string) => json([
      { index: 0, codec_type: 'video', codec_name: 'hevc', width: 10, height: 10,
        avg_frame_rate: '30/1', pix_fmt: 'yuv420p10le', color_transfer: t, color_primaries: 'bt2020', color_space: 'unknown' },
    ]);
    const pq = parseProbe(v('smpte2084'), 'x.mkv');
    expect(pq.video.isHdr).toBe(true);
    expect(pq.video.bitDepth).toBe(10);
    expect(pq.video.transfer).toBe('smpte2084');
    expect(pq.video.matrix).toBeNull();
    expect(parseProbe(v('arib-std-b67'), 'x.mkv').video.isHdr).toBe(true);
  });

  it('skips attached pictures and uses the real stream index', () => {
    const info = parseProbe(
      json([
        { index: 0, codec_type: 'video', codec_name: 'mjpeg', width: 5, height: 5, disposition: { attached_pic: 1 } },
        { index: 1, codec_type: 'audio', codec_name: 'aac', channels: 2 },
        { index: 2, codec_type: 'video', codec_name: 'h264', width: 10, height: 10, r_frame_rate: '25/1', pix_fmt: 'yuv420p' },
      ]),
      'x.mp4',
    );
    expect(info.video.index).toBe(2);
    expect(info.video.fps).toBe(25);
    expect(info.audio[0].index).toBe(1);
  });

  it('throws no-video for audio-only input', () => {
    const run = () => parseProbe(json([{ index: 0, codec_type: 'audio', codec_name: 'aac', channels: 2 }]), 'x.m4a');
    expect(run).toThrow(EngineError);
    expect(run).toThrowError(expect.objectContaining({ code: 'no-video' }));
  });
});

describe('parseProbe failures and fallbacks', () => {
  const video = { index: 0, codec_type: 'video', codec_name: 'h264', width: 10, height: 10, avg_frame_rate: '30/1' };
  it('invalid JSON is unreadable', () => {
    expect(() => parseProbe('not json {', 'x.mp4')).toThrowError(expect.objectContaining({ name: 'EngineError', code: 'unreadable' }));
  });
  it('missing format duration falls back to the video stream duration', () => {
    const doc = { streams: [{ ...video, duration: '12.345' }], format: { format_name: 'matroska,webm', size: '10' } };
    expect(parseProbe(JSON.stringify(doc), 'x.mkv').durationS).toBeCloseTo(12.345);
    const na = { streams: [{ ...video, duration: '7.5' }], format: { format_name: 'matroska,webm', duration: 'N/A' } };
    expect(parseProbe(JSON.stringify(na), 'x.mkv').durationS).toBeCloseTo(7.5);
  });
  it('no duration anywhere is unreadable, not a 0 s clip', () => {
    const doc = { streams: [video], format: { format_name: 'matroska,webm' } };
    expect(() => parseProbe(JSON.stringify(doc), 'x.mkv')).toThrowError(expect.objectContaining({ code: 'unreadable' }));
  });
});

describe('probe failures (fake runner)', () => {
  const fail = (stderr: string) => ({ run: async () => ({ code: 1, stdout: '', stderr }) });
  it('a file held open by another app is in-use', async () => {
    await expect(probe(fail('x.mp4: Permission denied'), 'x.mp4')).rejects.toMatchObject({ code: 'in-use' });
  });
  it('anything else stays unreadable', async () => {
    await expect(probe(fail('x.mp4: Invalid data found when processing input'), 'x.mp4'))
      .rejects.toMatchObject({ code: 'unreadable' });
  });
});

describe('classifyFailure', () => {
  it('maps known stderr text', () => {
    expect(classifyFailure('av_write_frame(): No space left on device')).toBe('disk-full');
    expect(classifyFailure('x: Permission denied')).toBe('in-use');
    expect(classifyFailure('The process cannot access the file because it is being used by another process')).toBe('in-use');
    expect(classifyFailure('something odd')).toBe('failed');
  });
});

describe.skipIf(!ffmpegAvailable())('probe (ffprobe integration)', () => {
  beforeAll(() => mkdirSync('tests/.tmp', { recursive: true }));

  it('finds two audio tracks', async () => {
    const info = await probe(nodeRunner, `${FIX}/h264_2audio.mp4`);
    expect(info.audio.length).toBe(2);
    expect(info.durationS).toBeCloseTo(6, 0);
  });

  it('reads HEVC 10-bit HDR with Opus', async () => {
    const info = await probe(nodeRunner, `${FIX}/hevc10_hdr_opus.mkv`);
    expect(info.video.codec).toBe('hevc');
    expect(info.video.isHdr).toBe(true);
    expect(info.audio[0].codec).toBe('opus');
  });

  it('handles apostrophes, spaces and Arabic in the path', async () => {
    const dir = "tests/.tmp/A Gentlemen's ملف";
    mkdirSync(dir, { recursive: true });
    copyFileSync(`${FIX}/h264_aac.mp4`, `${dir}/clip.mp4`);
    const info = await probe(nodeRunner, `${dir}/clip.mp4`);
    expect(info.video.codec).toBe('h264');
  });

  it('rejects a text file renamed to .mp4 as unreadable', async () => {
    writeFileSync('tests/.tmp/fake.mp4', 'not a video');
    await expect(probe(nodeRunner, 'tests/.tmp/fake.mp4')).rejects.toMatchObject({ code: 'unreadable' });
  });
});
