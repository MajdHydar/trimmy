import { classifyFailure } from './probe';
import { findStartKeyframe } from './keyframes';
import { buildLosslessArgs } from './lossless';
import { parseProgress } from './progress';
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
