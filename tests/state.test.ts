import { describe, expect, it } from 'vitest';
import { cacheId, canClose, dropOpens, fnv1a, reduce, type AppState, type Trim } from '../src/app/state';
import type { MediaInfo } from '../src/engine/types';

const info: MediaInfo = {
  path: 'C:\\Videos\\clip.mp4',
  durationS: 90,
  sizeBytes: 1_000_000_000,
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  video: {
    index: 0, codec: 'h264', width: 3440, height: 1440, fps: 60, pixFmt: 'yuv420p', bitDepth: 8,
    isHdr: false, bitrateBps: null, transfer: null, primaries: null, matrix: null,
  },
  audio: [{ index: 1, codec: 'aac', channels: 2 }],
};

function trim(over: Partial<Trim> = {}): Trim {
  const s = reduce(reduce({ kind: 'empty' }, { type: 'open', path: info.path }),
    { type: 'loaded', info, previewPath: info.path });
  if (s.kind !== 'trim') throw new Error('expected trim');
  return { ...s, ...over };
}

function asTrim(s: AppState): Trim {
  expect(s.kind).toBe('trim');
  return s as Trim;
}

describe('reduce', () => {
  it('open enters loading', () => {
    expect(reduce({ kind: 'empty', error: 'x' }, { type: 'open', path: 'a.mp4' })).toEqual({ kind: 'loading', path: 'a.mp4' });
  });

  it('loaded gives trim with no thumbs and the whole clip selected, then thumbsReady fills them', () => {
    const t = trim();
    expect(t).toMatchObject({ thumbs: [], start: 0, end: 90, sound: true, previewPath: info.path });
    expect(t.saving).toBeUndefined();
    expect(asTrim(reduce(t, { type: 'thumbsReady', thumbs: ['a.jpg', 'b.jpg'] })).thumbs).toEqual(['a.jpg', 'b.jpg']);
  });

  it('previewReady swaps the preview and keeps the selection, during a save and on Saved too', () => {
    const proxy = 'C:\\Temp\\trimmy\\ab12\\preview.mp4';
    const t = trim({ start: 5, end: 20 });
    expect(asTrim(reduce(t, { type: 'previewReady', previewPath: proxy }))).toEqual({ ...t, previewPath: proxy });
    const saving = reduce(t, { type: 'saveStarted', mode: 'full' });
    expect(asTrim(reduce(saving, { type: 'previewReady', previewPath: proxy }))).toMatchObject({ previewPath: proxy, saving: { mode: 'full' } });
    const saved = reduce(saving, { type: 'saveDone', outPath: 'o.mp4', bytes: 1 });
    const back = reduce(reduce(saved, { type: 'previewReady', previewPath: proxy }), { type: 'back' });
    expect(asTrim(back)).toMatchObject({ previewPath: proxy, start: 5, end: 20 });
    expect(reduce({ kind: 'empty' }, { type: 'previewReady', previewPath: proxy })).toEqual({ kind: 'empty' });
  });

  it('setStart past the end clamps to end minus the minimum selection', () => {
    const s = asTrim(reduce(trim({ end: 41.65 }), { type: 'setStart', t: 50 }));
    expect(s.start).toBe(41.55);
    expect(s.lastHandle).toBe('start');
  });

  it('setEnd clamps to the duration and to start plus the minimum selection', () => {
    expect(asTrim(reduce(trim(), { type: 'setEnd', t: 95 })).end).toBe(90);
    const s = asTrim(reduce(trim({ start: 10 }), { type: 'setEnd', t: 3 }));
    expect(s.end).toBeCloseTo(10.1, 9);
    expect(s.lastHandle).toBe('end');
  });

  it('nudge moves the last-touched handle', () => {
    const d = 1 / 60;
    const a = asTrim(reduce(trim({ start: 10, end: 20, lastHandle: 'start' }), { type: 'nudge', deltaS: d }));
    expect(a.start).toBeCloseTo(10 + d, 9);
    expect(a.end).toBe(20);
    const b = asTrim(reduce(trim({ start: 10, end: 20, lastHandle: 'end' }), { type: 'nudge', deltaS: d }));
    expect(b.end).toBeCloseTo(20 + d, 9);
    expect(b.start).toBe(10);
  });

  it('toggleSound flips the sound flag', () => {
    const off = asTrim(reduce(trim(), { type: 'toggleSound' }));
    expect(off.sound).toBe(false);
    expect(asTrim(reduce(off, { type: 'toggleSound' })).sound).toBe(true);
  });

  it('a clip with no audio track opens with sound off, and toggleSound leaves it off', () => {
    const silent: MediaInfo = { ...info, audio: [] };
    const s = asTrim(reduce({ kind: 'loading', path: silent.path }, { type: 'loaded', info: silent, previewPath: silent.path }));
    expect(s.sound).toBe(false);
    expect(reduce(s, { type: 'toggleSound' })).toBe(s);
  });

  it('preparingPreview shows the late preview copy being made, and previewReady or off clears it', () => {
    const proxy = 'C:\\Temp\\trimmy\\ab12\\preview.mp4';
    const t = trim({ start: 5, end: 20 });
    const on = asTrim(reduce(t, { type: 'preparingPreview', on: true }));
    expect(on).toEqual({ ...t, preparing: true });
    const ready = asTrim(reduce(on, { type: 'previewReady', previewPath: proxy }));
    expect(ready).toEqual({ ...t, previewPath: proxy });
    expect('preparing' in ready).toBe(false);
    const off = asTrim(reduce(on, { type: 'preparingPreview', on: false }));
    expect(off).toEqual(t);
    expect('preparing' in off).toBe(false);
  });

  it('preparingPreview also goes through during a save and on Saved', () => {
    const saving = reduce(trim(), { type: 'saveStarted', mode: 'full' });
    expect(asTrim(reduce(saving, { type: 'preparingPreview', on: true }))).toMatchObject({ preparing: true, saving: { mode: 'full' } });
    const saved = reduce(reduce(saving, { type: 'preparingPreview', on: true }), { type: 'saveDone', outPath: 'o.mp4', bytes: 1 });
    expect(saved).toMatchObject({ kind: 'saved', back: { preparing: true } });
    const off = reduce(saved, { type: 'preparingPreview', on: false });
    expect(off.kind).toBe('saved');
    expect(asTrim(reduce(off, { type: 'back' })).preparing).toBeUndefined();
    expect(reduce({ kind: 'empty' }, { type: 'preparingPreview', on: true })).toEqual({ kind: 'empty' });
  });

  it('saveStarted, saveProgress, saveDone gives saved; back returns the same trim without saving', () => {
    const t = trim({ start: 12.25, end: 41.65, sound: false, error: 'old' });
    let s = reduce(t, { type: 'saveStarted', mode: 'full' });
    expect(asTrim(s).saving).toEqual({ mode: 'full', progress: 0 });
    expect(asTrim(s).error).toBeUndefined();
    s = reduce(s, { type: 'saveProgress', f: 0.5 });
    expect(asTrim(s).saving).toEqual({ mode: 'full', progress: 0.5 });
    s = reduce(s, { type: 'saveDone', outPath: 'C:\\Videos\\clip (trimmed).mp4', bytes: 1234 });
    expect(s).toMatchObject({ kind: 'saved', outPath: 'C:\\Videos\\clip (trimmed).mp4', bytes: 1234 });
    const b = asTrim(reduce(s, { type: 'back' }));
    expect(b).toMatchObject({ start: 12.25, end: 41.65, sound: false });
    expect(b.saving).toBeUndefined();
    expect('saving' in b).toBe(false);
    expect(b.error).toBeUndefined();
  });

  it('saveDone with an unknown size still gives saved', () => {
    const s = reduce(reduce(trim(), { type: 'saveStarted', mode: 'full' }),
      { type: 'saveDone', outPath: String.raw`C:\Videos\clip (trimmed).mp4`, bytes: null });
    expect(s).toMatchObject({ kind: 'saved', bytes: null });
  });

  it('handle moves are ignored while saving', () => {
    const s = reduce(trim({ start: 1, end: 5 }), { type: 'saveStarted', mode: 'small' });
    expect(reduce(s, { type: 'setStart', t: 2 })).toBe(s);
    expect(reduce(s, { type: 'toggleSound' })).toBe(s);
  });

  it('saveFailed gives trim with the error and no saving', () => {
    const s = reduce(reduce(trim(), { type: 'saveStarted', mode: 'small' }), { type: 'saveFailed', message: 'x' });
    expect(asTrim(s).error).toBe('x');
    expect(asTrim(s).saving).toBeUndefined();
  });

  it('cancelSave gives trim with no saving and no error', () => {
    const s = reduce(reduce(trim(), { type: 'saveStarted', mode: 'full' }), { type: 'cancelSave' });
    expect(asTrim(s).saving).toBeUndefined();
    expect(asTrim(s).error).toBeUndefined();
  });

  it('reset gives empty', () => {
    expect(reduce(trim(), { type: 'reset' })).toEqual({ kind: 'empty' });
  });

  it('failed while loading gives empty with an error', () => {
    const s = reduce(reduce({ kind: 'empty' }, { type: 'open', path: 'a.mp4' }), { type: 'failed', message: 'bad' });
    expect(s).toEqual({ kind: 'empty', error: 'bad' });
  });
});

describe('closing the clip and replacing it (owner request 2026-12-04)', () => {
  const saving = () => reduce(trim(), { type: 'saveStarted', mode: 'full' });
  const saved = () => reduce(saving(), { type: 'saveDone', outPath: String.raw`C:\Videos\clip (trimmed).mp4`, bytes: 1 });
  const loading: AppState = { kind: 'loading', path: 'a.mp4' };

  it('reset on trim, on loading and on saved gives a plain empty screen', () => {
    expect(reduce(trim({ error: 'x' }), { type: 'reset' })).toEqual({ kind: 'empty' });
    expect(reduce(loading, { type: 'reset' })).toEqual({ kind: 'empty' });
    expect(reduce(saved(), { type: 'reset' })).toEqual({ kind: 'empty' });
  });

  it('open on trim starts loading the new file', () => {
    expect(reduce(trim(), { type: 'open', path: 'b.mp4' })).toEqual({ kind: 'loading', path: 'b.mp4' });
  });

  it('open on saved starts loading the new file', () => {
    expect(reduce(saved(), { type: 'open', path: 'b.mp4' })).toEqual({ kind: 'loading', path: 'b.mp4' });
  });

  it('open while saving is ignored', () => {
    const s = saving();
    expect(reduce(s, { type: 'open', path: 'b.mp4' })).toBe(s);
  });

  it('canClose: the trim screen when not saving, and the loading screen', () => {
    expect(canClose(trim())).toBe(true);
    expect(canClose(trim({ error: 'x' }))).toBe(true);
    expect(canClose(loading)).toBe(true);
    expect(canClose(saving())).toBe(false);
    expect(canClose({ kind: 'empty' })).toBe(false);
  });

  it('canClose: the saved screen (Trim another closes the clip too)', () => {
    expect(canClose(saved())).toBe(true);
  });

  it('dropOpens: everywhere except while a save runs', () => {
    expect(dropOpens({ kind: 'empty' })).toBe(true);
    expect(dropOpens({ kind: 'empty', error: 'x' })).toBe(true);
    expect(dropOpens(loading)).toBe(true);
    expect(dropOpens(trim())).toBe(true);
    expect(dropOpens(saved())).toBe(true);
    expect(dropOpens(saving())).toBe(false);
  });

  it('a drop the helper allows always reaches loading in the reducer', () => {
    for (const s of [{ kind: 'empty' } as AppState, loading, trim(), saved()]) {
      expect(dropOpens(s)).toBe(true);
      expect(reduce(s, { type: 'open', path: 'b.mp4' })).toEqual({ kind: 'loading', path: 'b.mp4' });
    }
  });
});

describe('cacheId', () => {
  it('fnv1a matches the published FNV-1a 32-bit vectors', () => {
    expect(fnv1a('')).toBe('811c9dc5');
    expect(fnv1a('a')).toBe('e40c292c');
    expect(fnv1a('foobar')).toBe('bf9cf968');
  });

  it('hashes path|size, so a different size gives a different id, and handles non-Latin paths', () => {
    const p = "C:\\Videos\\A Gentlemen's ملف\\clip.mp4";
    expect(cacheId(p, 1)).toBe(fnv1a(`${p}|1`));
    expect(cacheId(p, 1)).not.toBe(cacheId(p, 2));
  });
});
