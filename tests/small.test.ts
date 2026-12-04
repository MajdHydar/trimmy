import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { slowRunner } from './helpers/slowRunner';
import { probe } from '../src/engine/probe';
import { toneMapFilter } from '../src/engine/hdr';
import { buildSmallArgs } from '../src/engine/small';
import { runSmall } from '../src/engine/save';
import { detectEncoder, type H264Encoder } from '../src/engine/encoders';
import type { SmallPlan } from '../src/engine/sizing';
import { EngineError, type MediaInfo, type ProcessRunner } from '../src/engine/types';

const FIX = 'tests/fixtures';
const TMP = 'tests/.tmp/small';
const del = async (p: string) => { await unlink(p).catch(() => {}); };

function info(audio: MediaInfo['audio'] = [{ index: 1, codec: 'aac', channels: 2 }], hdr?: 'pq' | 'hlg' | 'untagged'): MediaInfo {
  return {
    path: 'in.mp4', durationS: 30, sizeBytes: 1e8, container: 'mov,mp4,m4a',
    video: { index: 0, codec: 'h264', width: 1920, height: 1080, fps: 60, pixFmt: 'yuv420p', bitDepth: 8,
      isHdr: !!hdr,
      bitrateBps: null,
      transfer: hdr === 'pq' || hdr === 'untagged' ? 'smpte2084' : hdr === 'hlg' ? 'arib-std-b67' : null,
      primaries: hdr === 'pq' ? 'bt2020' : null, matrix: hdr === 'pq' ? 'bt2020nc' : null },
    audio,
  };
}

function seq(args: string[], expected: string[]) {
  let at = -1;
  for (const e of expected) {
    const i = args.indexOf(e, at + 1);
    expect(i, `${e} after index ${at}`).toBeGreaterThan(at);
    at = i;
  }
}
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];

const plan: SmallPlan = { width: 1920, height: 1080, fps: 60, videoKbps: 4800, audioKbps: 128 };

describe('toneMapFilter', () => {
  const FULL = 'zscale=tin=smpte2084:pin=bt2020:min=bt2020nc:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';
  it('tagged PQ', () => expect(toneMapFilter(info(undefined, 'pq'))).toBe(FULL));
  it('null primaries and matrix still assume bt2020', () => {
    expect(toneMapFilter(info(undefined, 'untagged'))).toContain('pin=bt2020:min=bt2020nc');
  });
  it('HLG', () => expect(toneMapFilter(info(undefined, 'hlg'))).toContain('tin=arib-std-b67'));
  it('SDR is empty', () => expect(toneMapFilter(info())).toBe(''));
});

describe('buildSmallArgs', () => {
  const base = { outPath: 'out.mp4', startS: 2, endS: 12, plan, encoder: 'h264_nvenc' as H264Encoder, sound: true };
  it('has the expected order for one audio track', () => {
    const a = buildSmallArgs({ ...base, info: info() });
    seq(a, ['-ss', '2.000000', '-i', 'in.mp4', '-t', '10.000000', '-map', '0:0', '-vf',
      '-c:v', 'h264_nvenc', '-b:v', '4800k', '-maxrate', '7200k', '-bufsize', '9600k', '-g', '120',
      '-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y', 'out.mp4']);
    expect(a[a.length - 1]).toBe('out.mp4');
    expect(after(a, '-vf')).toBe('scale=1920:1080:flags=lanczos,fps=60,format=yuv420p');
    expect(a).not.toContain('-filter_complex');
    expect(a).not.toContain('-an');
  });
  it('prepends the tone-map for HDR', () => {
    const a = buildSmallArgs({ ...base, info: info(undefined, 'pq') });
    expect(after(a, '-vf')).toBe(`${toneMapFilter(info(undefined, 'pq'))},scale=1920:1080:flags=lanczos,fps=60,format=yuv420p`);
  });
  it('uses the absolute video index', () => {
    const i = info(); i.video.index = 2;
    expect(buildSmallArgs({ ...base, info: i })).toContain('0:2');
  });
  it('encoder flags', () => {
    const f = (encoder: H264Encoder) => buildSmallArgs({ ...base, encoder, info: info() }).join(' ');
    expect(f('h264_nvenc')).toContain('-preset p5 -tune hq -rc vbr -multipass fullres -profile:v high');
    expect(f('h264_amf')).toContain('-quality quality -rc vbr_peak -profile:v high');
    expect(f('h264_qsv')).toContain('-preset slower -profile:v high');
    expect(f('h264_mf')).toContain('-rate_control u_vbr -profile:v 100');
  });
  it('mixes two tracks with amix', () => {
    const a = buildSmallArgs({ ...base, info: info([{ index: 1, codec: 'aac', channels: 2 }, { index: 2, codec: 'aac', channels: 2 }]) });
    expect(after(a, '-filter_complex')).toContain('[0:a:0][0:a:1]amix=inputs=2:duration=longest:normalize=0[a]');
    expect(a).toContain('[a]');
    expect(a).not.toContain('0:a:0');
  });
  it('no audio or sound off gives -an', () => {
    expect(buildSmallArgs({ ...base, info: info([]) })).toContain('-an');
    const off = buildSmallArgs({ ...base, info: info(), sound: false });
    expect(off).toContain('-an');
    expect(off).not.toContain('-c:a');
  });
});

describe('runSmall fit loop (fake runner)', () => {
  function fake(sizes: number[]) {
    const runs: string[][] = [];
    const deleted: string[] = [];
    const runner: ProcessRunner = { run: async (_b, args) => { runs.push(args); return { code: 0, stdout: '', stderr: '' }; } };
    let n = 0;
    const p = {
      info: info(), startS: 0, endS: 30, sound: true, encoder: 'h264_nvenc' as H264Encoder, outPath: 'o.mp4',
      getSize: async () => sizes[Math.min(n++, sizes.length - 1)],
      deleteFile: async (f: string) => { deleted.push(`${f}@${runs.length}`); },
    };
    return { runner, runs, deleted, p };
  }
  it('retries once at a lower bitrate', async () => {
    const { runner, runs, deleted, p } = fake([21e6, 18.5e6]);
    const r = await runSmall(runner, p);
    expect(runs.length).toBe(2);
    expect(deleted).toEqual(['o.mp4@1']);
    const first = parseInt(after(runs[0], '-b:v'), 10);
    expect(after(runs[1], '-b:v')).toBe(`${Math.floor(first * 19e6 / 21e6 * 0.97)}k`);
    expect(r.bytes).toBe(18.5e6);
    expect(r.outPath).toBe('o.mp4');
  });
  it('gives up with oversize after two retries and deletes the file', async () => {
    const { runner, runs, deleted, p } = fake([21e6, 21e6, 21e6]);
    await expect(runSmall(runner, p)).rejects.toMatchObject({ name: 'EngineError', code: 'oversize' });
    expect(runs.length).toBe(3);
    expect(deleted.at(-1)).toBe('o.mp4@3');
  });
  it('throws failed when the plan is not ok', async () => {
    const { runner, p } = fake([1]);
    await expect(runSmall(runner, { ...p, endS: 100000 })).rejects.toMatchObject({ code: 'failed' });
  });
  it('classifies an ffmpeg failure and deletes', async () => {
    const { p, deleted } = fake([1]);
    const bad: ProcessRunner = { run: async () => ({ code: 1, stdout: '', stderr: 'No space left on device' }) };
    await expect(runSmall(bad, p)).rejects.toMatchObject({ code: 'disk-full' });
    expect(deleted.length).toBe(1);
  });
});

describe('runSmall cleanup never masks the real error (fake runner)', () => {
  const okRunner: ProcessRunner = { run: async () => ({ code: 0, stdout: '', stderr: '' }) };
  const base = { info: info(), startS: 0, endS: 30, sound: true, encoder: 'h264_nvenc' as H264Encoder, outPath: 'o.mp4' };

  it('a delete that throws during failure cleanup still surfaces the ffmpeg error', async () => {
    const bad: ProcessRunner = { run: async () => ({ code: 1, stdout: '', stderr: 'No space left on device' }) };
    const p = { ...base, getSize: async () => 1, deleteFile: (): Promise<void> => { throw new Error('delete boom'); } };
    await expect(runSmall(bad, p)).rejects.toMatchObject({ name: 'EngineError', code: 'disk-full' });
    const rejecting = { ...p, deleteFile: async () => { throw new Error('delete boom'); } };
    await expect(runSmall(bad, rejecting)).rejects.toMatchObject({ name: 'EngineError', code: 'disk-full' });
  });
  it('a failed delete between size-fit attempts does not abort the save', async () => {
    const sizes = [21e6, 18.5e6];
    let n = 0;
    const p = { ...base, getSize: async () => sizes[n++], deleteFile: async () => { throw new Error('delete boom'); } };
    await expect(runSmall(okRunner, p)).resolves.toMatchObject({ bytes: 18.5e6 });
  });
  it('a size read that fails becomes a classified failure and the output is deleted', async () => {
    const deleted: string[] = [];
    const p = { ...base, getSize: async (): Promise<number> => { throw new Error('stat boom'); },
      deleteFile: async (f: string) => { deleted.push(f); } };
    await expect(runSmall(okRunner, p)).rejects.toMatchObject({ name: 'EngineError', code: 'failed' });
    expect(deleted).toEqual(['o.mp4']);
  });
  it('a cancel before start with a throwing delete is still cancelled', async () => {
    const ac = new AbortController(); ac.abort();
    const p = { ...base, signal: ac.signal, getSize: async () => 1, deleteFile: (): Promise<void> => { throw new Error('x'); } };
    await expect(runSmall(okRunner, p)).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe.skipIf(!ffmpegAvailable())('runSmall (integration)', () => {
  let encoder: H264Encoder | null = null;
  beforeAll(async () => {
    rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true });
    encoder = await detectEncoder(nodeRunner);
  });
  const run = async (name: string, out: string, sound = true) => {
    const i = await probe(nodeRunner, `${FIX}/${name}`);
    const r = await runSmall(nodeRunner, { info: i, startS: 0, endS: Math.min(3, i.durationS), sound, encoder: encoder!,
      outPath: `${TMP}/${out}`, getSize: async (p) => statSync(p).size, deleteFile: del });
    return { r, o: await probe(nodeRunner, `${TMP}/${out}`) };
  };

  it('two-audio clip: under the limit, h264 High yuv420p, one stereo AAC track', async (ctx) => {
    if (!encoder) return ctx.skip();
    const { r, o } = await run('h264_2audio.mp4', 'two.mp4');
    expect(r.bytes).toBeLessThanOrEqual(19_000_000);
    expect(o.video.codec).toBe('h264');
    expect(o.video.pixFmt).toBe('yuv420p');
    const pr = await nodeRunner.run('ffprobe', ['-v', 'error', '-select_streams', `v:0`, '-show_entries', 'stream=profile', '-of', 'csv=p=0', `${TMP}/two.mp4`]);
    expect(pr.stdout.trim()).toBe('High');
    expect(o.audio.length).toBe(1);
    expect(o.audio[0]).toMatchObject({ codec: 'aac', channels: 2 });
  });

  for (const name of ['hevc10_hdr_opus.mkv', 'hdr_untagged_primaries.mkv']) {
    it(`${name} tone-maps to SDR yuv420p`, async (ctx) => {
      if (!encoder) return ctx.skip();
      const { o } = await run(name, name + '.mp4');
      expect(o.video.pixFmt).toBe('yuv420p');
      expect([null, 'bt709']).toContain(o.video.transfer);
      expect(o.video.isHdr).toBe(false);
    });
  }

  it('cancel deletes partial output', async (ctx) => {
    if (!encoder) return ctx.skip();
    const long = `${TMP}/long.mp4`;
    const l = await nodeRunner.run('ffmpeg', ['-v', 'error', '-stream_loop', '20', '-i', `${FIX}/h264_aac.mp4`, '-c', 'copy', '-y', long]);
    expect(l.code).toBe(0);
    const i = await probe(nodeRunner, long);
    const out = `${TMP}/cancel.mp4`;
    const ac = new AbortController();
    const p = runSmall(slowRunner(nodeRunner), { info: i, startS: 0, endS: i.durationS, sound: true, encoder, outPath: out,
      getSize: async (f) => statSync(f).size, deleteFile: del, signal: ac.signal, onProgress: (f) => { if (f < 1) ac.abort(); } });
    await expect(p).rejects.toThrow(EngineError);
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(existsSync(out)).toBe(false);
  });
});

