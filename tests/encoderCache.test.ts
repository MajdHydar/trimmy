import { describe, it, expect } from 'vitest';
import { cachedEncoder, type KeyValueStore } from '../src/app/encoderCache';
import { cudaWarmupArgs } from '../src/engine/encoders';
import type { ProcessRunner, RunResult } from '../src/engine/types';

function memStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
  };
}

const VERSION = 'ffmpeg version 8.1.1-full_build Copyright (c) 2000-2026';

/** Answers -version, then passes each encoder test to `encode`. Counts encoder tests. */
function runner(encode: (enc: string) => RunResult | Error): ProcessRunner & { tests: number } {
  const r = {
    tests: 0,
    async run(_bin: 'ffmpeg' | 'ffprobe', args: string[]): Promise<RunResult> {
      if (args[0] === '-version') return { code: 0, stdout: `${VERSION}\r\nbuilt with gcc\r\n`, stderr: '' };
      r.tests++;
      const out = encode(args[args.indexOf('-c:v') + 1]);
      if (out instanceof Error) throw out;
      return out;
    },
  };
  return r;
}

const ok: RunResult = { code: 0, stdout: '', stderr: '' };
const fail: RunResult = { code: 1, stdout: '', stderr: 'no device' };

describe('cachedEncoder', () => {
  it('caches a found encoder under the ffmpeg version line and reuses it', async () => {
    const store = memStore();
    const r1 = runner((enc) => (enc === 'h264_amf' ? ok : fail));
    expect(await cachedEncoder(r1, store)).toBe('h264_amf');
    expect(store.data[`enc:${VERSION}`]).toBe('h264_amf');

    const r2 = runner(() => { throw new Error('should not re-detect'); });
    expect(await cachedEncoder(r2, store)).toBe('h264_amf');
    expect(r2.tests).toBe(0);
  });

  it('does not cache a null result, so a transient spawn failure is retried next launch', async () => {
    const store = memStore();
    const broken = runner(() => new Error('spawn blocked by antivirus'));
    expect(await cachedEncoder(broken, store)).toBeNull();
    expect(Object.keys(store.data)).toEqual([]);

    const healthy = runner((enc) => (enc === 'h264_nvenc' ? ok : fail));
    expect(await cachedEncoder(healthy, store)).toBe('h264_nvenc');
    expect(store.data[`enc:${VERSION}`]).toBe('h264_nvenc');
  });

  it('ignores a stale "null" entry written by an earlier build and re-detects', async () => {
    const store = memStore({ [`enc:${VERSION}`]: 'null' });
    const r = runner((enc) => (enc === 'h264_qsv' ? ok : fail));
    expect(await cachedEncoder(r, store)).toBe('h264_qsv');
    expect(store.data[`enc:${VERSION}`]).toBe('h264_qsv');
  });

  it('ignores an unknown cached value and re-detects', async () => {
    const store = memStore({ [`enc:${VERSION}`]: 'libx264' });
    const r = runner((enc) => (enc === 'h264_mf' ? ok : fail));
    expect(await cachedEncoder(r, store)).toBe('h264_mf');
  });

  it('with NVENC, cached or detected, starts the CUDA scaler warm-up without waiting for it', async () => {
    const warm = cudaWarmupArgs().join(' ');
    const inits: Record<string, string>[] = [{}, { [`enc:${VERSION}`]: 'h264_nvenc' }];
    for (const init of inits) {
      const calls: string[] = [];
      let release = () => {};
      const r: ProcessRunner = {
        async run(_bin, args) {
          calls.push(args.join(' '));
          if (args[0] === '-version') return { code: 0, stdout: `${VERSION}\r\n`, stderr: '' };
          // The warm-up never finishes until released: cachedEncoder must answer anyway.
          if (args.join(' ') === warm) return new Promise((res) => { release = () => res(ok); });
          return ok;
        },
      };
      expect(await cachedEncoder(r, memStore(init))).toBe('h264_nvenc');
      expect(calls.filter((c) => c === warm)).toHaveLength(1);
      release();
    }
  });

  it('a warm-up that fails or throws changes nothing; other encoders get no warm-up', async () => {
    const warm = cudaWarmupArgs().join(' ');
    const throwing: ProcessRunner = {
      async run(_bin, args) {
        if (args[0] === '-version') return { code: 0, stdout: `${VERSION}\r\n`, stderr: '' };
        if (args.join(' ') === warm) throw new Error('no CUDA');
        return ok;
      },
    };
    expect(await cachedEncoder(throwing, memStore())).toBe('h264_nvenc');
    await new Promise((res) => setTimeout(res, 0)); // an unhandled rejection would fail the run

    const seen: string[] = [];
    const amf = runner((enc) => { seen.push(enc); return enc === 'h264_amf' ? ok : fail; });
    expect(await cachedEncoder(amf, memStore())).toBe('h264_amf');
    expect(seen).toEqual(['h264_nvenc', 'h264_amf']);
  });

  it('does not cache when ffmpeg -version gives no version line', async () => {
    const store = memStore();
    const r: ProcessRunner = {
      async run(_bin, args) {
        if (args[0] === '-version') return { code: 1, stdout: '', stderr: '' };
        return ok;
      },
    };
    expect(await cachedEncoder(r, store)).toBe('h264_nvenc');
    expect(Object.keys(store.data)).toEqual([]);
  });
});
