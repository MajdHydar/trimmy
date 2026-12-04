export interface RunResult { code: number; stdout: string; stderr: string } // code -1 = killed/aborted
export interface RunOptions { onStdoutLine?: (line: string) => void; signal?: AbortSignal }
export interface ProcessRunner {
  run(bin: 'ffmpeg' | 'ffprobe', args: string[], opts?: RunOptions): Promise<RunResult>;
}

export interface AudioTrack {
  index: number; codec: string; channels: number;
  /** The stream's own bitrate in b/s, when the container says (Matroska usually does not). */
  bitrateBps?: number | null;
}

export interface MediaInfo {
  path: string;
  durationS: number;
  sizeBytes: number;
  container: string;
  video: {
    index: number;
    codec: string;
    width: number;
    height: number;
    fps: number;
    pixFmt: string;
    bitDepth: 8 | 10 | 12;
    isHdr: boolean;
    bitrateBps: number | null;
    transfer: string | null;
    primaries: string | null;
    matrix: string | null;
  };
  audio: AudioTrack[];
}

export type EngineErrorCode =
  | 'no-video' | 'unreadable' | 'cancelled' | 'oversize' | 'disk-full' | 'in-use' | 'failed';

export class EngineError extends Error {
  constructor(public code: EngineErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'EngineError';
  }
}
