import { describe, it, expect } from 'vitest';
import { asMp4Path, outputPath, samePath } from '../src/engine/naming';

describe('samePath (an output picked in the Save dialog must never be the source)', () => {
  it('ignores case, slash style, doubled separators, . and .. segments, and trailing dots and spaces', () => {
    const src = "C:\\Videos\\A Gentlemen's ملف\\Clip.mp4";
    for (const p of [
      "c:\\videos\\a gentlemen's ملف\\clip.MP4",
      "C:/Videos/A Gentlemen's ملف/Clip.mp4",
      "C:\\\\Videos\\.\\A Gentlemen's ملف\\\\Clip.mp4",
      "C:\\Videos\\Other\\..\\A Gentlemen's ملف\\Clip.mp4",
      "C:\\Videos\\A Gentlemen's ملف\\Clip.mp4. ",
      "\\\\?\\C:\\Videos\\A Gentlemen's ملف\\Clip.mp4",
    ]) expect(samePath(p, src), p).toBe(true);
  });
  it('different files are different', () => {
    expect(samePath('C:\\v\\clip.mp4', 'C:\\v\\clip (trimmed).mp4')).toBe(false);
    expect(samePath('C:\\v\\clip.mp4', 'D:\\v\\clip.mp4')).toBe(false);
    expect(samePath('\\\\server\\share\\clip.mp4', 'server\\share\\clip.mp4')).toBe(false);
  });
});

describe('asMp4Path (the name typed in the Save dialog)', () => {
  it('adds .mp4 when the name has no extension', () => {
    expect(asMp4Path('C:\\v\\clip')).toBe('C:\\v\\clip.mp4');
    expect(asMp4Path('C:\\v.d\\clip')).toBe('C:\\v.d\\clip.mp4');
  });
  it('keeps .mp4 in any case', () => {
    expect(asMp4Path('C:\\v\\clip.mp4')).toBe('C:\\v\\clip.mp4');
    expect(asMp4Path('C:\\v\\clip.MP4')).toBe('C:\\v\\clip.MP4');
  });
  it('adds .mp4 after any other extension too: the file is always MP4 (ffmpeg picks the format from the name)', () => {
    expect(asMp4Path('C:\\v\\clip.mkv')).toBe('C:\\v\\clip.mkv.mp4');
    expect(asMp4Path('C:\\v\\clip.final')).toBe('C:\\v\\clip.final.mp4');
  });
});

describe('outputPath', () => {
  const none = async () => false;
  it('names next to the source', async () => {
    expect(await outputPath('C:\\v\\Apex.mp4', 'trimmed', none)).toBe('C:\\v\\Apex (trimmed).mp4');
    expect(await outputPath('C:\\v\\Apex.mp4', 'small', none)).toBe('C:\\v\\Apex (small).mp4');
  });
  it('numbers on clash, never overwrites', async () => {
    const taken = new Set(['C:\\v\\Apex (trimmed).mp4', 'C:\\v\\Apex (trimmed 2).mp4']);
    expect(await outputPath('C:\\v\\Apex.mp4', 'trimmed', async (p) => taken.has(p))).toBe('C:\\v\\Apex (trimmed 3).mp4');
    expect(await outputPath('C:\\v\\Apex.mp4', 'trimmed', async (p) => p === 'C:\\v\\Apex (trimmed).mp4'))
      .toBe('C:\\v\\Apex (trimmed 2).mp4');
  });
  it('always ends in .mp4, handles forward slashes and dotted stems', async () => {
    expect(await outputPath('C:\\v\\Apex.mkv', 'trimmed', none)).toBe('C:\\v\\Apex (trimmed).mp4');
    expect(await outputPath('C:/v/a.b.mov', 'small', none)).toBe('C:/v/a.b (small).mp4');
    expect(await outputPath('clip.mp4', 'small', none)).toBe('clip (small).mp4');
  });
});
