import { EngineError, type EngineErrorCode, type MediaInfo, type ProcessRunner } from './types';

export function probeArgs(path: string): string[] {
  return ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path];
}

interface RawStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  bit_rate?: string;
  duration?: string;
  color_transfer?: string;
  color_primaries?: string;
  color_space?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
}

function parseRate(s: string | undefined): number {
  if (!s) return 0;
  const [n, d] = s.split('/').map(Number);
  if (!Number.isFinite(n)) return 0;
  if (d === undefined) return n;
  return d ? n / d : 0;
}

function positive(s: string | undefined): number | null {
  const n = Number(s);
  return s !== undefined && Number.isFinite(n) && n > 0 ? n : null;
}

function tag(v: string | undefined): string | null {
  return v && v !== 'unknown' ? v : null;
}

function bitDepthOf(s: RawStream): 8 | 10 | 12 {
  const raw = Number(s.bits_per_raw_sample);
  const m = /(\d+)(?:le|be)$/.exec(s.pix_fmt ?? '');
  const bits = raw || (m ? Number(m[1]) : 8);
  return bits >= 12 ? 12 : bits >= 10 ? 10 : 8;
}

export function parseProbe(json: string, path: string): MediaInfo {
  let doc: { streams?: RawStream[]; format?: { format_name?: string; duration?: string; size?: string } };
  try {
    doc = JSON.parse(json);
  } catch {
    throw new EngineError('unreadable', 'ffprobe returned invalid JSON');
  }
  const streams = doc.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v) throw new EngineError('no-video');

  const fps = parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate);
  const transfer = tag(v.color_transfer);
  const br = Number(v.bit_rate);
  const fmt = doc.format ?? {};
  // Some containers leave the format duration out (or N/A): fall back to the video stream's own duration.
  const durationS = positive(fmt.duration) ?? positive(v.duration);
  if (durationS === null) throw new EngineError('unreadable', 'ffprobe reported no duration');

  return {
    path,
    durationS,
    sizeBytes: Number(fmt.size) || 0,
    container: fmt.format_name ?? '',
    video: {
      index: v.index,
      codec: v.codec_name ?? '',
      width: v.width ?? 0,
      height: v.height ?? 0,
      fps,
      pixFmt: v.pix_fmt ?? '',
      bitDepth: bitDepthOf(v),
      isHdr: transfer === 'smpte2084' || transfer === 'arib-std-b67',
      bitrateBps: br > 0 ? br : null,
      transfer,
      primaries: tag(v.color_primaries),
      matrix: tag(v.color_space),
    },
    audio: streams
      .filter((s) => s.codec_type === 'audio')
      .map((s) => ({
        index: s.index, codec: s.codec_name ?? '', channels: s.channels ?? 0, bitrateBps: positive(s.bit_rate),
      })),
  };
}

export function classifyFailure(stderr: string): EngineErrorCode {
  if (/no space left/i.test(stderr)) return 'disk-full';
  if (/permission denied|being used by another process/i.test(stderr)) return 'in-use';
  return 'failed';
}

/** A classified EngineError for a failed ffmpeg/ffprobe run, carrying the last few lines of its stderr. */
export function failureFromStderr(stderr: string): EngineError {
  return new EngineError(classifyFailure(stderr), stderr.trim().split(/\r?\n/).slice(-5).join('\n'));
}

export async function probe(runner: ProcessRunner, path: string): Promise<MediaInfo> {
  const r = await runner.run('ffprobe', probeArgs(path));
  if (r.code !== 0) {
    // A file another app holds open is worth saying so; every other ffprobe failure means we cannot read it.
    const code = classifyFailure(r.stderr) === 'in-use' ? 'in-use' : 'unreadable';
    throw new EngineError(code, r.stderr.trim());
  }
  return parseProbe(r.stdout, path);
}
