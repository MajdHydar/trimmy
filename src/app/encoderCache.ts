import { detectEncoder, ENCODER_ORDER, type H264Encoder } from '../engine/encoders';
import type { ProcessRunner } from '../engine/types';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Detects the hardware H.264 encoder, caching it per ffmpeg build.
 * Only a found encoder is cached: detectEncoder also returns null when the
 * sidecar cannot spawn (antivirus scan on first launch, say), and caching that
 * would turn "Save smaller file" off for good. A null result re-detects next launch.
 */
export async function cachedEncoder(runner: ProcessRunner, store: KeyValueStore): Promise<H264Encoder | null> {
  const r = await runner.run('ffmpeg', ['-version']);
  const version = r.stdout.split(/\r?\n/)[0]?.trim() ?? '';
  const key = version ? `enc:${version}` : null;
  if (key) {
    const cached = store.getItem(key);
    if (cached && (ENCODER_ORDER as string[]).includes(cached)) return cached as H264Encoder;
  }
  const found = await detectEncoder(runner);
  if (key && found) store.setItem(key, found);
  return found;
}
