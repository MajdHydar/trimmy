import type { H264Encoder } from './encoders';
import { toneMapFilter } from './hdr';
import type { SmallPlan } from './sizing';
import type { MediaInfo } from './types';

const ENCODER_FLAGS: Record<H264Encoder, string[]> = {
  h264_nvenc: ['-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', '-profile:v', 'high'],
  h264_amf: ['-quality', 'quality', '-rc', 'vbr_peak', '-profile:v', 'high'],
  h264_qsv: ['-preset', 'slower', '-profile:v', 'high'],
  // h264_mf only accepts a number for the profile (100 = High).
  h264_mf: ['-rate_control', 'u_vbr', '-profile:v', '100'],
};

export function buildSmallArgs(p: {
  info: MediaInfo; outPath: string; startS: number; endS: number;
  plan: SmallPlan; encoder: H264Encoder; sound: boolean;
}): string[] {
  const { info, plan } = p;
  const vf = [toneMapFilter(info), `scale=${plan.width}:${plan.height}:flags=lanczos`, `fps=${plan.fps}`, 'format=yuv420p']
    .filter(Boolean).join(',');
  const args = [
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
