import type { H264Encoder } from './encoders';
import { toneMapFilter } from './hdr';
import type { SmallPlan } from './sizing';
import type { MediaInfo } from './types';

// NVENC p4 instead of p5: with GPU decode, 30 s of the owner's 3440x1440 120 fps Apex clip encodes in 5.5 s
// instead of 9.0 s at the same bitrate, and against the source SSIM moves by 0.0009 and VMAF by 0.07 (not
// visible). p3 was no faster and clearly worse (SSIM -0.006).
const ENCODER_FLAGS: Record<H264Encoder, string[]> = {
  h264_nvenc: ['-preset', 'p4', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', '-profile:v', 'high'],
  h264_amf: ['-quality', 'quality', '-rc', 'vbr_peak', '-profile:v', 'high'],
  h264_qsv: ['-preset', 'slower', '-profile:v', 'high'],
  // h264_mf only accepts a number for the profile (100 = High).
  h264_mf: ['-rate_control', 'u_vbr', '-profile:v', '100'],
};

/**
 * Whether to decode and scale on the GPU (CUDA). Only with NVENC, where the frames never leave the card, and only
 * for 8-bit 4:2:0 SDR, where scale_cuda's output matches the software chain: HDR needs the zscale tone-map, and
 * other pixel formats or full-range sources need swscale's conversion. Never for a rotated source (a portrait phone
 * clip): ffmpeg turns its frames upright with software filters (autorotate) that cannot take CUDA frames. A source the
 * GPU still cannot decode makes ffmpeg fail at once; runSmall then runs the same pass again in software.
 */
export function canHwDecode(info: MediaInfo, encoder: H264Encoder): boolean {
  return encoder === 'h264_nvenc' && !info.video.isHdr && !info.video.rotation
    && (info.video.pixFmt === 'yuv420p' || info.video.pixFmt === 'nv12');
}

export function buildSmallArgs(p: {
  info: MediaInfo; outPath: string; startS: number; endS: number;
  plan: SmallPlan; encoder: H264Encoder; sound: boolean; hwDecode?: boolean;
}): string[] {
  const { info, plan } = p;
  const hw = p.hwDecode === true && canHwDecode(info, p.encoder);
  // fps comes first so frames that the rate cap drops are never tone-mapped or scaled. ffmpeg has already turned a
  // rotated source's frames upright by then (autorotate), so plan.width x plan.height is the displayed shape.
  const vf = hw
    ? `fps=${plan.fps},scale_cuda=${plan.width}:${plan.height}:interp_algo=lanczos:format=yuv420p`
    : [`fps=${plan.fps}`, toneMapFilter(info), `scale=${plan.width}:${plan.height}:flags=lanczos`, 'format=yuv420p']
      .filter(Boolean).join(',');
  const args = [
    ...(hw ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'] : []),
    '-ss', p.startS.toFixed(6),
    '-i', info.path,
    '-t', (p.endS - p.startS).toFixed(6),
    '-map', `0:${info.video.index}`,
    '-vf', vf,
    '-c:v', p.encoder,
    '-b:v', `${plan.videoKbps}k`,
    '-maxrate', `${Math.floor(plan.videoKbps * 1.5)}k`,
    '-bufsize', `${plan.videoKbps * 2}k`,
    '-g', String(plan.fps * 2),
    ...ENCODER_FLAGS[p.encoder],
  ];
  const tracks = info.audio.length;
  if (!p.sound || tracks === 0) {
    args.push('-an');
  } else {
    if (tracks > 1) {
      const ins = info.audio.map((_, i) => `[0:a:${i}]`).join('');
      args.push('-filter_complex', `${ins}amix=inputs=${tracks}:duration=longest:normalize=0[a]`, '-map', '[a]');
    } else {
      args.push('-map', '0:a:0');
    }
    args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
  }
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y', p.outPath);
  return args;
}
