import type { ProcessRunner } from './types';

export type H264Encoder = 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'h264_mf';

export const ENCODER_ORDER: H264Encoder[] = ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf'];

export function testEncodeArgs(enc: H264Encoder): string[] {
  return [
    '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1',
    '-frames:v', '1', '-c:v', enc, '-f', 'null', '-',
  ];
}

/**
 * One frame through the CUDA scaler a small save on NVENC uses (scale_cuda, lanczos). The driver compiles that
 * filter's GPU code the first time a given ffmpeg build uses it, and again after a driver update: measured on the
 * owner's RTX 5080 with the bundled ffmpeg 9.1, that held the first small save at 0% for 7.2 s (first progress at
 * 0.6 s once compiled). The driver keeps the result on disk, so running this ahead of time takes that wait out of
 * the save; when nothing needs compiling it takes about 0.2 s.
 */
export function cudaWarmupArgs(): string[] {
  return [
    '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1',
    '-vf', 'format=yuv420p,hwupload_cuda,scale_cuda=128:128:interp_algo=lanczos:format=yuv420p',
    '-frames:v', '1', '-f', 'null', '-',
  ];
}

/** Runs cudaWarmupArgs in the background. Best effort: never rejects, and its outcome changes nothing. */
export async function warmUpGpuScaler(runner: ProcessRunner): Promise<void> {
  try {
    await runner.run('ffmpeg', cudaWarmupArgs());
  } catch {
    // a GPU that cannot do this falls back to software decode in runSmall anyway
  }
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
