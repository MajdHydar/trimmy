// ProcessRunner over the bundled ffmpeg/ffprobe sidecars (tauri-plugin-shell).
import { Command, type Child } from '@tauri-apps/plugin-shell';
import type { ProcessRunner, RunOptions, RunResult } from '../engine/types';

const stripEol = (text: string) => text.replace(/\r?\n$|\r$/, '');

export const tauriRunner: ProcessRunner = {
  async run(bin, args, opts: RunOptions = {}): Promise<RunResult> {
    // A named encoding decodes lossily; without one, a non-UTF-8 line becomes an 'error' event.
    const cmd = Command.sidecar('binaries/' + bin, args, { encoding: 'utf-8' });
    let child: Child | undefined;
    let failed = false;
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
      cmd.on('error', (message) => {
        // Kill the process so a pipe or read error never leaves ffmpeg running.
        failed = true;
        void child?.kill().catch(() => {});
        reject(new Error(message));
      });
    });

    const spawned = await cmd.spawn();
    child = spawned;
    const onAbort = () => {
      aborted = true;
      void spawned.kill().catch(() => {});
    };
    if (failed) void spawned.kill().catch(() => {});
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await closed;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
  },
};
