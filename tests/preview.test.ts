import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { probe } from '../src/engine/probe';
import { toneMapFilter } from '../src/engine/hdr';
import {
  joinPath, makeProxy, makeThumbnails, needsProxy, previewMime, proxyArgs, THUMB_COUNT, thumbnailArgs, thumbnailTimes,
} from '../src/engine/preview';
import type { MediaInfo, ProcessRunner, RunResult } from '../src/engine/types';

const FIX = 'tests/fixtures';
const TMP = 'tests/.tmp/preview';
const hasFfmpeg = ffmpegAvailable();

function info(codec: string, o: { container?: string; bitDepth?: 8 | 10; hdr?: boolean } = {}): MediaInfo {
  const hdr = !!o.hdr;
  return {
    path: 'in.mp4', durationS: 30, sizeBytes: 1e8, container: o.container ?? 'mov,mp4,m4a,3gp,3g2,mj2',
    video: { index: 0, codec, width: 1920, height: 1080, fps: 60,
      pixFmt: o.bitDepth === 10 ? 'yuv420p10le' : 'yuv420p', bitDepth: o.bitDepth ?? 8, isHdr: hdr,
      bitrateBps: null, transfer: hdr ? 'smpte2084' : null, primaries: hdr ? 'bt2020' : null, matrix: hdr ? 'bt2020nc' : null },
    audio: [{ index: 1, codec: 'aac', channels: 2 }],
  };
}
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];

describe('previewMime', () => {
  it('h264', () => expect(previewMime(info('h264'))).toBe('video/mp4; codecs="avc1.640028"'));
  it('hevc', () => expect(previewMime(info('hevc'))).toBe('video/mp4; codecs="hvc1.2.4.L153.B0"'));
  it('av1', () => expect(previewMime(info('av1'))).toBe('video/mp4; codecs="av01.0.08M.08"'));
  it('any mkv container', () => {
    expect(previewMime(info('h264', { container: 'matroska,webm' }))).toBe('video/x-matroska');
  });
});

describe('needsProxy', () => {
  it('hevc the webview cannot play', () => expect(needsProxy(info('hevc'), () => false)).toBe(true));
  it('h264 the webview can play', () => {
    expect(needsProxy(info('h264'), (m) => m.includes('avc1'))).toBe(false);
  });
});

describe('thumbnailTimes', () => {
  it('centres of equal slices', () => expect(thumbnailTimes(12, 4)).toEqual([1.5, 4.5, 7.5, 10.5]));
});

describe('thumbnailArgs', () => {
  it('seeks before the input and grabs one scaled frame', () => {
    expect(thumbnailArgs('a b.mp4', 1.5, 'o.jpg')).toEqual(
      ['-ss', '1.500000', '-i', 'a b.mp4', '-frames:v', '1', '-vf', 'scale=-2:72', '-q:v', '4', '-y', 'o.jpg']);
  });
});

describe('proxyArgs', () => {
  it('10-bit is converted to yuv420p', () => {
    const { args, outPath } = proxyArgs(info('hevc', { bitDepth: 10 }), 'out/p', 'h264_nvenc');
    expect(after(args, '-vf')).toBe('scale=-2:540,format=yuv420p');
    expect(outPath).toBe('out/p.mp4');
    expect(after(args, '-c:v')).toBe('h264_nvenc');
    expect(after(args, '-g')).toBe('15');
    expect(after(args, '-b:v')).toBe('2500k');
    expect(after(args, '-c:a')).toBe('aac');
    expect(after(args, '-b:a')).toBe('96k');
    expect(args[args.length - 1]).toBe(outPath);
  });
  it('HDR is tone mapped first', () => {
    const i = info('hevc', { bitDepth: 10, hdr: true });
    const vf = after(proxyArgs(i, 'p', 'h264_amf').args, '-vf');
    expect(vf).toBe(`${toneMapFilter(i)},scale=-2:540,format=yuv420p`);
  });
  it('targets the probed video stream by index', () => {
    const i = info('hevc'); i.video.index = 2;
    expect(after(proxyArgs(i, 'p', null).args, '-map')).toBe('0:2');
  });
  it('no encoder falls back to VP9 webm', () => {
    const { args, outPath } = proxyArgs(info('hevc'), 'p', null);
    expect(outPath.endsWith('.webm')).toBe(true);
    expect(after(args, '-c:v')).toBe('libvpx-vp9');
    expect(after(args, '-deadline')).toBe('realtime');
    expect(after(args, '-cpu-used')).toBe('8');
    expect(after(args, '-row-mt')).toBe('1');
    expect(after(args, '-b:v')).toBe('2500k');
    expect(after(args, '-g')).toBe('15');
    expect(after(args, '-c:a')).toBe('libopus');
    expect(after(args, '-b:a')).toBe('96k');
  });
  it('no audio streams means -an', () => {
    const i = info('hevc'); i.audio = [];
    expect(proxyArgs(i, 'p', null).args).toContain('-an');
  });
});

describe('joinPath', () => {
  it('uses the separator the folder already has', () => {
    expect(joinPath(String.raw`C:\Temp\Trimmy\ab12`, 'preview')).toBe(String.raw`C:\Temp\Trimmy\ab12\preview`);
    expect(joinPath('C:\\Temp\\Trimmy\\ab12\\', 'preview')).toBe(String.raw`C:\Temp\Trimmy\ab12\preview`);
    expect(joinPath('tests/.tmp/x/', 'thumb-00.jpg')).toBe('tests/.tmp/x/thumb-00.jpg');
  });
});

const fakeRunner = (run: ProcessRunner['run']): ProcessRunner & { calls: string[][] } => {
  const calls: string[][] = [];
  return { calls, run: (bin, args, opts) => { calls.push(args); return run(bin, args, opts); } };
};
const ok = (code = 0): Promise<RunResult> => Promise.resolve({ code, stdout: '', stderr: '' });

describe('makeThumbnails count', () => {
  it('makes THUMB_COUNT thumbnails by default', async () => {
    const r = fakeRunner(() => ok());
    const files = await makeThumbnails(r, info('h264'), 'dir');
    expect(THUMB_COUNT).toBe(12);
    expect(files).toHaveLength(THUMB_COUNT);
    expect(r.calls).toHaveLength(THUMB_COUNT);
  });
});

describe('makeProxy', () => {
  const dir = String.raw`C:\Temp\Trimmy\ab12`;

  it('resolves to the proxy path, next to the cache folder, when ffmpeg succeeds', async () => {
    const r = fakeRunner(() => ok());
    expect(await makeProxy(r, info('hevc'), dir, 'h264_nvenc')).toBe(String.raw`C:\Temp\Trimmy\ab12\preview.mp4`);
    expect(r.calls[0].at(-1)).toBe(String.raw`C:\Temp\Trimmy\ab12\preview.mp4`);
  });

  it('resolves to null when ffmpeg exits non-zero', async () => {
    expect(await makeProxy(fakeRunner(() => ok(1)), info('hevc'), dir, null)).toBeNull();
  });

  it('resolves to null when ffmpeg cannot even start', async () => {
    const r = fakeRunner(() => Promise.reject(new Error('spawn failed')));
    expect(await makeProxy(r, info('hevc'), dir, null)).toBeNull();
  });
});

describe.skipIf(!hasFfmpeg)('preview integration', () => {
  beforeAll(() => {
    rmSync(TMP, { recursive: true, force: true });
    mkdirSync(TMP, { recursive: true });
  });

  it('makes 12 thumbnails', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const dir = `${TMP}/A Gentlemen's ملف thumbs`;
    mkdirSync(dir, { recursive: true });
    const files = await makeThumbnails(nodeRunner, i, dir);
    expect(files).toHaveLength(12);
    for (const f of files) expect(existsSync(f), f).toBe(true);
  });

  it('VP9 proxy of the HEVC fixture keeps the duration', async () => {
    const i = await probe(nodeRunner, `${FIX}/hevc10_hdr_opus.mkv`);
    const { args, outPath } = proxyArgs(i, `${TMP}/hevc proxy`, null);
    const r = await nodeRunner.run('ffmpeg', args);
    expect(r.code, r.stderr).toBe(0);
    const out = await probe(nodeRunner, outPath);
    expect(out.video.codec).toBe('vp9');
    expect(Math.abs(out.durationS - i.durationS)).toBeLessThanOrEqual(0.1);
  });
});
