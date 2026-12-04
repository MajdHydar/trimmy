import { describe, it, expect } from 'vitest';
import { nodeRunner, ffmpegAvailable } from './helpers/nodeRunner';
import { ENCODER_ORDER, testEncodeArgs, detectEncoder } from '../src/engine/encoders';
import type { ProcessRunner } from '../src/engine/types';

describe('encoders', () => {
  it('order is nvenc, amf, qsv, mf', () => {
    expect(ENCODER_ORDER).toEqual(['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf']);
  });

  it('testEncodeArgs for nvenc', () => {
    expect(testEncodeArgs('h264_nvenc')).toEqual([
      '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1',
      '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-',
    ]);
  });

  it('returns the first encoder that exits 0', async () => {
    const tried: string[] = [];
    const runner: ProcessRunner = {
      async run(_bin, args) {
        const enc = args[args.indexOf('-c:v') + 1];
        tried.push(enc);
        return { code: enc === 'h264_qsv' ? 0 : 1, stdout: '', stderr: '' };
      },
    };
    expect(await detectEncoder(runner)).toBe('h264_qsv');
    expect(tried).toEqual(['h264_nvenc', 'h264_amf', 'h264_qsv']);
  });

  it('returns null when none work', async () => {
    const runner: ProcessRunner = { run: async () => ({ code: 1, stdout: '', stderr: '' }) };
    expect(await detectEncoder(runner)).toBeNull();
  });

  it.skipIf(!ffmpegAvailable())('detects a real encoder with local ffmpeg', async () => {
    const enc = await detectEncoder(nodeRunner);
    if (process.env.CI) {
      expect(enc === null || ENCODER_ORDER.includes(enc)).toBe(true);
    } else {
      expect(enc).toBe('h264_nvenc');
    }
  });
});
