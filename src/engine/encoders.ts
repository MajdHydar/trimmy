import type { ProcessRunner } from './types';

export type H264Encoder = 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'h264_mf';

export const ENCODER_ORDER: H264Encoder[] = ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf'];

export function testEncodeArgs(enc: H264Encoder): string[] {
  return [
    '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1',
    '-frames:v', '1', '-c:v', enc, '-f', 'null', '-',
  ];
}

/** Returns the first hardware H.264 encoder that can actually encode a frame, or null. */
export async function detectEncoder(runner: ProcessRunner): Promise<H264Encoder | null> {
  for (const enc of ENCODER_ORDER) {
    try {
      const r = await runner.run('ffmpeg', testEncodeArgs(enc));
      if (r.code === 0) return enc;
    } catch {
      // a runner that cannot spawn counts as "not available"
    }
  }
  return null;
}
