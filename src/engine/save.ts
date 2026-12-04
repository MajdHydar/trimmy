import { classifyFailure, failureFromStderr } from './probe';
import { findStartKeyframe } from './keyframes';
import { buildLosslessArgs } from './lossless';
import { parseProgress } from './progress';
import { buildSmallArgs, canHwDecode } from './small';
import { FIRST_PASS, planSmall, SMALL, type SmallPlan } from './sizing';
import type { H264Encoder } from './encoders';
import { EngineError, type MediaInfo, type ProcessRunner, type RunOptions, type RunResult } from './types';

type DeleteFile = (path: string) => Promise<void>;

/** Best-effort delete: a cleanup that throws (sync or async) must never replace the error that caused it. */
async function discard(deleteFile: DeleteFile, path: string): Promise<void> {
  try {
    await deleteFile(path);
  } catch {
    // ignored: the caller's own error, or the next attempt's -y overwrite, is what matters
  }
}

/**
 * Deletes the partial output, then throws `e`. Only a file this save created is deleted: when `outputExisted` (the
 * user picked an existing file to replace in the Save dialog) the file is left alone, as the save may have failed or
 * been cancelled before ffmpeg ever opened it.
 */
const failer = (deleteFile: DeleteFile, outPath: string, outputExisted = false) => async (e: EngineError): Promise<never> => {
  if (!outputExisted) await discard(deleteFile, outPath);
  throw e;
};

/**
 * Runs ffmpeg. A runner that rejects instead of resolving (the process could not start, or its output could not be
 * read and it was killed) becomes EngineError('cancelled') if the save was cancelled meanwhile, else 'failed', so
 * the caller's fail() can delete whatever the run had written.
 */
async function runFfmpeg(runner: ProcessRunner, args: string[], opts: RunOptions): Promise<RunResult> {
  try {
    return await runner.run('ffmpeg', args, opts);
  } catch (e) {
    if (opts.signal?.aborted) throw new EngineError('cancelled');
    throw new EngineError('failed', `ffmpeg did not run to the end: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Whether a failed GPU-decode run is worth repeating in software: not when the disk is full or the output in use. */
function gpuDecodeMayHaveFailed(stderr: string): boolean {
  return classifyFailure(stderr) === 'failed';
}

/*
 * Progress contract for runLossless and runSmall: onProgress only ever gets a fraction in (0, 1], and only once
 * ffmpeg has written output. Until the first call the save is still starting (process start, GPU set-up, the seek to
 * the start point), so the UI shows that instead of a meter frozen at 0%.
 */
const started = (f: number | null): f is number => f !== null && f > 0;

export async function runLossless(
  runner: ProcessRunner,
  p: {
    info: MediaInfo; startS: number; endS: number; sound: boolean; outPath: string;
    deleteFile: DeleteFile;
    /** outPath was a file before this save started (see failer): it is never deleted. */
    outputExisted?: boolean;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; startKfS: number }> {
  const fail = failer(p.deleteFile, p.outPath, p.outputExisted);
  if (p.signal?.aborted) return fail(new EngineError('cancelled'));

  const startKfS = await findStartKeyframe(runner, p.info, p.startS);
  const args = buildLosslessArgs({ info: p.info, outPath: p.outPath, startKfS, endS: p.endS, sound: p.sound });
  const totalS = p.endS - startKfS;

  let r: RunResult;
  try {
    r = await runFfmpeg(runner, args, {
      signal: p.signal,
      onStdoutLine: (line) => {
        const f = parseProgress(line, totalS);
        if (started(f)) p.onProgress?.(f);
      },
    });
  } catch (e) {
    return fail(e as EngineError);
  }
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
    /** outPath was a file before this save started (see failer): it is never deleted. */
    outputExisted?: boolean;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; bytes: number; plan: SmallPlan }> {
  const fail = failer(p.deleteFile, p.outPath, p.outputExisted);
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
    const encode = (hw: boolean) => runFfmpeg(runner, buildSmallArgs({
      info: p.info, outPath: p.outPath, startS: p.startS, endS: p.endS, plan, encoder: p.encoder, sound, hwDecode: hw,
    }), {
      signal: p.signal,
      onStdoutLine: (line) => {
        const f = parseProgress(line, durationS);
        if (!started(f)) return;
        p.onProgress?.(attempt === 0 ? f * 0.8 : 0.8 + f * 0.2);
      },
    });
    let r: RunResult;
    try {
      r = await encode(hwDecode);
      // The GPU could not decode this source (codec, profile or driver): the same pass in software. Its -y
      // overwrites whatever the failed run left. A full disk or an output file in use would fail the same way in
      // software, so those are reported at once. A GPU decode failure has no telling message of its own (an
      // unsupported codec shows up as "Error reinitializing filters" / "Function not implemented" from the CUDA
      // filter chain), so everything that is not one of those two counts as one.
      if (hwDecode && r.code !== 0 && !p.signal?.aborted && gpuDecodeMayHaveFailed(r.stderr)) {
        hwDecode = false;
        r = await encode(false);
      }
    } catch (e) {
      return fail(e as EngineError);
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
    // The next attempt writes with -y, so a delete that fails (or is skipped for a replaced file) is harmless.
    if (!p.outputExisted) await discard(p.deleteFile, p.outPath);
  }
}
