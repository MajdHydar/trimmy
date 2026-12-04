import type { ProcessRunner } from '../../src/engine/types';

/** Throttles ffmpeg to real time by inserting `-readrate 1` before each `-i`. */
export function slowRunner(inner: ProcessRunner): ProcessRunner {
  return {
    run(bin, args, opts) {
      if (bin !== 'ffmpeg') return inner.run(bin, args, opts);
      const out: string[] = [];
      for (const a of args) {
        if (a === '-i') out.push('-readrate', '1');
        out.push(a);
      }
      return inner.run(bin, out, opts);
    },
  };
}
