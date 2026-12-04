import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { slowRunner } from './helpers/slowRunner';
import { probe } from '../src/engine/probe';
import { toneMapFilter } from '../src/engine/hdr';
import { buildSmallArgs, canHwDecode } from '../src/engine/small';
import { runSmall } from '../src/engine/save';
import { detectEncoder, type H264Encoder } from '../src/engine/encoders';
import { FIRST_PASS, planSmall, type SmallPlan } from '../src/engine/sizing';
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
    expect(after(a, '-vf')).toBe('fps=60,scale=1920:1080:flags=lanczos,format=yuv420p');
    expect(a).not.toContain('-hwaccel');
    expect(a).not.toContain('-filter_complex');
    expect(a).not.toContain('-an');
  });
  it('prepends the tone-map for HDR', () => {
    const a = buildSmallArgs({ ...base, info: info(undefined, 'pq') });
    expect(after(a, '-vf')).toBe(`fps=60,${toneMapFilter(info(undefined, 'pq'))},scale=1920:1080:flags=lanczos,format=yuv420p`);
  });
  it('uses the absolute video index', () => {
    const i = info(); i.video.index = 2;
    expect(buildSmallArgs({ ...base, info: i })).toContain('0:2');
  });
  it('encoder flags', () => {
    const f = (encoder: H264Encoder) => buildSmallArgs({ ...base, encoder, info: info() }).join(' ');
    expect(f('h264_nvenc')).toContain('-preset p4 -tune hq -rc vbr -multipass fullres -profile:v high');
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
  it('hwDecode with NVENC decodes and scales on the GPU', () => {
    const a = buildSmallArgs({ ...base, info: info(), hwDecode: true });
    seq(a, ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-ss', '2.000000', '-i', 'in.mp4', '-vf', '-c:v', 'h264_nvenc']);
    expect(a.slice(0, 4)).toEqual(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda']);
    expect(after(a, '-vf')).toBe('fps=60,scale_cuda=1920:1080:interp_algo=lanczos:format=yuv420p');
  });
  it('hwDecode is ignored for HDR (software tone-map) and for encoders other than NVENC', () => {
    const hdr = buildSmallArgs({ ...base, info: info(undefined, 'pq'), hwDecode: true });
    expect(hdr).not.toContain('-hwaccel');
    expect(after(hdr, '-vf')).toContain('zscale=');
    for (const encoder of ['h264_amf', 'h264_qsv', 'h264_mf'] as H264Encoder[]) {
      const a = buildSmallArgs({ ...base, encoder, info: info(), hwDecode: true });
      expect(a).not.toContain('-hwaccel');
      expect(after(a, '-vf')).toBe('fps=60,scale=1920:1080:flags=lanczos,format=yuv420p');
    }
  });
  it('canHwDecode: NVENC with 8-bit 4:2:0 SDR only', () => {
    expect(canHwDecode(info(), 'h264_nvenc')).toBe(true);
    expect(canHwDecode(info(undefined, 'hlg'), 'h264_nvenc')).toBe(false);
    expect(canHwDecode(info(), 'h264_amf')).toBe(false);
    for (const pixFmt of ['yuvj420p', 'yuv420p10le', 'yuv422p', 'yuv444p']) {
      const i = info(); i.video.pixFmt = pixFmt;
      expect(canHwDecode(i, 'h264_nvenc'), pixFmt).toBe(false);
      expect(buildSmallArgs({ ...base, info: i, hwDecode: true })).not.toContain('-hwaccel');
    }
  });
  it('canHwDecode: never for a rotated source (autorotate cannot turn CUDA frames)', () => {
    for (const rotation of [90, 180, 270] as const) {
      const i = info(); i.video.rotation = rotation;
      expect(canHwDecode(i, 'h264_nvenc'), String(rotation)).toBe(false);
      expect(buildSmallArgs({ ...base, info: i, hwDecode: true })).not.toContain('-hwaccel');
    }
    const i = info(); i.video.rotation = 0;
    expect(canHwDecode(i, 'h264_nvenc')).toBe(true);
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
  it('the first pass asks for the encoder share of the budget; NVENC decodes on the GPU', async () => {
    for (const encoder of ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf'] as H264Encoder[]) {
      const { runner, runs, p } = fake([18e6]);
      await runSmall(runner, { ...p, encoder });
      const planned = planSmall(p.info, 30, true);
      if (!planned.ok) throw new Error('plan');
      expect(runs.length).toBe(1);
      expect(after(runs[0], '-b:v')).toBe(`${Math.floor(planned.plan.videoKbps * FIRST_PASS[encoder])}k`);
      expect(runs[0].includes('-hwaccel')).toBe(encoder === 'h264_nvenc');
    }
  });
  it('a GPU decode failure re-runs the same pass in software, and later attempts stay in software', async () => {
    const runs: string[][] = [];
    const deleted: string[] = [];
    const runner: ProcessRunner = { run: async (_b, args) => {
      runs.push(args);
      return args.includes('-hwaccel') ? { code: 1, stdout: '', stderr: 'Hardware is lacking required capabilities' } : { code: 0, stdout: '', stderr: '' };
    } };
    const sizes = [21e6, 18e6];
    let n = 0;
    const r = await runSmall(runner, { info: info(), startS: 0, endS: 30, sound: true, encoder: 'h264_nvenc', outPath: 'o.mp4',
      getSize: async () => sizes[n++], deleteFile: async (f: string) => { deleted.push(`${f}@${runs.length}`); } });
    expect(runs.map((a) => a.includes('-hwaccel'))).toEqual([true, false, false]);
    expect(after(runs[1], '-b:v')).toBe(after(runs[0], '-b:v'));
    expect(after(runs[1], '-vf')).toBe('fps=60,scale=1920:1080:flags=lanczos,format=yuv420p');
    expect(deleted).toEqual(['o.mp4@2']);
    expect(r.bytes).toBe(18e6);
  });
  it('a low-bitrate source is encoded at most at its own bitrate (args pinned)', async () => {
    const { runner, runs, p } = fake([150_000]);
    const i = info([]);
    Object.assign(i.video, { width: 640, height: 360, fps: 60, bitrateBps: 442_646 });
    await runSmall(runner, { ...p, info: i, startS: 0, endS: 3, sound: false });
    expect(runs).toHaveLength(1);
    // 442 kb/s source cap x the NVENC first-pass share 0.95 = 419k (the budget alone was 19000k).
    seq(runs[0], ['-b:v', '419k', '-maxrate', '628k', '-bufsize', '838k', '-g', '120']);
    expect(after(runs[0], '-vf')).toBe('fps=60,scale_cuda=640:360:interp_algo=lanczos:format=yuv420p');
    expect(runs[0]).toContain('-an');
  });
  it('reports progress only once ffmpeg has written output: never 0, so the UI can say it is starting', async () => {
    const lines = ['frame=0', 'out_time_us=N/A', 'progress=continue', 'out_time_us=0', 'progress=continue',
      'out_time_us=15000000', 'progress=continue', 'out_time_us=30000000', 'progress=end'];
    const runner: ProcessRunner = { run: async (_b, _a, o) => {
      for (const l of lines) o?.onStdoutLine?.(l);
      return { code: 0, stdout: '', stderr: '' };
    } };
    const seen: number[] = [];
    const { p } = fake([18e6]);
    await runSmall(runner, { ...p, onProgress: (f) => seen.push(f) });
    expect(seen).toEqual([0.4, 0.8, 0.8, 1]);
    expect(seen.every((f) => f > 0 && f <= 1)).toBe(true);
  });
  it('throws failed when the plan is not ok', async () => {
    const { runner, p } = fake([1]);
    await expect(runSmall(runner, { ...p, endS: 100000 })).rejects.toMatchObject({ code: 'failed' });
  });
  it('classifies an ffmpeg failure and deletes', async () => {
    const { p, deleted } = fake([1]);
    const bad: ProcessRunner = { run: async () => ({ code: 1, stdout: '', stderr: 'No space left on device' }) };
    const calls: string[][] = [];
    const counting: ProcessRunner = { run: async (b, a, o) => { calls.push(a); return bad.run(b, a, o); } };
    await expect(runSmall(counting, p)).rejects.toMatchObject({ code: 'disk-full' });
    expect(deleted.length).toBe(1);
    // A full disk fails the software pass just the same, so the GPU attempt is not repeated.
    expect(calls.map((a) => a.includes('-hwaccel'))).toEqual([true]);
  });
  it('an output in use is reported after the GPU attempt, without a software re-run', async () => {
    const { p, deleted } = fake([1]);
    const calls: string[][] = [];
    const inUse: ProcessRunner = { run: async (_b, a) => {
      calls.push(a);
      return { code: 1, stdout: '', stderr: 'o.mp4: The process cannot access the file because it is being used by another process.' };
    } };
    await expect(runSmall(inUse, p)).rejects.toMatchObject({ code: 'in-use' });
    expect(calls).toHaveLength(1);
    expect(deleted).toHaveLength(1);
  });
  it('the real CUDA failure for a codec NVDEC lacks still falls back to software', async () => {
    // stderr of ffmpeg 8.1 with -hwaccel cuda on an FFV1 source (scale_cuda gets software frames)
    const cudaStderr = [
      '[vf#0:0 @ 0000013efc7380c0] Error reinitializing filters!',
      '[vf#0:0 @ 0000013efc7380c0] Task finished with error code: -40 (Function not implemented)',
      '[vost#0:0/h264_nvenc @ 0000013efc736a80] [enc:h264_nvenc @ 0000013efac58940] Could not open encoder before EOF',
      'Conversion failed!',
    ].join('\n');
    const { p } = fake([18e6]);
    const calls: boolean[] = [];
    const runner: ProcessRunner = { run: async (_b, a) => {
      calls.push(a.includes('-hwaccel'));
      return a.includes('-hwaccel') ? { code: 1, stdout: '', stderr: cudaStderr } : { code: 0, stdout: '', stderr: '' };
    } };
    await expect(runSmall(runner, p)).resolves.toMatchObject({ bytes: 18e6 });
    expect(calls).toEqual([true, false]);
  });
});

describe('runSmall when the runner rejects (fake runner)', () => {
  const base = { info: info(), startS: 0, endS: 30, sound: true, encoder: 'h264_nvenc' as H264Encoder, outPath: 'o.mp4',
    getSize: async () => 1 };

  it('deletes the partial output and throws failed, without a software re-run', async () => {
    const deleted: string[] = [];
    let runs = 0;
    const runner: ProcessRunner = { run: async () => { runs++; throw new Error('stream did not contain valid UTF-8'); } };
    await expect(runSmall(runner, { ...base, deleteFile: async (f: string) => { deleted.push(f); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed', message: expect.stringContaining('valid UTF-8') });
    expect(runs).toBe(1);
    expect(deleted).toEqual(['o.mp4']);
  });
  it('a rejection on the software re-run also deletes the output', async () => {
    const deleted: string[] = [];
    const runner: ProcessRunner = { run: async (_b, a) => {
      if (a.includes('-hwaccel')) return { code: 1, stdout: '', stderr: 'Error reinitializing filters!' };
      throw new Error('pipe broke');
    } };
    await expect(runSmall(runner, { ...base, deleteFile: async (f: string) => { deleted.push(f); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed' });
    expect(deleted).toEqual(['o.mp4']);
  });
  it('a rejection after cancel is reported as cancelled, and still deletes', async () => {
    const ac = new AbortController();
    const deleted: string[] = [];
    const runner: ProcessRunner = { run: async () => { ac.abort(); throw new Error('killed'); } };
    await expect(runSmall(runner, { ...base, signal: ac.signal, deleteFile: async (f: string) => { deleted.push(f); } }))
      .rejects.toMatchObject({ code: 'cancelled' });
    expect(deleted).toEqual(['o.mp4']);
  });
  it('a throwing delete never masks the runner failure', async () => {
    const runner: ProcessRunner = { run: async () => { throw new Error('boom'); } };
    await expect(runSmall(runner, { ...base, deleteFile: (): Promise<void> => { throw new Error('delete boom'); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed' });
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
  it('never deletes an output that existed before the save (a file picked in the Save dialog to replace)', async () => {
    const deleted: string[] = [];
    const deleteFile = async (f: string) => { deleted.push(f); };
    const bad: ProcessRunner = { run: async () => ({ code: 1, stdout: '', stderr: 'Conversion failed!' }) };
    await expect(runSmall(bad, { ...base, outputExisted: true, getSize: async () => 1, deleteFile }))
      .rejects.toMatchObject({ code: 'failed' });
    const ac = new AbortController(); ac.abort();
    await expect(runSmall(okRunner, { ...base, outputExisted: true, signal: ac.signal, getSize: async () => 1, deleteFile }))
      .rejects.toMatchObject({ code: 'cancelled' });
    await expect(runSmall(okRunner, { ...base, outputExisted: true, getSize: async () => 21e6, deleteFile }))
      .rejects.toMatchObject({ code: 'oversize' });
    expect(deleted).toEqual([]);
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

  it('a small save of a small low-bitrate clip is no bigger than the source (it was 10x)', async (ctx) => {
    if (!encoder) return ctx.skip();
    const src = `${FIX}/h264_noaudio.mp4`;
    const i = await probe(nodeRunner, src);
    const r = await runSmall(nodeRunner, { info: i, startS: 0, endS: i.durationS, sound: true, encoder: encoder!,
      outPath: `${TMP}/noaudio_small.mp4`, getSize: async (p) => statSync(p).size, deleteFile: del });
    expect(r.plan.videoKbps).toBeLessThanOrEqual(Math.floor(i.video.bitrateBps! / 1000));
    // Same length, so the file can only exceed the source by the encoder's rate-control slack on a 6 s clip (NVENC
    // wrote 368,132 bytes against the source's 337,137, 1.09x; Media Foundation on the CI runner wrote 478,851, 1.42x;
    // before the cap it wrote 3,499,284, 10.4x). 2x leaves room for encoder slack and still catches the old bug.
    expect(r.bytes).toBeLessThanOrEqual(statSync(src).size * 2);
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

  it('NVENC: the GPU decode path runs without falling back, and a source the GPU cannot decode falls back to software', async (ctx) => {
    if (encoder !== 'h264_nvenc') return ctx.skip();
    const calls: { hw: boolean; code: number }[] = [];
    const rec: ProcessRunner = { run: async (b, a, o) => {
      const r = await nodeRunner.run(b, a, o);
      if (b === 'ffmpeg') calls.push({ hw: a.includes('-hwaccel'), code: r.code });
      return r;
    } };
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    await runSmall(rec, { info: i, startS: 0, endS: Math.min(3, i.durationS), sound: true, encoder, outPath: `${TMP}/gpu.mp4`,
      getSize: async (f) => statSync(f).size, deleteFile: del });
    expect(calls).toEqual([{ hw: true, code: 0 }]);

    // FFV1 has no NVDEC decoder but is 8-bit 4:2:0, so the GPU path is tried: the CUDA run fails at once, the
    // software run makes the file.
    const ffv1 = `${TMP}/ffv1.mkv`;
    const g = await nodeRunner.run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=1',
      '-c:v', 'ffv1', '-pix_fmt', 'yuv420p', '-y', ffv1]);
    expect(g.code).toBe(0);
    calls.length = 0;
    const pi = await probe(nodeRunner, ffv1);
    expect(canHwDecode(pi, encoder)).toBe(true);
    const r = await runSmall(rec, { info: pi, startS: 0, endS: pi.durationS, sound: true, encoder, outPath: `${TMP}/ffv1.mp4`,
      getSize: async (f) => statSync(f).size, deleteFile: del });
    expect(calls.map((c) => c.hw)).toEqual([true, false]);
    expect(calls[1].code).toBe(0);
    expect((await probe(nodeRunner, r.outPath)).video.pixFmt).toBe('yuv420p');
  });

  it('a portrait phone clip (90-degree display matrix) comes out portrait, not squashed, without trying GPU decode', async (ctx) => {
    if (!encoder) return ctx.skip();
    for (const rotation of ['90', '-90']) {
      const src = `${TMP}/rot${rotation}.mp4`;
      const g = await nodeRunner.run('ffmpeg', ['-v', 'error', '-display_rotation', rotation, '-i', `${FIX}/h264_aac.mp4`,
        '-c', 'copy', '-y', src]);
      expect(g.code).toBe(0);
      const i = await probe(nodeRunner, src);
      expect(i.video).toMatchObject({ width: 360, height: 640 });
      const calls: boolean[] = [];
      const rec: ProcessRunner = { run: async (b, a, o) => {
        if (b === 'ffmpeg') calls.push(a.includes('-hwaccel'));
        return nodeRunner.run(b, a, o);
      } };
      const out = `${TMP}/rot${rotation}_small.mp4`;
      const r = await runSmall(rec, { info: i, startS: 0, endS: 3, sound: true, encoder, outPath: out,
        getSize: async (f) => statSync(f).size, deleteFile: del });
      expect(r.plan).toMatchObject({ width: 360, height: 640 });
      expect(calls).toEqual([false]);
      // Shown at 360x640: the frames themselves are portrait (ffmpeg turned them before scaling), square pixels.
      const o = await probe(nodeRunner, out);
      expect(o.video).toMatchObject({ width: 360, height: 640, rotation: 0 });
      const sar = await nodeRunner.run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height,sample_aspect_ratio', '-of', 'csv=p=0', out]);
      expect(sar.stdout.trim()).toMatch(/^360,640(,1:1|,N\/A)?$/);
    }
  });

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

