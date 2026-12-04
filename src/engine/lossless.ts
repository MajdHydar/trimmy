import type { MediaInfo } from './types';

export function buildLosslessArgs(p: {
  info: MediaInfo; outPath: string; startKfS: number; endS: number; sound: boolean;
}): string[] {
  const { info } = p;
  const args = [
    // +1 ms: keeps a Matroska seek from landing one keyframe early.
    '-ss', (p.startKfS + 0.001).toFixed(6),
    '-i', info.path,
    '-t', (p.endS - p.startKfS).toFixed(6),
    '-map', `0:${info.video.index}`,
  ];
  const withAudio = p.sound && info.audio.length > 0;
  if (withAudio) args.push('-map', '0:a?');
  if (!withAudio) {
    args.push('-c', 'copy');
    if (!p.sound) args.push('-an');
  } else if (info.audio.every((a) => a.codec === 'aac')) {
    args.push('-c', 'copy');
  } else {
    args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k');
  }
  args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats', '-y', p.outPath);
  return args;
}

export function estimateLosslessBytes(info: MediaInfo, startS: number, endS: number): number {
  if (!(info.durationS > 0)) return 0;
  return Math.round((info.sizeBytes * (endS - startS)) / info.durationS);
}

/** Calibrated on the owner's PC (see commit message): stream copy runs at roughly 400 MB/s. */
export function estimateLosslessSeconds(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 400e6) + 1);
}
