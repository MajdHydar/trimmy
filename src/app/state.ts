import type { MediaInfo } from '../engine/types';
import { clampEnd, clampStart } from './trimbar';

export type SaveMode = 'full' | 'small';

export type Trim = {
  kind: 'trim'; info: MediaInfo; previewPath: string; thumbs: string[]; start: number; end: number;
  /** Always false for a clip with no audio track, which has no sound to keep. */
  sound: boolean; lastHandle: 'start' | 'end'; error?: string;
  saving?: { mode: SaveMode; progress: number };
  /** A preview copy is being made because the original would not play after all. */
  preparing?: boolean;
};

export type AppState =
  | { kind: 'empty'; error?: string }
  | { kind: 'loading'; path: string }
  | Trim
  /** `bytes` is null when the saved file's size could not be read. */
  | { kind: 'saved'; outPath: string; bytes: number | null; back: Trim };

export type Action =
  | { type: 'open'; path: string }
  | { type: 'loaded'; info: MediaInfo; previewPath: string }
  | { type: 'thumbsReady'; thumbs: string[] }
  /** The original would not play after all: a preview copy is being made (on), or could not be made (off). */
  | { type: 'preparingPreview'; on: boolean }
  /** The original would not play after all: the preview copy made in its place. */
  | { type: 'previewReady'; previewPath: string }
  | { type: 'failed'; message: string }
  | { type: 'setStart'; t: number }
  | { type: 'setEnd'; t: number }
  | { type: 'nudge'; deltaS: number }
  | { type: 'toggleSound' }
  | { type: 'saveStarted'; mode: SaveMode }
  | { type: 'saveProgress'; f: number }
  | { type: 'saveDone'; outPath: string; bytes: number | null }
  | { type: 'saveFailed'; message: string }
  | { type: 'cancelSave' }
  | { type: 'back' }
  | { type: 'reset' };

/** The trim state with no save running and no error showing. */
function idle(s: Trim): Trim {
  const { saving: _saving, error: _error, ...rest } = s;
  return rest;
}

function setStart(s: Trim, t: number): Trim {
  return { ...s, start: clampStart(t, s.end), lastHandle: 'start' };
}

function setEnd(s: Trim, t: number): Trim {
  return { ...s, end: clampEnd(t, s.start, s.info.durationS), lastHandle: 'end' };
}

/** Background preview work, which goes on during a save and on Saved too. */
function previewWork(s: Trim, a: Action): Trim | null {
  switch (a.type) {
    case 'thumbsReady': return { ...s, thumbs: a.thumbs };
    case 'preparingPreview': {
      const { preparing: _preparing, ...rest } = s;
      return a.on ? { ...rest, preparing: true } : rest;
    }
    case 'previewReady': {
      const { preparing: _preparing, ...rest } = s;
      return { ...rest, previewPath: a.previewPath };
    }
    default: return null;
  }
}

function reduceTrim(s: Trim, a: Action): Trim | AppState {
  const bg = previewWork(s, a);
  if (bg) return bg;
  // While a save runs only its own progress and outcome change the state.
  if (s.saving) {
    switch (a.type) {
      case 'saveProgress': return { ...s, saving: { ...s.saving, progress: a.f } };
      case 'saveDone': return { kind: 'saved', outPath: a.outPath, bytes: a.bytes, back: idle(s) };
      case 'saveFailed': return { ...idle(s), error: a.message };
      case 'cancelSave': return idle(s);
      case 'reset': return { kind: 'empty' };
      default: return s;
    }
  }
  switch (a.type) {
    case 'setStart': return setStart(s, a.t);
    case 'setEnd': return setEnd(s, a.t);
    case 'nudge': return s.lastHandle === 'start' ? setStart(s, s.start + a.deltaS) : setEnd(s, s.end + a.deltaS);
    // A clip with no audio track has no sound to turn on.
    case 'toggleSound': return s.info.audio.length > 0 ? { ...s, sound: !s.sound } : s;
    case 'saveStarted': return { ...idle(s), saving: { mode: a.mode, progress: 0 } };
    case 'open': return { kind: 'loading', path: a.path };
    case 'reset': return { kind: 'empty' };
    default: return s;
  }
}

export function reduce(state: AppState, action: Action): AppState {
  switch (state.kind) {
    case 'empty':
      return action.type === 'open' ? { kind: 'loading', path: action.path } : state;
    case 'loading':
      switch (action.type) {
        case 'loaded':
          return {
            kind: 'trim', info: action.info, previewPath: action.previewPath, thumbs: [],
            start: 0, end: action.info.durationS, sound: action.info.audio.length > 0, lastHandle: 'start',
          };
        case 'failed': return { kind: 'empty', error: action.message };
        case 'open': return { kind: 'loading', path: action.path };
        case 'reset': return { kind: 'empty' };
        default: return state;
      }
    case 'trim':
      return reduceTrim(state, action);
    case 'saved': {
      const back = previewWork(state.back, action);
      if (back) return { ...state, back };
      switch (action.type) {
        case 'back': return state.back;
        case 'open': return { kind: 'loading', path: action.path };
        case 'reset': return { kind: 'empty' };
        default: return state;
      }
    }
  }
}

/** A save is running: the clip cannot be closed or replaced until it ends or is cancelled. */
const saving = (s: AppState) => s.kind === 'trim' && s.saving !== undefined;

/** Whether there is an open (or opening) clip that can be closed now, back to the empty screen. */
export function canClose(s: AppState): boolean {
  return s.kind !== 'empty' && !saving(s);
}

/** Whether a dropped file opens now, replacing whatever clip is open. Drops during a save are ignored. */
export function dropOpens(s: AppState): boolean {
  return !saving(s);
}

/** 32-bit FNV-1a of the UTF-8 bytes of `text`, as 8 hex digits. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text)) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Folder name under the temp dir for one source file's preview and thumbnails. */
export const cacheId = (path: string, sizeBytes: number) => fnv1a(`${path}|${sizeBytes}`);
