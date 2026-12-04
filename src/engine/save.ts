import { classifyFailure } from './probe';
import { findStartKeyframe } from './keyframes';
import { buildLosslessArgs } from './lossless';
import { parseProgress } from './progress';
import { buildSmallArgs } from './small';
import { planSmall, SMALL, type SmallPlan } from './sizing';
import type { H264Encoder } from './encoders';
import { EngineError, type MediaInfo, type ProcessRunner } from './types';

export async function runLossless(
  runner: ProcessRunner,
  p: {
    info: MediaInfo; startS: number; endS: number; sound: boolean; outPath: string;
    deleteFile: (path: string) => Promise<void>;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; startKfS: number }> {
  const fail = async (e: EngineError): Promise<never> => {
    await p.deleteFile(p.outPath).catch(() => {});
    throw e;
  };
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
  if (r.code !== 0) {
    return fail(new EngineError(classifyFailure(r.stderr), r.stderr.trim().split(/\r?\n/).slice(-5).join('\n')));
  }
  return { outPath: p.outPath, startKfS };
}

export async function runSmall(
  runner: ProcessRunner,
  p: {
    info: MediaInfo; startS: number; endS: number; sound: boolean; encoder: H264Encoder; outPath: string;
    getSize: (path: string) => Promise<number>;
    deleteFile: (path: string) => Promise<void>;
    onProgress?: (f: number) => void; signal?: AbortSignal;
  },
): Promise<{ outPath: string; bytes: number; plan: SmallPlan }> {
  const fail = async (e: EngineError): Promise<never> => {
    await p.deleteFile(p.outPath).catch(() => {});
    throw e;
  };
  if (p.signal?.aborted) return fail(new EngineError('cancelled'));

  const durationS = p.endS - p.startS;
  const sound = p.sound && p.info.audio.length > 0;
  const planned = planSmall(p.info, durationS, sound);
  if (!planned.ok) return fail(new EngineError('failed', 'selection too long for a small save'));

  const MAX_RETRIES = 2;
  let plan = planned.plan;
  for (let attempt = 0; ; attempt++) {
    const args = buildSmallArgs({ info: p.info, outPath: p.outPath, startS: p.startS, endS: p.endS, plan, encoder: p.encoder, sound });
    const r = await runner.run('ffmpeg', args, {
      signal: p.signal,
      onStdoutLine: (line) => {
        const f = parseProgress(line, durationS);
        if (f === null) return;
        p.onProgress?.(attempt === 0 ? f * 0.8 : 0.8 + f * 0.2);
      },
    });
    if (p.signal?.aborted) return fail(new EngineError('cancelled'));
    if (r.code !== 0) {
      return fail(new EngineError(classifyFailure(r.stderr), r.stderr.trim().split(/\r?\n/).slice(-5).join('\n')));
    }
    const bytes = await p.getSize(p.outPath);
    if (bytes <= SMALL.targetBytes) {
      p.onProgress?.(1);
      return { outPath: p.outPath, bytes, plan };
    }
    if (attempt === MAX_RETRIES) return fail(new EngineError('oversize'));
    plan = { ...plan, videoKbps: Math.floor(plan.videoKbps * (SMALL.targetBytes / bytes) * 0.97) };
    await p.deleteFile(p.outPath);
  }
}
