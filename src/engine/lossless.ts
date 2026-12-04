import type { AudioTrack, MediaInfo } from './types';

/**
 * The AAC bitrate (kb/s) a non-AAC track is converted at: 192 for stereo and up, 128 for mono, which sounds the
 * same at two thirds of the size.
 */
export function aacKbpsFor(track: AudioTrack): number {
  return track.channels === 1 ? 128 : 192;
}

/** The audio tracks a full-quality save converts to AAC (the rest are copied), or none with sound off. */
function convertedTracks(info: MediaInfo, sound: boolean): AudioTrack[] {
  return sound ? info.audio.filter((a) => a.codec !== 'aac') : [];
}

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
  } else if (convertedTracks(info, true).length === 0) {
    args.push('-c', 'copy');
  } else {
    // Per output audio stream: `0:a?` maps the tracks in probe order, so output track N is info.audio[N].
    // AAC tracks are copied untouched; only the others are converted.
    args.push('-c:v', 'copy');
    info.audio.forEach((a, n) => {
      if (a.codec === 'aac') args.push(`-c:a:${n}`, 'copy');
      else args.push(`-c:a:${n}`, 'aac', `-b:a:${n}`, `${aacKbpsFor(a)}k`);
    });
  }
  // HEVC in MP4 tagged 'hvc1', not the muxer's default 'hev1': Apple players, iOS and WhatsApp only play hvc1. Only
  // the sample-entry tag changes; the packets are the same either way. The output is always .mp4.
  if (info.video.codec === 'hevc') args.push('-tag:v', 'hvc1');
  args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats', '-y', p.outPath);
  return args;
}

/**
 * A converted track's source bitrate in b/s when the container does not give it (Matroska never does): 64 kb/s per
 * channel, what Opus and Vorbis typically use. Only used to take the source track's share off the estimate.
 */
const assumedSourceBps = (a: AudioTrack) => 64_000 * Math.max(1, a.channels);

/**
 * The size of a full-quality save of [startS, endS]: the source's share of the file, plus for each track that is
 * converted to AAC the converted bitrate minus the source track's own.
 */
export function estimateLosslessBytes(info: MediaInfo, startS: number, endS: number): number {
  if (!(info.durationS > 0)) return 0;
  const lenS = Math.max(0, endS - startS);
  const share = (info.sizeBytes * lenS) / info.durationS;
  const audioDelta = convertedTracks(info, true)
    .reduce((sum, a) => sum + aacKbpsFor(a) * 1000 - (a.bitrateBps ?? assumedSourceBps(a)), 0);
  return Math.max(0, Math.round(share + (audioDelta * lenS) / 8));
}

/** Calibrated on the owner's PC (see commit message): stream copy runs at roughly 400 MB/s. */
export function estimateLosslessSeconds(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 400e6) + 1);
}
