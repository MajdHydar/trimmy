import { EngineError, type MediaInfo, type ProcessRunner } from './types';
import { failureFromStderr } from './probe';

/** Latest keyframe at or before startS; falls back to the first keyframe (or 0 if there are none). */
export function snapStart(keyframes: number[], startS: number): number {
  let best: number | null = null;
  for (const k of keyframes) if (k <= startS && (best === null || k > best)) best = k;
  if (best !== null) return best;
  return keyframes.length ? Math.min(...keyframes) : 0;
}

export function keyframeArgs(path: string, streamIndex: number, fromS: number, toS: number): string[] {
  return ['-v', 'error', '-select_streams', String(streamIndex), '-skip_frame', 'nokey',
    '-show_entries', 'frame=pts_time', '-of', 'csv=p=0',
    '-read_intervals', `${fromS.toFixed(6)}%${toS.toFixed(6)}`, path];
}

export function parseKeyframes(stdout: string): number[] {
  return stdout.split(/\r?\n/).map((l) => parseFloat(l.split(',')[0])).filter((n) => !Number.isNaN(n));
}

/**
 * Raw time of the keyframe a lossless cut starting at startS must begin from. Aborting `signal` kills the running
 * ffprobe, starts no further read, and rejects with code 'cancelled'.
 */
export async function findStartKeyframe(
  runner: ProcessRunner, info: MediaInfo, startS: number, signal?: AbortSignal,
): Promise<number> {
  const read = async (from: number) => {
    const cancelled = () => new EngineError('cancelled', 'keyframe search cancelled');
    if (signal?.aborted) throw cancelled();
    const r = await runner.run('ffprobe', keyframeArgs(info.path, info.video.index, from, startS + 0.05), { signal });
    if (signal?.aborted) throw cancelled();
    if (r.code !== 0) throw failureFromStderr(r.stderr);
    return parseKeyframes(r.stdout);
  };
  const from = Math.max(0, startS - 10);
  let kfs = await read(from);
  // Nothing at or before start in the 10 s window: read again from 0 (pointless if the window already began at 0).
  if (from > 0 && !kfs.some((k) => k <= startS)) kfs = await read(0);
  if (!kfs.length) throw new EngineError('failed', `no keyframes found before ${startS.toFixed(3)}s`);
  return snapStart(kfs, startS);
}
