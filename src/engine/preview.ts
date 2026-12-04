import type { H264Encoder } from './encoders';
import { toneMapFilter } from './hdr';
import { EngineError, type MediaInfo, type ProcessRunner } from './types';

const CODEC_STRING: Record<string, string> = {
  h264: 'avc1.640028',
  hevc: 'hvc1.2.4.L153.B0',
  av1: 'av01.0.08M.08',
  vp9: 'vp09.00.10.08',
};

const WEBM_AUDIO = new Set(['opus', 'vorbis']);

/** The webm codecs string, or null when the stream mix is not webm (VP8/VP9/AV1 video, Opus/Vorbis audio). */
function webmCodecs(info: MediaInfo): string | null {
  const ten = info.video.bitDepth > 8;
  const video: Record<string, string> = {
    vp8: 'vp8',
    vp9: ten ? 'vp09.02.10.10' : 'vp09.00.10.08',
    av1: ten ? 'av01.0.08M.10' : 'av01.0.08M.08',
  };
  const v = video[info.video.codec];
  if (!v || !info.audio.every((a) => WEBM_AUDIO.has(a.codec))) return null;
  return [v, ...new Set(info.audio.map((a) => a.codec))].join(',');
}

/**
 * The MIME string to ask the webview about. Matroska holding only webm codecs is asked about as webm, which webviews
 * play; any other mkv is reported as Matroska, which they cannot.
 */
export function previewMime(info: MediaInfo): string {
  if (info.container.includes('matroska')) {
    const webm = webmCodecs(info);
    return webm ? `video/webm; codecs="${webm}"` : 'video/x-matroska';
  }
  const c = CODEC_STRING[info.video.codec];
  return c ? `video/mp4; codecs="${c}"` : 'video/mp4';
}

/** HDR always gets the tone-mapped proxy: a webview that "can play" HDR still shows it washed out on an SDR page. */
export function needsProxy(info: MediaInfo, canPlay: (mime: string) => boolean): boolean {
  return info.video.isHdr || !canPlay(previewMime(info));
}

/**
 * Whether a playback error on the preview should make the proxy after all. canPlayType only judges the MIME string
 * (webm codecs in a .mkv, an H.264 profile the decoder lacks), so the webview can still fail on the file itself.
 * One shot: only while the original is what is shown, and only if no proxy was tried for this clip yet (one that
 * failed once fails again; a proxy that will not play is not retried).
 */
export function proxyOnPlaybackError(info: MediaInfo, previewPath: string, proxyTried: boolean): boolean {
  return !proxyTried && previewPath === info.path;
}

/** The proxy's scale filter. Quoted because the expression has a comma, which would otherwise split the chain. */
export const PROXY_SCALE = "scale=-2:'min(540,trunc(ih/2)*2)'";

export function proxyArgs(
  info: MediaInfo, outBase: string, encoder: H264Encoder | null,
): { args: string[]; outPath: string } {
  // 540 lines at most, never more than the source has (no upscaling), always even for 4:2:0.
  const vf = [toneMapFilter(info), PROXY_SCALE, 'format=yuv420p'].filter(Boolean).join(',');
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

/** Where makeThumbnails writes thumbnail `i` of `count` in `dir`. */
export function thumbnailPaths(dir: string, count = THUMB_COUNT): string[] {
  return Array.from({ length: count }, (_, i) => joinPath(dir, `thumb-${String(i).padStart(2, '0')}.jpg`));
}

/**
 * Every file the preview work can leave in a source's cache folder: both proxy names and the thumbnails. Deleted
 * when the clip is closed. Never includes the source itself, which lives outside the cache folder.
 */
export function previewFiles(dir: string): string[] {
  const base = joinPath(dir, 'preview');
  return [`${base}.mp4`, `${base}.webm`, ...thumbnailPaths(dir)];
}

/**
 * Deletes `paths` one at a time, best effort (a file that cannot be deleted is skipped). `inUse` is asked right
 * before each delete: once it says another open clip owns the folder (the same file reopened), nothing more is
 * deleted, so a closed clip's cleanup can never remove the reopened clip's files, which have the same names.
 */
async function deleteWhileFree(
  paths: string[], deleteFile: (path: string) => Promise<void>, inUse: () => boolean,
): Promise<void> {
  for (const p of paths) {
    if (inUse()) return;
    await deleteFile(p).catch(() => {});
  }
}

/** Deletes previewFiles(dir) after the clip is closed; see deleteWhileFree for `inUse`. */
export async function tidyPreviewFiles(
  dir: string, deleteFile: (path: string) => Promise<void>, inUse: () => boolean,
): Promise<void> {
  await deleteWhileFree(previewFiles(dir), deleteFile, inUse);
}

/** Folder operations makeThumbnails needs; the webview passes Tauri commands, tests pass node:fs. */
export interface ThumbFs {
  ensureDir: (dir: string) => Promise<void>;
  deleteFile: (path: string) => Promise<void>;
  /** True once another open clip owns `dir` (same predicate as tidyPreviewFiles); failure cleanup then stops. */
  inUse?: () => boolean;
}

/**
 * Makes `count` thumbnails in `dir` (created if missing). On the first failure no further ffmpeg runs start; once the
 * runs already going have finished, every thumbnail file is removed and the first error is thrown. Aborting `signal`
 * kills the running ffmpeg processes and counts as a failure with code 'cancelled'.
 */
export async function makeThumbnails(
  runner: ProcessRunner, info: MediaInfo, dir: string, fs: ThumbFs, count = THUMB_COUNT, concurrency = 4,
  signal?: AbortSignal,
): Promise<string[]> {
  const cancelled = () => new EngineError('cancelled', 'thumbnails cancelled');
  if (signal?.aborted) throw cancelled();
  const times = thumbnailTimes(info.durationS, count);
  const paths = thumbnailPaths(dir, count);
  await fs.ensureDir(dir);
  let next = 0;
  let failure: unknown = null;
  const worker = async () => {
    while (failure === null && next < count) {
      if (signal?.aborted) {
        failure = cancelled();
        break;
      }
      const i = next++;
      try {
        const r = await runner.run('ffmpeg', thumbnailArgs(info.path, times[i], paths[i], info.video.index), { signal });
        if (r.code !== 0) throw new EngineError('failed', `thumbnail ${i} failed`);
      } catch (e) {
        failure ??= signal?.aborted ? cancelled() : e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, worker));
  if (failure !== null) {
    // Best effort: the thumbnail error is the one to report. Never deletes from a folder a reopened clip owns.
    await deleteWhileFree(paths, fs.deleteFile, fs.inUse ?? (() => false));
    throw failure;
  }
  return paths;
}
