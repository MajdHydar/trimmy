import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { slowRunner } from './helpers/slowRunner';
import { probe } from '../src/engine/probe';
import { buildLosslessArgs, estimateLosslessBytes, estimateLosslessSeconds } from '../src/engine/lossless';
import { runLossless } from '../src/engine/save';
import { findStartKeyframe } from '../src/engine/keyframes';
import { EngineError, type MediaInfo } from '../src/engine/types';

const FIX = 'tests/fixtures';
const TMP = 'tests/.tmp/lossless';
const del = async (p: string) => { await unlink(p).catch(() => {}); };

function info(over: Partial<MediaInfo> = {}, audio: MediaInfo['audio'] = [{ index: 1, codec: 'aac', channels: 2 }]): MediaInfo {
  return {
    path: 'in.mp4', durationS: 90, sizeBytes: 1_100_000_000, container: 'mov,mp4,m4a', ...over,
    video: { index: 0, codec: 'h264', width: 1920, height: 1080, fps: 60, pixFmt: 'yuv420p', bitDepth: 8,
      isHdr: false, bitrateBps: null, transfer: null, primaries: null, matrix: null },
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

describe('buildLosslessArgs', () => {
  const base = { outPath: 'out.mp4', startKfS: 1, endS: 4 };
  it('copies AAC with the expected order', () => {
    const a = buildLosslessArgs({ ...base, info: info(), sound: true });
    seq(a, ['-ss', '1.001000', '-i', 'in.mp4', '-t', '3.000000', '-map', '0:0', '-map', '0:a?', '-c', 'copy',
      '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y', 'out.mp4']);
    expect(a[a.length - 1]).toBe('out.mp4');
    expect(a).not.toContain('-an');
  });
  it('drops audio when sound is off', () => {
    const a = buildLosslessArgs({ ...base, info: info(), sound: false });
    expect(a).toContain('-an');
    expect(a).not.toContain('0:a?');
  });
  it('re-encodes only non-AAC audio', () => {
    for (const codec of ['opus', 'pcm_s16le']) {
      const a = buildLosslessArgs({ ...base, info: info({}, [{ index: 1, codec, channels: 2 }]), sound: true });
      seq(a, ['-c:v', 'copy', '-c:a:0', 'aac', '-b:a:0', '192k']);
      expect(a).not.toContain('-c');
    }
  });
  it('mixed tracks: copies the AAC track and converts only the others', () => {
    const a = buildLosslessArgs({ ...base, sound: true,
      info: info({}, [{ index: 1, codec: 'aac', channels: 2 }, { index: 2, codec: 'opus', channels: 2 },
        { index: 3, codec: 'pcm_s16le', channels: 2 }]) });
    seq(a, ['-c:v', 'copy', '-c:a:0', 'copy', '-c:a:1', 'aac', '-b:a:1', '192k', '-c:a:2', 'aac', '-b:a:2', '192k']);
    expect(a).not.toContain('-c:a');
    expect(a).not.toContain('-b:a:0');
  });
  it('no audio tracks: no audio flags and no -an', () => {
    const a = buildLosslessArgs({ ...base, info: info({}, []), sound: true });
    expect(a).not.toContain('-an');
    expect(a).not.toContain('0:a?');
    expect(a).not.toContain('-c:a');
  });
  it('uses the absolute video stream index', () => {
    const i = info(); i.video.index = 2;
    expect(buildLosslessArgs({ ...base, info: i, sound: true })).toContain('0:2');
  });
  it('converts a mono track at 128k and stereo at 192k', () => {
    const a = buildLosslessArgs({ ...base, sound: true,
      info: info({}, [{ index: 1, codec: 'opus', channels: 1 }, { index: 2, codec: 'pcm_s16le', channels: 2 }]) });
    seq(a, ['-c:v', 'copy', '-c:a:0', 'aac', '-b:a:0', '128k', '-c:a:1', 'aac', '-b:a:1', '192k']);
  });
  it('tags HEVC as hvc1, with every audio choice; other codecs get no tag', () => {
    const hevc = (audio: MediaInfo['audio'], sound: boolean) => {
      const i = info({}, audio); i.video.codec = 'hevc';
      return buildLosslessArgs({ ...base, info: i, sound });
    };
    for (const a of [hevc([], true), hevc([{ index: 1, codec: 'aac', channels: 2 }], true),
      hevc([{ index: 1, codec: 'opus', channels: 1 }], true), hevc([{ index: 1, codec: 'opus', channels: 1 }], false)]) {
      seq(a, ['-map', '0:0', '-tag:v', 'hvc1', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', '-y', 'out.mp4']);
    }
    expect(buildLosslessArgs({ ...base, info: info(), sound: true })).not.toContain('-tag:v');
  });
});

describe('estimates', () => {
  it('scales size by selection', () => {
    const est = estimateLosslessBytes(info(), 0, 30);
    const want = 1_100_000_000 * 30 / 90;
    expect(Math.abs(est - want) / want).toBeLessThan(0.01);
  });
  it('adds the converted audio and takes off the source track when its bitrate is known', () => {
    const share = 1_100_000_000 * 30 / 90;
    // PCM stereo at 1411.2 kb/s becomes AAC 192 kb/s: the file shrinks by the difference.
    const pcm = info({}, [{ index: 1, codec: 'pcm_s16le', channels: 2, bitrateBps: 1_411_200 }]);
    expect(estimateLosslessBytes(pcm, 0, 30)).toBe(Math.round(share + ((192_000 - 1_411_200) * 30) / 8));
    // Opus in Matroska has no bitrate of its own: 64 kb/s per channel is assumed for it.
    const opus = info({}, [{ index: 1, codec: 'opus', channels: 1, bitrateBps: null }]);
    expect(estimateLosslessBytes(opus, 0, 30)).toBe(Math.round(share + ((128_000 - 64_000) * 30) / 8));
    const opus2 = info({}, [{ index: 1, codec: 'opus', channels: 2 }]);
    expect(estimateLosslessBytes(opus2, 0, 30)).toBe(Math.round(share + ((192_000 - 128_000) * 30) / 8));
    // AAC is copied, so it changes nothing.
    expect(estimateLosslessBytes(info(), 0, 30)).toBe(Math.round(share));
  });
  it('never goes below 0 and is 0 for an empty selection', () => {
    const pcm = info({ sizeBytes: 1000 }, [{ index: 1, codec: 'pcm_s16le', channels: 2, bitrateBps: 1_411_200 }]);
    expect(estimateLosslessBytes(pcm, 0, 30)).toBe(0);
    expect(estimateLosslessBytes(info(), 5, 5)).toBe(0);
  });
  it('seconds', () => {
    expect(estimateLosslessSeconds(400_000_000)).toBe(2);
    expect(estimateLosslessSeconds(0)).toBe(1);
  });
});

describe.skipIf(!ffmpegAvailable())('runLossless (integration)', () => {
  beforeAll(() => { rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true }); });

  async function md5(path: string, window?: { ss: number; t: number }): Promise<string[]> {
    const args = ['-v', 'error'];
    if (window) args.push('-ss', (window.ss + 0.001).toFixed(6));
    args.push('-i', path);
    if (window) args.push('-t', window.t.toFixed(6));
    args.push('-map', '0:v', '-c', 'copy', '-f', 'framemd5', '-');
    const r = await nodeRunner.run('ffmpeg', args);
    expect(r.code).toBe(0);
    return r.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop()!.trim());
  }

  it('video packets match the source over the same window', async () => {
    const src = `${FIX}/h264_aac.mp4`;
    const i = await probe(nodeRunner, src);
    const out = `${TMP}/a.mp4`;
    const r = await runLossless(nodeRunner, { info: i, startS: 1.2, endS: 4.0, sound: true, outPath: out, deleteFile: del });
    expect(r.startKfS).toBeLessThanOrEqual(1.2);
    const got = await md5(out);
    const want = await md5(src, { ss: r.startKfS, t: 4.0 - r.startKfS });
    expect(got.length).toBeGreaterThan(0);
    expect(got).toEqual(want);
  });

  it('full range keeps the duration', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const out = `${TMP}/full.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: i.durationS, sound: true, outPath: out, deleteFile: del });
    const o = await probe(nodeRunner, out);
    expect(Math.abs(o.durationS - i.durationS)).toBeLessThanOrEqual(0.05);
  });

  it('a portrait phone clip keeps its display matrix, so it still plays upright', async () => {
    for (const rotation of ['90', '-90']) {
      const src = `${TMP}/rot${rotation}.mp4`;
      const g = await nodeRunner.run('ffmpeg', ['-v', 'error', '-display_rotation', rotation, '-i', `${FIX}/h264_aac.mp4`,
        '-c', 'copy', '-y', src]);
      expect(g.code).toBe(0);
      const i = await probe(nodeRunner, src);
      const out = `${TMP}/rot${rotation}_full.mp4`;
      for (const sound of [true, false]) {
        await runLossless(nodeRunner, { info: i, startS: 1, endS: 4, sound, outPath: out, deleteFile: del });
        const o = await probe(nodeRunner, out);
        expect(o.video, `${rotation} sound ${sound}`).toMatchObject({ width: 360, height: 640, rotation: i.video.rotation });
      }
    }
  });

  it('keeps two audio tracks', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_2audio.mp4`);
    const out = `${TMP}/two.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true, outPath: out, deleteFile: del });
    expect((await probe(nodeRunner, out)).audio.length).toBe(2);
  });

  it('converts mkv HEVC + Opus to mp4 hevc + aac', async () => {
    const i = await probe(nodeRunner, `${FIX}/hevc10_hdr_opus.mkv`);
    const out = `${TMP}/hevc.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true, outPath: out, deleteFile: del });
    const o = await probe(nodeRunner, out);
    expect(o.video.codec).toBe('hevc');
    expect(o.audio[0].codec).toBe('aac');
  });

  it('HEVC full save is tagged hvc1 with every video packet identical to the source; mono Opus becomes 128k AAC', async () => {
    const src = `${FIX}/hevc10_hdr_opus.mkv`;
    const i = await probe(nodeRunner, src);
    const out = `${TMP}/hevc_full.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: i.durationS, sound: true, outPath: out, deleteFile: del });
    const tags = await nodeRunner.run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_tag_string,bit_rate,channels',
      '-of', 'compact=p=0', out]);
    expect(tags.code, tags.stderr).toBe(0);
    const [v, a] = tags.stdout.trim().split(/\r?\n/);
    expect(v).toContain('codec_type=video');
    expect(v).toContain('codec_tag_string=hvc1');
    expect(a).toContain('codec_tag_string=mp4a');
    expect(Number(/bit_rate=(\d+)/.exec(a)?.[1])).toBeLessThan(160_000); // 128k, not 192k
    // Column 6 of framemd5 is the packet data hash.
    const packetHashes = async (path: string) => {
      const p = await nodeRunner.run('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-c', 'copy', '-f', 'framemd5', '-']);
      expect(p.code, p.stderr).toBe(0);
      return p.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(',')[5].trim());
    };
    const got = await packetHashes(out);
    expect(got.length).toBe(90);
    expect(got).toEqual(await packetHashes(src));
  });

  it('the size estimate counts the audio conversion (Opus mkv and PCM mov)', async () => {
    for (const name of ['hevc10_hdr_opus.mkv', 'h264_pcm.mov']) {
      const i = await probe(nodeRunner, `${FIX}/${name}`);
      const out = `${TMP}/est_${name}.mp4`;
      await runLossless(nodeRunner, { info: i, startS: 0, endS: i.durationS, sound: true, outPath: out, deleteFile: del });
      const actual = statSync(out).size;
      const est = estimateLosslessBytes(i, 0, i.durationS);
      // Within 5%. Scaling the source size alone was 16% low on the Opus clip and about 2.5x high on the PCM one.
      expect(Math.abs(est - actual) / actual, `${name}: estimate ${est}, actual ${actual}`).toBeLessThan(0.05);
    }
  });

  it('mixed AAC + PCM: the AAC track is copied bit for bit, only the PCM track is converted', async () => {
    // Built only from stream copy and FFmpeg's native encoders, so it runs on the LGPL build CI and the app use
    // (that build has no libx264).
    const src = `${TMP}/aac_pcm.mkv`;
    const g = await nodeRunner.run('ffmpeg', ['-v', 'error',
      '-i', `${FIX}/h264_aac.mp4`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4',
      '-map', '0:v:0', '-map', '1:a', '-map', '2:a', '-t', '4',
      '-c:v', 'copy', '-c:a:0', 'aac', '-b:a:0', '96k', '-c:a:1', 'pcm_s16le', '-y', src]);
    expect(g.code, g.stderr).toBe(0);
    const i = await probe(nodeRunner, src);
    expect(i.audio.map((a) => a.codec)).toEqual(['aac', 'pcm_s16le']);
    const out = `${TMP}/aac_pcm.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: i.durationS, sound: true, outPath: out, deleteFile: del });
    const o = await probe(nodeRunner, out);
    expect(o.audio.map((a) => a.codec)).toEqual(['aac', 'aac']);
    // Full range: every packet of the AAC track hashes the same as the source, so it was copied, not re-encoded.
    // Column 6 of framemd5 is the packet data hash (side data, when present, adds columns after it).
    const packetHashes = async (path: string) => {
      const p = await nodeRunner.run('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', '-c', 'copy', '-f', 'framemd5', '-']);
      expect(p.code, p.stderr).toBe(0);
      return p.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(',')[5].trim());
    };
    const got = await packetHashes(out);
    expect(got.length).toBeGreaterThan(10);
    expect(got).toEqual(await packetHashes(src));
  });

  it('converts mov PCM to h264 + aac', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_pcm.mov`);
    const out = `${TMP}/pcm.mp4`;
    await runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true, outPath: out, deleteFile: del });
    const o = await probe(nodeRunner, out);
    expect(o.video.codec).toBe('h264');
    expect(o.audio[0].codec).toBe('aac');
  });

  it('reports progress and finishes at 1', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const seen: number[] = [];
    await runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true, outPath: `${TMP}/p.mp4`, deleteFile: del,
      onProgress: (f) => seen.push(f) });
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((f) => f >= 0 && f <= 1)).toBe(true);
  });

  it('cancel deletes partial output and the next save works', async () => {
    const long = `${TMP}/long.mp4`;
    const l = await nodeRunner.run('ffmpeg', ['-v', 'error', '-stream_loop', '20', '-i', `${FIX}/h264_aac.mp4`, '-c', 'copy', '-y', long]);
    expect(l.code).toBe(0);
    const i = await probe(nodeRunner, long);
    const out = `${TMP}/cancel.mp4`;
    const ac = new AbortController();
    const p = runLossless(slowRunner(nodeRunner), { info: i, startS: 0, endS: i.durationS, sound: true, outPath: out,
      deleteFile: del, signal: ac.signal, onProgress: (f) => { if (f < 1) ac.abort(); } });
    await expect(p).rejects.toThrow(EngineError);
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(existsSync(out)).toBe(false);
    await runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true, outPath: out, deleteFile: del });
    expect(statSync(out).size).toBeGreaterThan(0);
  });

  it('bad output path fails, classified, with nothing left behind', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    await expect(runLossless(nodeRunner, { info: i, startS: 0, endS: 3, sound: true,
      outPath: `${TMP}/no-such-dir/x.mp4`, deleteFile: del })).rejects.toMatchObject({ name: 'EngineError' });
  });

  it('findStartKeyframe returns a keyframe at or before start', async () => {
    const i = await probe(nodeRunner, `${FIX}/h264_aac.mp4`);
    const k = await findStartKeyframe(nodeRunner, i, 2.5);
    expect(k).toBeLessThanOrEqual(2.5);
    expect(k).toBeGreaterThanOrEqual(0);
  });
});

describe('runLossless cleanup never masks the real error (fake runner)', () => {
  it('a delete that throws during failure cleanup still surfaces the ffmpeg error', async () => {
    const runner = { run: async (bin: string) => bin === 'ffprobe'
      ? { code: 0, stdout: '0.000000\n', stderr: '' }
      : { code: 1, stdout: '', stderr: 'av_interleaved_write_frame(): No space left on device' } };
    const base = { info: info(), startS: 1, endS: 3, sound: true, outPath: 'o.mp4' };
    const sync = (): Promise<void> => { throw new Error('delete boom'); };
    await expect(runLossless(runner as never, { ...base, deleteFile: sync }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'disk-full' });
    await expect(runLossless(runner as never, { ...base, deleteFile: async () => { throw new Error('delete boom'); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'disk-full' });
  });
});

describe('runLossless progress (fake runner)', () => {
  it('never reports 0: until the first real progress the save counts as starting', async () => {
    const runner = { run: async (bin: string, _a: string[], o?: { onStdoutLine?: (l: string) => void }) => {
      if (bin === 'ffprobe') return { code: 0, stdout: '1.000000\n', stderr: '' };
      for (const l of ['out_time_us=N/A', 'out_time_us=0', 'out_time_us=1000000', 'progress=end']) o?.onStdoutLine?.(l);
      return { code: 0, stdout: '', stderr: '' };
    } };
    const seen: number[] = [];
    await runLossless(runner as never, { info: info(), startS: 1, endS: 3, sound: true, outPath: 'o.mp4',
      deleteFile: async () => {}, onProgress: (f) => seen.push(f) });
    expect(seen).toEqual([0.5, 1]);
  });
});

describe('runLossless when the runner rejects (fake runner)', () => {
  // ffprobe (the keyframe search) answers; ffmpeg rejects, as tauriRunner does on an 'error' event after killing it.
  const rejecting = (onFfmpeg?: () => void) => ({ run: async (bin: string) => {
    if (bin === 'ffprobe') return { code: 0, stdout: '0.000000\n', stderr: '' };
    onFfmpeg?.();
    throw new Error('stream did not contain valid UTF-8');
  } });
  const base = { info: info(), startS: 1, endS: 3, sound: true, outPath: 'o.mp4' };

  it('deletes the partial output and throws failed', async () => {
    const deleted: string[] = [];
    await expect(runLossless(rejecting() as never, { ...base, deleteFile: async (f: string) => { deleted.push(f); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed', message: expect.stringContaining('valid UTF-8') });
    expect(deleted).toEqual(['o.mp4']);
  });
  it('is cancelled when the save was cancelled meanwhile, and still deletes', async () => {
    const ac = new AbortController();
    const deleted: string[] = [];
    await expect(runLossless(rejecting(() => ac.abort()) as never,
      { ...base, signal: ac.signal, deleteFile: async (f: string) => { deleted.push(f); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'cancelled' });
    expect(deleted).toEqual(['o.mp4']);
  });
  it('a throwing delete never masks the runner failure', async () => {
    await expect(runLossless(rejecting() as never, { ...base, deleteFile: (): Promise<void> => { throw new Error('x'); } }))
      .rejects.toMatchObject({ name: 'EngineError', code: 'failed' });
  });
  it('never deletes an output that existed before the save (a file picked in the Save dialog to replace)', async () => {
    const deleted: string[] = [];
    const deleteFile = async (f: string) => { deleted.push(f); };
    await expect(runLossless(rejecting() as never, { ...base, outputExisted: true, deleteFile }))
      .rejects.toMatchObject({ code: 'failed' });
    const ac = new AbortController(); ac.abort();
    await expect(runLossless(rejecting() as never, { ...base, outputExisted: true, signal: ac.signal, deleteFile }))
      .rejects.toMatchObject({ code: 'cancelled' });
    expect(deleted).toEqual([]);
  });
});

describe('findStartKeyframe failures', () => {
  const info = { path: 'x.mp4', video: { index: 0 } } as unknown as MediaInfo;
  it('throws EngineError when ffprobe exits non-zero', async () => {
    const runner = { run: async () => ({ code: 1, stdout: '', stderr: 'boom\nNo space left on device' }) };
    await expect(findStartKeyframe(runner as never, info, 5)).rejects.toMatchObject({ name: 'EngineError', code: 'disk-full' });
  });
  it('does not re-read from 0 when the first read already started at 0', async () => {
    const calls: string[][] = [];
    const runner = { run: async (_b: string, args: string[]) => { calls.push(args); return { code: 0, stdout: '6.000000\n', stderr: '' }; } };
    expect(await findStartKeyframe(runner as never, info, 5)).toBe(6);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('0.000000%5.050000');
  });
  it('re-reads from 0 when the 10 s window had no keyframe at or before start', async () => {
    const calls: string[][] = [];
    const runner = { run: async (_b: string, args: string[]) => {
      calls.push(args);
      return { code: 0, stdout: calls.length === 1 ? '' : '0.000000\n', stderr: '' };
    } };
    expect(await findStartKeyframe(runner as never, info, 15)).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('5.000000%15.050000');
    expect(calls[1]).toContain('0.000000%15.050000');
  });
  it('throws EngineError when no keyframes are found', async () => {
    const runner = { run: async () => ({ code: 0, stdout: '', stderr: '' }) };
    await expect(findStartKeyframe(runner as never, info, 5)).rejects.toBeInstanceOf(EngineError);
  });
  it('passes the abort signal to ffprobe', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const runner = { run: async (_b: string, _a: string[], o?: { signal?: AbortSignal }) => {
      seen.push(o?.signal);
      return { code: 0, stdout: '6.000000\n', stderr: '' };
    } };
    const ac = new AbortController();
    expect(await findStartKeyframe(runner as never, info, 5, ac.signal)).toBe(6);
    expect(seen).toEqual([ac.signal]);
  });
  it('rejects as cancelled, without a second read, once aborted', async () => {
    const ac = new AbortController();
    let calls = 0;
    // Killed ffprobe: the runner resolves with code -1 and no keyframes.
    const runner = { run: async () => { calls++; ac.abort(); return { code: -1, stdout: '', stderr: '' }; } };
    await expect(findStartKeyframe(runner as never, info, 15, ac.signal))
      .rejects.toMatchObject({ name: 'EngineError', code: 'cancelled' });
    expect(calls).toBe(1);
  });
  it('starts no ffprobe when already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    let calls = 0;
    const runner = { run: async () => { calls++; return { code: 0, stdout: '0\n', stderr: '' }; } };
    await expect(findStartKeyframe(runner as never, info, 5, ac.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(calls).toBe(0);
  });
});
