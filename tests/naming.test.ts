import { describe, it, expect } from 'vitest';
import { outputPath } from '../src/engine/naming';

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
