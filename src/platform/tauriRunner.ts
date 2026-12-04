// ProcessRunner over the bundled ffmpeg/ffprobe sidecars (tauri-plugin-shell).
import { Command } from '@tauri-apps/plugin-shell';
import type { ProcessRunner, RunOptions, RunResult } from '../engine/types';

const stripEol = (text: string) => text.replace(/\r?\n$|\r$/, '');

export const tauriRunner: ProcessRunner = {
  async run(bin, args, opts: RunOptions = {}): Promise<RunResult> {
    const cmd = Command.sidecar('binaries/' + bin, args);
    let stdout = '';
    let stderr = '';
    let aborted = false;
    cmd.stdout.on('data', (text) => {
      opts.onStdoutLine?.(stripEol(text));
      stdout += text;
    });
    cmd.stderr.on('data', (text) => {
      stderr += text;
    });
    const closed = new Promise<RunResult>((resolve, reject) => {
      cmd.on('close', ({ code }) => resolve({ code: aborted ? -1 : (code ?? -1), stdout, stderr }));
      cmd.on('error', (message) => reject(new Error(message)));
    });

    const child = await cmd.spawn();
    const onAbort = () => {
      aborted = true;
      void child.kill().catch(() => {});
    };
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await closed;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
  },
};
