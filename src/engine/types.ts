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
    /**
     * The size the video is shown at, with its rotation applied: a portrait phone clip stored as 1920x1080 with a
     * 90-degree display matrix is 1080x1920 here. ffmpeg rotates frames before -vf (autorotate), so every filter
     * and every plan works in this size.
     */
    width: number;
    height: number;
    /**
     * The display matrix rotation, anticlockwise as ffprobe reports it, in 90-degree steps (0 when absent or not a
     * 90-degree step, which ffmpeg's autorotate leaves alone too). Absent means 0.
     */
    rotation?: 0 | 90 | 180 | 270;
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
