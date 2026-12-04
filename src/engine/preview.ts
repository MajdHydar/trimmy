import type { H264Encoder } from './encoders';
import { toneMapFilter } from './hdr';
import { EngineError, type MediaInfo, type ProcessRunner } from './types';

const CODEC_STRING: Record<string, string> = {
  h264: 'avc1.640028',
  hevc: 'hvc1.2.4.L153.B0',
  av1: 'av01.0.08M.08',
  vp9: 'vp09.00.10.08',
};

/** The MIME string to ask the webview about. Any mkv container is reported as Matroska, which webviews cannot play. */
export function previewMime(info: MediaInfo): string {
  if (info.container.includes('matroska')) return 'video/x-matroska';
  const c = CODEC_STRING[info.video.codec];
  return c ? `video/mp4; codecs="${c}"` : 'video/mp4';
}

export function needsProxy(info: MediaInfo, canPlay: (mime: string) => boolean): boolean {
  return !canPlay(previewMime(info));
}

export function proxyArgs(
  info: MediaInfo, outBase: string, encoder: H264Encoder | null,
): { args: string[]; outPath: string } {
  const vf = [toneMapFilter(info), 'scale=-2:540', 'format=yuv420p'].filter(Boolean).join(',');
  const outPath = outBase + (encoder ? '.mp4' : '.webm');
  const args = ['-i', info.path, '-map', `0:${info.video.index}`, '-vf', vf];
  if (encoder) {
    args.push('-c:v', encoder, '-b:v', '2500k', '-g', '15');
  } else {
    args.push('-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-b:v', '2500k', '-g', '15');
  }
  if (info.audio.length === 0) {
    args.push('-an');
  } else {
    args.push('-map', '0:a:0', '-c:a', encoder ? 'aac' : 'libopus', '-b:a', '96k');
  }
  if (encoder) args.push('-movflags', '+faststart');
  args.push('-y', outPath);
  return { args, outPath };
}

/** Centres of `count` equal slices of the duration. */
export function thumbnailTimes(durationS: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => ((i + 0.5) * durationS) / count);
}

export function thumbnailArgs(path: string, atS: number, outPath: string, videoIndex?: number): string[] {
  return [
    '-ss', atS.toFixed(6), '-i', path,
    ...(videoIndex === undefined ? [] : ['-map', `0:${videoIndex}`]),
    '-frames:v', '1', '-vf', 'scale=-2:72', '-q:v', '4', '-y', outPath,
  ];
}

/** `dir` + `name`, using the separator `dir` already has. No node:path here: this module also runs in the webview. */
export function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + name;
}

/**
 * Makes the preview proxy in `dir`. Resolves to its path, or to null if ffmpeg fails or cannot even start:
 * the caller then previews the original, since saving works without a preview. Never rejects.
 */
export async function makeProxy(
  runner: ProcessRunner, info: MediaInfo, dir: string, encoder: H264Encoder | null, signal?: AbortSignal,
): Promise<string | null> {
  const { args, outPath } = proxyArgs(info, joinPath(dir, 'preview'), encoder);
  try {
    const r = await runner.run('ffmpeg', args, { signal });
    return r.code === 0 ? outPath : null;
  } catch {
    return null;
  }
}

/** How many thumbnails the trim bar shows. */
export const THUMB_COUNT = 12;

export async function makeThumbnails(
  runner: ProcessRunner, info: MediaInfo, dir: string, count = THUMB_COUNT, concurrency = 4,
): Promise<string[]> {
  const times = thumbnailTimes(info.durationS, count);
  const paths = times.map((_, i) => joinPath(dir, `thumb-${String(i).padStart(2, '0')}.jpg`));
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const i = next++;
      const r = await runner.run('ffmpeg', thumbnailArgs(info.path, times[i], paths[i], info.video.index));
      if (r.code !== 0) throw new EngineError('failed', `thumbnail ${i} failed`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, worker));
  return paths;
}
