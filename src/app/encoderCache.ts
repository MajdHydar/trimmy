import { detectEncoder, ENCODER_ORDER, warmUpGpuScaler, type H264Encoder } from '../engine/encoders';
import { EngineError, type ProcessRunner } from '../engine/types';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The cache key for the bundled ffmpeg build (its -version line), or null when it gives none. */
async function versionKey(runner: ProcessRunner): Promise<string | null> {
  const r = await runner.run('ffmpeg', ['-version']);
  const version = r.stdout.split(/\r?\n/)[0]?.trim() ?? '';
  return version ? `enc:${version}` : null;
}

/**
 * Detects the hardware H.264 encoder, caching it per ffmpeg build.
 * Only a found encoder is cached: detectEncoder also returns null when the
 * sidecar cannot spawn (antivirus scan on first launch, say), and caching that
 * would turn "Save smaller file" off for good. A null result re-detects next launch.
 *
 * With NVENC it also starts warmUpGpuScaler in the background on every launch (not awaited, so the answer is not
 * delayed): a driver update throws the compiled GPU code away even when the cached encoder stays valid.
 */
export async function cachedEncoder(runner: ProcessRunner, store: KeyValueStore): Promise<H264Encoder | null> {
  const found = await lookUpEncoder(runner, store);
  if (found === 'h264_nvenc') void warmUpGpuScaler(runner);
  return found;
}

async function lookUpEncoder(runner: ProcessRunner, store: KeyValueStore): Promise<H264Encoder | null> {
  const key = await versionKey(runner);
  if (key) {
    const cached = store.getItem(key);
    if (cached && (ENCODER_ORDER as string[]).includes(cached)) return cached as H264Encoder;
  }
  const found = await detectEncoder(runner);
  if (key && found) store.setItem(key, found);
  return found;
}

/**
 * `failed` just failed a small save: the cached answer may be stale (the PC moved from an NVIDIA card to an AMD one,
 * a driver was removed, the integrated GPU was turned off), and nothing else would ever drop it until an update
 * changes the ffmpeg version. Drops it, detects again at once and caches what is found. Resolves to that encoder
 * when it differs from `failed` (worth retrying the save with), else null.
 */
export async function redetectEncoder(
  runner: ProcessRunner, store: KeyValueStore, failed: H264Encoder,
): Promise<H264Encoder | null> {
  const key = await versionKey(runner);
  if (key) store.removeItem(key);
  const found = await detectEncoder(runner);
  if (key && found) store.setItem(key, found);
  return found !== null && found !== failed ? found : null;
}

/**
 * Runs a small save with `encoder`. If it fails with a plain 'failed' (not a cancel, a full disk, a file in use or an
 * oversize result, which another encoder would not fix), asks `redetect` for a different working encoder and, if
 * there is one, reports it through onEncoderChanged and runs the save once more with it. Otherwise the first error
 * stands. A save cancelled while detection runs is cancelled, not retried.
 */
export async function saveWithRedetect<T>(p: {
  encoder: H264Encoder;
  save: (encoder: H264Encoder) => Promise<T>;
  redetect: (failed: H264Encoder) => Promise<H264Encoder | null>;
  onEncoderChanged?: (encoder: H264Encoder) => void;
  signal?: AbortSignal;
}): Promise<T> {
  try {
    return await p.save(p.encoder);
  } catch (e) {
    if (!(e instanceof EngineError) || e.code !== 'failed' || p.signal?.aborted) throw e;
    const next = await p.redetect(p.encoder).catch(() => null);
    if (p.signal?.aborted) throw new EngineError('cancelled');
    if (!next) throw e;
    p.onEncoderChanged?.(next);
    return p.save(next);
  }
}
