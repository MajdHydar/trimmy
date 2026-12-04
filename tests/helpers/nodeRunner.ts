import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ProcessRunner, RunOptions, RunResult } from '../../src/engine/types';

/** Folder of ffmpeg/ffprobe: TRIMMY_FFMPEG_DIR when it is set to something non-blank, else the CI build in .ffmpeg/bin. */
export function binPath(bin: 'ffmpeg' | 'ffprobe'): string {
  const env = process.env.TRIMMY_FFMPEG_DIR?.trim();
  const dir = env ? env : path.resolve('.ffmpeg', 'bin');
  return path.join(dir, bin + '.exe');
}

export function ffmpegAvailable(): boolean {
  const ok = existsSync(binPath('ffmpeg')) && existsSync(binPath('ffprobe'));
  if (!ok && process.env.CI) {
    throw new Error('ffmpeg/ffprobe not found; set TRIMMY_FFMPEG_DIR or provide .ffmpeg/bin in CI');
  }
  return ok;
}

export const nodeRunner: ProcessRunner = {
  run(bin, args, opts: RunOptions = {}) {
    return new Promise<RunResult>((resolve, reject) => {
      const child = spawn(binPath(bin), args, { windowsHide: true });
      let stdout = '';
      let stderr = '';
      let pending = '';
      let aborted = false;

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (!opts.onStdoutLine) return;
        const parts = (pending + chunk).split(/\r?\n/);
        pending = parts.pop() ?? '';
        for (const line of parts) opts.onStdoutLine(line);
      });
      child.stderr.on('data', (chunk: string) => { stderr += chunk; });

      const onAbort = () => { aborted = true; child.kill(); };
      if (opts.signal) {
        if (opts.signal.aborted) onAbort();
        else opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      child.on('error', reject);
      child.on('close', (code) => {
        opts.signal?.removeEventListener('abort', onAbort);
        if (pending && opts.onStdoutLine) opts.onStdoutLine(pending);
        resolve({ code: aborted ? -1 : (code ?? -1), stdout, stderr });
      });
    });
  },
};
