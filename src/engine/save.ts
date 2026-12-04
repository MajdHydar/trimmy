import { failureFromStderr } from './probe';
import { findStartKeyframe } from './keyframes';
import { buildLosslessArgs } from './lossless';
import { parseProgress } from './progress';
import { buildSmallArgs, canHwDecode } from './small';
import { FIRST_PASS, planSmall, SMALL, type SmallPlan } from './sizing';
import type { H264Encoder } from './encoders';
import { EngineError, type MediaInfo, type ProcessRunner } from './types';

type DeleteFile = (path: string) => Promise<void>;

/** Best-effort delete: a cleanup that throws (sync or async) must never replace the error that caused it. */
async function discard(deleteFile: DeleteFile, path: string): Promise<void> {
  try {
    await deleteFile(path);
  } catch {
    // ignored: the caller's own error, or the next attempt's -y overwrite, is what matters
  }
}

/** Deletes the partial output, then throws `e`. */
const failer = (deleteFile: DeleteFile, outPath: string) => async (e: EngineError): Promise<never> => {
  await discard(deleteFile, outPath);
  throw e;
};

export async function runLossless(
  runner: ProcessRunner,
  p: {
    info: MediaInfo; startS: number; endS: number; sound: boolean; outPath: string;
    deleteFile: DeleteFile;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; startKfS: number }> {
  const fail = failer(p.deleteFile, p.outPath);
  if (p.signal?.aborted) return fail(new EngineError('cancelled'));

  const startKfS = await findStartKeyframe(runner, p.info, p.startS);
  const args = buildLosslessArgs({ info: p.info, outPath: p.outPath, startKfS, endS: p.endS, sound: p.sound });
  const totalS = p.endS - startKfS;

  const r = await runner.run('ffmpeg', args, {
    signal: p.signal,
    onStdoutLine: (line) => {
      const f = parseProgress(line, totalS);
      if (f !== null) p.onProgress?.(f);
    },
  });
  if (p.signal?.aborted) return fail(new EngineError('cancelled'));
  if (r.code !== 0) return fail(failureFromStderr(r.stderr));
  return { outPath: p.outPath, startKfS };
}

export async function runSmall(
  runner: ProcessRunner,
  p: {
    info: MediaInfo; startS: number; endS: number; sound: boolean; encoder: H264Encoder; outPath: string;
    getSize: (path: string) => Promise<number>;
    deleteFile: DeleteFile;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; bytes: number; plan: SmallPlan }> {
  const fail = failer(p.deleteFile, p.outPath);
  if (p.signal?.aborted) return fail(new EngineError('cancelled'));

  const durationS = p.endS - p.startS;
  const sound = p.sound && p.info.audio.length > 0;
  const planned = planSmall(p.info, durationS, sound);
  if (!planned.ok) return fail(new EngineError('failed', 'selection too long for a small save'));

  const MAX_RETRIES = 2;
  let plan: SmallPlan = { ...planned.plan, videoKbps: Math.floor(planned.plan.videoKbps * FIRST_PASS[p.encoder]) };
  // GPU decode is tried first where it applies; once it fails it stays off for the rest of this save.
  let hwDecode = canHwDecode(p.info, p.encoder);
  for (let attempt = 0; ; attempt++) {
    const encode = (hw: boolean) => runner.run('ffmpeg', buildSmallArgs({
      info: p.info, outPath: p.outPath, startS: p.startS, endS: p.endS, plan, encoder: p.encoder, sound, hwDecode: hw,
    }), {
      signal: p.signal,
      onStdoutLine: (line) => {
        const f = parseProgress(line, durationS);
        if (f === null) return;
        p.onProgress?.(attempt === 0 ? f * 0.8 : 0.8 + f * 0.2);
      },
    });
    let r = await encode(hwDecode);
    if (hwDecode && r.code !== 0 && !p.signal?.aborted) {
      // The GPU could not decode this source (codec, profile or driver): the same pass in software. Its -y
      // overwrites whatever the failed run left.
      hwDecode = false;
      r = await encode(false);
    }
    if (p.signal?.aborted) return fail(new EngineError('cancelled'));
    if (r.code !== 0) return fail(failureFromStderr(r.stderr));
    let bytes: number;
    try {
      bytes = await p.getSize(p.outPath);
    } catch (e) {
      return fail(new EngineError('failed', `could not read the output size: ${e instanceof Error ? e.message : String(e)}`));
    }
    if (bytes <= SMALL.targetBytes) {
      p.onProgress?.(1);
      return { outPath: p.outPath, bytes, plan };
    }
    if (attempt === MAX_RETRIES) return fail(new EngineError('oversize'));
    plan = { ...plan, videoKbps: Math.floor(plan.videoKbps * (SMALL.targetBytes / bytes) * 0.97) };
    // The next attempt writes with -y, so a delete that fails here is harmless.
    await discard(p.deleteFile, p.outPath);
  }
}
