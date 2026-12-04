import { describe, it, expect } from 'vitest';
import {
  cachedEncoder, redetectEncoder, saveWithRedetect, type KeyValueStore,
} from '../src/app/encoderCache';
import { cudaWarmupArgs, type H264Encoder } from '../src/engine/encoders';
import { EngineError, type ProcessRunner, type RunResult } from '../src/engine/types';

function memStore(init: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: (k) => { delete data[k]; },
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

describe('redetectEncoder (the cached encoder failed a small save)', () => {
  const key = `enc:${VERSION}`;

  it('drops the cached encoder, detects again at once and caches and returns a different working one', async () => {
    // The PC moved from an NVIDIA card to an AMD one: NVENC is cached but no longer works.
    const store = memStore({ [key]: 'h264_nvenc' });
    const r = runner((enc) => (enc === 'h264_amf' ? ok : fail));
    expect(await redetectEncoder(r, store, 'h264_nvenc')).toBe('h264_amf');
    expect(store.data[key]).toBe('h264_amf');
    expect(r.tests).toBe(2);
  });

  it('returns null when detection finds the same encoder again (it works, so the save failed for another reason)', async () => {
    const store = memStore({ [key]: 'h264_amf' });
    const r = runner((enc) => (enc === 'h264_amf' ? ok : fail));
    expect(await redetectEncoder(r, store, 'h264_amf')).toBeNull();
    expect(store.data[key]).toBe('h264_amf');
  });

  it('returns null and leaves nothing cached when no encoder works now, so the next launch detects again', async () => {
    const store = memStore({ [key]: 'h264_nvenc' });
    expect(await redetectEncoder(runner(() => fail), store, 'h264_nvenc')).toBeNull();
    expect(store.data).toEqual({});
  });
});

describe('saveWithRedetect', () => {
  const failed = new EngineError('failed', 'Conversion failed!');

  function harness(results: Record<string, 'ok' | EngineError>, found: H264Encoder | null | Error) {
    const saves: H264Encoder[] = [];
    const redetects: H264Encoder[] = [];
    const changed: H264Encoder[] = [];
    const p = {
      encoder: 'h264_nvenc' as H264Encoder,
      save: async (enc: H264Encoder) => {
        saves.push(enc);
        const r = results[enc];
        if (r instanceof EngineError) throw r;
        return `saved with ${enc}`;
      },
      redetect: async (enc: H264Encoder) => {
        redetects.push(enc);
        if (found instanceof Error) throw found;
        return found;
      },
      onEncoderChanged: (enc: H264Encoder) => { changed.push(enc); },
    };
    return { p, saves, redetects, changed };
  }

  it('a save that works never re-detects', async () => {
    const h = harness({ h264_nvenc: 'ok' }, 'h264_amf');
    expect(await saveWithRedetect(h.p)).toBe('saved with h264_nvenc');
    expect(h.redetects).toEqual([]);
  });

  it('a plain failure re-detects and retries the save once with a different working encoder', async () => {
    const h = harness({ h264_nvenc: failed, h264_amf: 'ok' }, 'h264_amf');
    expect(await saveWithRedetect(h.p)).toBe('saved with h264_amf');
    expect(h.saves).toEqual(['h264_nvenc', 'h264_amf']);
    expect(h.redetects).toEqual(['h264_nvenc']);
    expect(h.changed).toEqual(['h264_amf']);
  });

  it('retries only once: a failure with the new encoder is reported', async () => {
    const second = new EngineError('failed', 'second');
    const h = harness({ h264_nvenc: failed, h264_amf: second }, 'h264_amf');
    await expect(saveWithRedetect(h.p)).rejects.toBe(second);
    expect(h.saves).toEqual(['h264_nvenc', 'h264_amf']);
  });

  it('shows the original error when detection finds nothing new or itself fails', async () => {
    for (const found of [null, new Error('spawn failed')]) {
      const h = harness({ h264_nvenc: failed }, found);
      await expect(saveWithRedetect(h.p)).rejects.toBe(failed);
      expect(h.saves).toEqual(['h264_nvenc']);
      expect(h.changed).toEqual([]);
    }
  });

  it('never re-detects after a cancel, a full disk, a file in use or an oversize result', async () => {
    for (const code of ['cancelled', 'disk-full', 'in-use', 'oversize'] as const) {
      const e = new EngineError(code);
      const h = harness({ h264_nvenc: e }, 'h264_amf');
      await expect(saveWithRedetect(h.p)).rejects.toBe(e);
      expect(h.redetects, code).toEqual([]);
    }
    const h = harness({}, 'h264_amf');
    const odd = new Error('not an engine error');
    await expect(saveWithRedetect({ ...h.p, save: async () => { throw odd; } })).rejects.toBe(odd);
    expect(h.redetects).toEqual([]);
  });

  it('a save cancelled while detection runs is reported as cancelled, without a retry', async () => {
    const ac = new AbortController();
    const h = harness({ h264_nvenc: failed, h264_amf: 'ok' }, 'h264_amf');
    const redetect = async (enc: H264Encoder) => { ac.abort(); return h.p.redetect(enc); };
    await expect(saveWithRedetect({ ...h.p, redetect, signal: ac.signal })).rejects.toMatchObject({ code: 'cancelled' });
    expect(h.saves).toEqual(['h264_nvenc']);
  });
});
