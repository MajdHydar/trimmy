import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { binPath } from './helpers/nodeRunner';

describe('nodeRunner binPath', () => {
  const saved = process.env.TRIMMY_FFMPEG_DIR;
  afterEach(() => {
    if (saved === undefined) delete process.env.TRIMMY_FFMPEG_DIR;
    else process.env.TRIMMY_FFMPEG_DIR = saved;
  });

  it('treats an empty TRIMMY_FFMPEG_DIR as unset', () => {
    process.env.TRIMMY_FFMPEG_DIR = '';
    expect(binPath('ffmpeg')).toBe(path.resolve('.ffmpeg', 'bin', 'ffmpeg.exe'));
    process.env.TRIMMY_FFMPEG_DIR = '   ';
    expect(binPath('ffprobe')).toBe(path.resolve('.ffmpeg', 'bin', 'ffprobe.exe'));
  });

  it('uses a set TRIMMY_FFMPEG_DIR, spaces and all', () => {
    process.env.TRIMMY_FFMPEG_DIR = String.raw`C:\Some Dir\ff bin`;
    expect(binPath('ffmpeg')).toBe(path.join(String.raw`C:\Some Dir\ff bin`, 'ffmpeg.exe'));
  });
});
