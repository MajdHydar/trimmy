import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { probe } from '../src/engine/probe';
import { toneMapFilter } from '../src/engine/hdr';
import {
  joinPath, makeProxy, makeThumbnails, needsProxy, previewFiles, previewMime, PROXY_SCALE, proxyArgs, proxyOnPlaybackError,
  THUMB_COUNT, thumbnailArgs, thumbnailTimes, tidyPreviewFiles,
} from '../src/engine/preview';
import type { MediaInfo, ProcessRunner, RunResult } from '../src/engine/types';

const FIX = 'tests/fixtures';
const TMP = 'tests/.tmp/preview';
const hasFfmpeg = ffmpegAvailable();
const nodeFs = {
  ensureDir: async (d: string) => { await mkdir(d, { recursive: true }); },
  deleteFile: async (p: string) => { await unlink(p).catch((e) => { if (e.code !== 'ENOENT') throw e; }); },
};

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
  it('HDR always gets a tone-mapped proxy, even when canPlayType says yes', () => {
    expect(needsProxy(info('h264', { bitDepth: 10, hdr: true }), () => true)).toBe(true);
    expect(needsProxy(info('hevc', { bitDepth: 10, hdr: true }), () => true)).toBe(true);
  });
  it('webm the webview can play is not proxied', () => {
    const webm = info('vp9', { container: 'matroska,webm' });
    webm.audio = [{ index: 1, codec: 'opus', channels: 2 }];
    const webmOnly = (m: string) => m.startsWith('video/webm');
    expect(needsProxy(webm, webmOnly)).toBe(false);
    expect(needsProxy(webm, () => false)).toBe(true);
  });
});

describe('previewMime for webm codecs in Matroska', () => {
  const webm = (codec: string, audio: string[] = ['opus'], bitDepth: 8 | 10 = 8) => {
    const i = info(codec, { container: 'matroska,webm', bitDepth });
    i.audio = audio.map((c, n) => ({ index: n + 1, codec: c, channels: 2 }));
    return i;
  };
  it('vp9 + opus', () => expect(previewMime(webm('vp9'))).toBe('video/webm; codecs="vp09.00.10.08,opus"'));
  it('10-bit vp9 uses profile 2', () => expect(previewMime(webm('vp9', [], 10))).toBe('video/webm; codecs="vp09.02.10.10"'));
  it('vp8 + vorbis', () => expect(previewMime(webm('vp8', ['vorbis']))).toBe('video/webm; codecs="vp8,vorbis"'));
  it('av1, two opus tracks listed once', () => {
    expect(previewMime(webm('av1', ['opus', 'opus']))).toBe('video/webm; codecs="av01.0.08M.08,opus"');
  });
  it('vp9 with AAC audio is not webm', () => expect(previewMime(webm('vp9', ['aac']))).toBe('video/x-matroska'));
});

describe('proxyOnPlaybackError (the webview said it can play the file, then could not)', () => {
  const webm = info('vp9', { container: 'matroska,webm' });
  it('makes the proxy when the original was shown and no proxy was tried', () => {
    expect(proxyOnPlaybackError(webm, webm.path, false)).toBe(true);
  });
  it('only once: never after a proxy was tried for this clip (made, or failed at open)', () => {
    expect(proxyOnPlaybackError(webm, webm.path, true)).toBe(false);
  });
  it('never for an error on the proxy itself', () => {
    expect(proxyOnPlaybackError(webm, 'C:\\Temp\\trimmy\\ab12\\preview.mp4', false)).toBe(false);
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
    expect(after(args, '-vf')).toBe("scale=-2:'min(540,trunc(ih/2)*2)',format=yuv420p");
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
    expect(vf).toBe(`${toneMapFilter(i)},${PROXY_SCALE},format=yuv420p`);
  });
  it('the scale caps the height at 540 and never upscales', () => {
    expect(PROXY_SCALE).toBe("scale=-2:'min(540,trunc(ih/2)*2)'");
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

const fakeFs = (deleteImpl?: (p: string) => Promise<void>) => {
  const log: string[] = [];
  return {
    log,
    ensureDir: async (d: string) => { log.push(`mkdir ${d}`); },
    deleteFile: async (p: string) => { log.push(`rm ${p}`); if (deleteImpl) await deleteImpl(p); },
  };
};

describe('makeThumbnails count', () => {
  it('makes THUMB_COUNT thumbnails by default', async () => {
    const r = fakeRunner(() => ok());
    const files = await makeThumbnails(r, info('h264'), 'dir', fakeFs());
    expect(THUMB_COUNT).toBe(12);
    expect(files).toHaveLength(THUMB_COUNT);
    expect(r.calls).toHaveLength(THUMB_COUNT);
  });
});

describe('makeThumbnails failure handling', () => {
  it('creates the folder before the first ffmpeg run', async () => {
    const fs = fakeFs();
    let mkdirBeforeRun = false;
    const r = fakeRunner(() => { mkdirBeforeRun = fs.log[0] === 'mkdir dir'; return ok(); });
    await makeThumbnails(r, info('h264'), 'dir', fs, 2, 1);
    expect(mkdirBeforeRun).toBe(true);
    expect(fs.log.filter((l) => l.startsWith('rm'))).toEqual([]);
  });
  it('stops spawning after the first failure', async () => {
    const r = fakeRunner(() => ok(1));
    await expect(makeThumbnails(r, info('h264'), 'dir', fakeFs(), 12, 1)).rejects.toMatchObject({ name: 'EngineError' });
    expect(r.calls).toHaveLength(1);
    const r4 = fakeRunner(() => ok(1));
    await expect(makeThumbnails(r4, info('h264'), 'dir', fakeFs(), 12, 4)).rejects.toMatchObject({ name: 'EngineError' });
    expect(r4.calls.length).toBeLessThanOrEqual(4);
  });
  it('a runner that cannot start counts as a failure too', async () => {
    const r = fakeRunner(() => Promise.reject(new Error('spawn failed')));
    await expect(makeThumbnails(r, info('h264'), 'dir', fakeFs(), 12, 1)).rejects.toBeTruthy();
    expect(r.calls).toHaveLength(1);
  });
  it('removes every thumbnail path after a failure, waiting for in-flight runs first', async () => {
    const fs = fakeFs();
    let n = 0;
    const r = fakeRunner(async () => {
      const mine = n++;
      await new Promise((res) => setTimeout(res, mine === 0 ? 1 : 20));
      fs.log.push(`done ${mine}`);
      return { code: mine === 0 ? 1 : 0, stdout: '', stderr: '' };
    });
    await expect(makeThumbnails(r, info('h264'), 'dir', fs, 4, 2)).rejects.toMatchObject({ name: 'EngineError' });
    const firstRm = fs.log.findIndex((l) => l.startsWith('rm'));
    expect(fs.log.lastIndexOf('done 1')).toBeLessThan(firstRm);
    expect(fs.log.filter((l) => l.startsWith('rm'))).toEqual(
      [0, 1, 2, 3].map((i) => `rm ${joinPath('dir', `thumb-0${i}.jpg`)}`));
  });
  it('a delete that throws during cleanup does not hide the thumbnail error', async () => {
    const fs = fakeFs(async () => { throw new Error('delete boom'); });
    await expect(makeThumbnails(fakeRunner(() => ok(1)), info('h264'), 'dir', fs, 2, 1))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed' });
  });
});

describe('makeThumbnails cancel (closing the clip)', () => {
  it('an already-aborted signal starts no ffmpeg run and rejects as cancelled', async () => {
    const r = fakeRunner(() => ok());
    const ac = new AbortController();
    ac.abort();
    await expect(makeThumbnails(r, info('h264'), 'dir', fakeFs(), 12, 4, ac.signal))
      .rejects.toMatchObject({ name: 'EngineError', code: 'cancelled' });
    expect(r.calls).toHaveLength(0);
  });
  it('passes the signal to each run, stops spawning once aborted and removes the thumbnails', async () => {
    const fs = fakeFs();
    const ac = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    const r = fakeRunner(async (_bin, _args, opts) => {
      seen.push(opts?.signal);
      ac.abort(); // the user closes the clip while the first run is going
      return { code: -1, stdout: '', stderr: '' };
    });
    await expect(makeThumbnails(r, info('h264'), 'dir', fs, 4, 1, ac.signal))
      .rejects.toMatchObject({ name: 'EngineError', code: 'cancelled' });
    expect(r.calls).toHaveLength(1);
    expect(seen).toEqual([ac.signal]);
    expect(fs.log.filter((l) => l.startsWith('rm'))).toHaveLength(4);
  });
  it('deletes nothing once a reopened clip owns the folder (its thumbnails have the same names)', async () => {
    const fs = { ...fakeFs(), inUse: () => true };
    const ac = new AbortController();
    const r = fakeRunner(async () => { ac.abort(); return { code: -1, stdout: '', stderr: '' }; });
    await expect(makeThumbnails(r, info('h264'), 'dir', fs, 4, 1, ac.signal))
      .rejects.toMatchObject({ name: 'EngineError', code: 'cancelled' });
    expect(fs.log.filter((l) => l.startsWith('rm'))).toEqual([]);
  });
  it('asks right before each delete and stops as soon as the folder is reopened', async () => {
    let reopened = false;
    const base = fakeFs(async () => { if (base.log.filter((l) => l.startsWith('rm')).length === 2) reopened = true; });
    const fs = { ...base, inUse: () => reopened };
    await expect(makeThumbnails(fakeRunner(() => ok(1)), info('h264'), 'dir', fs, 4, 1)).rejects.toBeTruthy();
    expect(base.log.filter((l) => l.startsWith('rm'))).toEqual(
      [0, 1].map((i) => `rm ${joinPath('dir', `thumb-0${i}.jpg`)}`));
  });
});

describe('previewFiles', () => {
  it('lists both proxy names and every thumbnail, all inside the cache folder', () => {
    const dir = String.raw`C:\Temp\Trimmy\ab12`;
    const files = previewFiles(dir);
    expect(files).toContain(proxyArgs(info('hevc'), joinPath(dir, 'preview'), 'h264_nvenc').outPath);
    expect(files).toContain(proxyArgs(info('hevc'), joinPath(dir, 'preview'), null).outPath);
    for (let i = 0; i < THUMB_COUNT; i++) expect(files).toContain(joinPath(dir, `thumb-${String(i).padStart(2, '0')}.jpg`));
    expect(files).toHaveLength(2 + THUMB_COUNT);
    expect(files.every((f) => f.startsWith(dir + '\\'))).toBe(true);
  });
});

describe('tidyPreviewFiles', () => {
  const dir = String.raw`C:\Temp\Trimmy\ab12`;
  it('deletes every preview file while the folder is not in use', async () => {
    const deleted: string[] = [];
    await tidyPreviewFiles(dir, async (p) => { deleted.push(p); }, () => false);
    expect(deleted).toEqual(previewFiles(dir));
  });
  it('keeps going past files that cannot be deleted', async () => {
    const tried: string[] = [];
    await tidyPreviewFiles(dir, async (p) => { tried.push(p); throw new Error('in use'); }, () => false);
    expect(tried).toEqual(previewFiles(dir));
  });
  it('deletes nothing when a reopened clip already owns the folder', async () => {
    const deleted: string[] = [];
    await tidyPreviewFiles(dir, async (p) => { deleted.push(p); }, () => true);
    expect(deleted).toEqual([]);
  });
  it('asks right before each delete and stops as soon as the folder is reopened', async () => {
    const deleted: string[] = [];
    let reopened = false;
    await tidyPreviewFiles(dir, async (p) => {
      deleted.push(p);
      if (deleted.length === 3) reopened = true; // the same file is reopened while the tidy runs
    }, () => reopened);
    expect(deleted).toEqual(previewFiles(dir).slice(0, 3));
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

  it('makes 12 thumbnails, creating the folder', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const dir = `${TMP}/A Gentlemen's ملف thumbs/new`;
    expect(existsSync(dir)).toBe(false);
    const files = await makeThumbnails(nodeRunner, i, dir, nodeFs);
    expect(files).toHaveLength(12);
    for (const f of files) expect(existsSync(f), f).toBe(true);
  });

  it('a failure part-way leaves no thumbnails behind', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const dir = `${TMP}/thumbs fail`;
    let n = 0;
    // The third run gets a missing input, so ffmpeg fails after two thumbnails were written.
    const flaky: ProcessRunner = { run: (bin, args, opts) => {
      const a = n++ === 2 ? args.map((x) => (x === i.path ? `${TMP}/missing.mp4` : x)) : args;
      return nodeRunner.run(bin, a, opts);
    } };
    await expect(makeThumbnails(flaky, i, dir, nodeFs, 6, 1)).rejects.toMatchObject({ name: 'EngineError' });
    expect(n).toBe(3);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('VP9 proxy of the HEVC fixture keeps the duration', async () => {
    const i = await probe(nodeRunner, `${FIX}/hevc10_hdr_opus.mkv`);
    const { args, outPath } = proxyArgs(i, `${TMP}/hevc proxy`, null);
    const r = await nodeRunner.run('ffmpeg', args);
    expect(r.code, r.stderr).toBe(0);
    const out = await probe(nodeRunner, outPath);
    expect(out.video.codec).toBe('vp9');
    expect(Math.abs(out.durationS - i.durationS)).toBeLessThanOrEqual(0.1);
    // 640x360 stays 640x360 (it was upscaled to 960x540).
    expect([out.video.width, out.video.height]).toEqual([640, 360]);
  });

  it('the proxy scale halves a tall source to 540 lines and keeps an odd-height one even', async () => {
    for (const [s, want] of [['1920x1080', [960, 540]], ['320x241', [320, 240]]] as const) {
      const src = `${TMP}/scale_${s}.mkv`;
      const g = await nodeRunner.run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${s}:r=10:d=0.3`,
        '-c:v', 'ffv1', '-y', src]);
      expect(g.code, g.stderr).toBe(0);
      const i = await probe(nodeRunner, src);
      const { args, outPath } = proxyArgs(i, `${TMP}/scale_${s}_proxy`, null);
      const r = await nodeRunner.run('ffmpeg', args);
      expect(r.code, r.stderr).toBe(0);
      const out = await probe(nodeRunner, outPath);
      expect([out.video.width, out.video.height], s).toEqual(want);
    }
  });

  it('a portrait phone clip (90-degree display matrix) gives an upright portrait proxy and portrait thumbnails', async () => {
    // ffmpeg turns the frames upright before -vf (autorotate) and drops the display matrix from what it writes.
    const src = `${TMP}/rot90.mp4`;
    const g = await nodeRunner.run('ffmpeg', ['-v', 'error', '-display_rotation', '90', '-i', `${FIX}/h264_aac.mp4`,
      '-c', 'copy', '-y', src]);
    expect(g.code, g.stderr).toBe(0);
    const i = await probe(nodeRunner, src);
    const { args, outPath } = proxyArgs(i, `${TMP}/rot90_proxy`, null);
    const r = await nodeRunner.run('ffmpeg', args);
    expect(r.code, r.stderr).toBe(0);
    // Displayed 360x640, so the 540-line cap gives 304x540.
    expect((await probe(nodeRunner, outPath)).video).toMatchObject({ width: 304, height: 540, rotation: 0 });
    const [thumb] = await makeThumbnails(nodeRunner, i, `${TMP}/rot90 thumbs`, nodeFs, 1, 1);
    const t = await nodeRunner.run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', thumb]);
    expect(t.stdout.trim()).toBe('40,72');
  });
});
