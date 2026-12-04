import './styles.css';
import {
  cacheId, canClose, dropOpens, reduce, type Action, type AppState, type SaveMode, type Trim,
} from './app/state';
import { finishSaveBeforeClose } from './app/closing';
import { cachedEncoder, redetectEncoder, saveWithRedetect } from './app/encoderCache';
import { keyframePlan, ownedByAnother, type KeyframeTarget } from './app/session';
import { REVEAL_CAP_MS, revealWhenReady } from './app/startup';
import { DEFAULT_ACCENTS, loadAccents, loadMica } from './app/theme';
import type { H264Encoder } from './engine/encoders';
import { findStartKeyframe } from './engine/keyframes';
import { asMp4Path, outputPath, samePath } from './engine/naming';
import {
  makeProxy, makeThumbnails, needsProxy, proxyOnPlaybackError, THUMB_COUNT, tidyPreviewFiles,
} from './engine/preview';
import { probe } from './engine/probe';
import { runLossless, runSmall } from './engine/save';
import { EngineError, type EngineErrorCode } from './engine/types';
import {
  accentColors, copyFileToClipboard, deleteFile, dirWritable, fileSize, fileUrl, launchFile, onFileDrop,
  claimCache, onWindowClose, pathExists, pickSavePath, pickVideo, revealInFolder, setTitle, showWindow, supportsMica,
  tempDir, type AccentColors,
} from './platform/native';
import { tauriRunner } from './platform/tauriRunner';
import { fill, S } from './strings';
import { renderEmpty, renderLoading } from './ui/empty';
import { keepTabInside } from './ui/focus';
import { fileName, renderSaved } from './ui/saved';
import { TrimView } from './ui/trim';

const root = document.getElementById('app') as HTMLElement;
keepTabInside(root);

let state: AppState = { kind: 'empty' };
let encoder: H264Encoder | null | undefined; // undefined while detection runs
let preparing = false;
let focusChoose = false; // after closing a clip, focus "Choose a file"
let saveAbort: AbortController | null = null;
let saveRun: Promise<void> | null = null; // the running save(), which closing the window waits for
let trimView: TrimView | null = null;
let keyframe: { info: Trim['info']; startS: number; keyframeS: number } | null = null;
let keyframeTimer: number | undefined;
let keyframeAbort: AbortController | null = null; // the running keyframe ffprobe, killed when superseded or closed
let keyframePending: KeyframeTarget<Trim['info']> | null = null; // what the scheduled or running search is for
let keyframeFailed: KeyframeTarget<Trim['info']> | null = null; // the last search that failed; not retried as is

// ---------- theme ----------

const dark = matchMedia('(prefers-color-scheme: dark)');
let accents: AccentColors = DEFAULT_ACCENTS;

function applyTheme(): void {
  const theme = dark.matches ? 'dark' : 'light';
  const html = document.documentElement;
  html.dataset.theme = theme;
  html.style.setProperty('--accent', accents[theme]);
}

// ---------- encoder detection, cached per ffmpeg build ----------

const encoderReady: Promise<H264Encoder | null> = cachedEncoder(tauriRunner, localStorage).catch(() => null);

// ---------- state + rendering ----------

function dispatch(a: Action): void {
  const prev = state;
  state = reduce(state, a);
  if (state !== prev) {
    render();
    watchKeyframe();
  }
}

let mounted: { key: string; el: HTMLElement } | null = null;

function mount(key: string, make: () => HTMLElement): void {
  if (mounted?.key === key) return;
  mounted?.el.remove();
  mounted = { key, el: make() };
  root.append(mounted.el);
}

function unmount(): void {
  mounted?.el.remove();
  mounted = null;
}

let shownTitle = '';
function title(text: string): void {
  if (text === shownTitle) return;
  shownTitle = text;
  void setTitle(text).catch(() => {});
}

function sourcePath(s: AppState): string | null {
  switch (s.kind) {
    case 'empty': return null;
    case 'loading': return s.path;
    case 'trim': return s.info.path;
    case 'saved': return s.back.info.path;
  }
}

function trimOf(s: AppState): Trim | null {
  return s.kind === 'trim' ? s : s.kind === 'saved' ? s.back : null;
}

function render(): void {
  const src = sourcePath(state);
  title(src ? fill(S.titleWithFile, { name: fileName(src) }) : S.appName);

  // The trim view lives as long as its file is open, so the preview survives a trip to Saved and back.
  const t = trimOf(state);
  if (trimView && trimView.info !== t?.info) {
    trimView?.destroy();
    trimView = null;
  }

  switch (state.kind) {
    case 'empty': {
      const error = state.error;
      mount(`empty:${error ?? ''}`, () => renderEmpty({ error, onChoose: () => void choose(), focus: focusChoose }));
      focusChoose = false;
      break;
    }
    case 'loading':
      mount(`loading:${preparing}`, () => renderLoading({ preparing, onCancel: closeVideo }));
      break;
    case 'trim': {
      if (!trimView) {
        unmount();
        trimView = new TrimView(state, {
          url: fileUrl, dispatch, save: startSave, cancelSave: () => saveAbort?.abort(), close: closeVideo,
          previewFailed,
        });
        root.append(trimView.el);
      } else if (mounted) {
        unmount();
      }
      const reshown = trimView.el.hidden; // back from Saved
      trimView.el.hidden = false;
      const kf = keyframe && keyframe.info === state.info && keyframe.startS === state.start ? keyframe.keyframeS : null;
      trimView.update(state, { encoder, keyframeS: kf });
      if (reshown) trimView.restoreFocus();
      break;
    }
    case 'saved': {
      if (trimView) {
        trimView.pause();
        trimView.el.hidden = true;
      }
      const { outPath, bytes } = state;
      mount(`saved:${outPath}`, () => renderSaved({
        outPath, bytes,
        onCopy: () => copyFileToClipboard(outPath),
        onReveal: () => void revealInFolder(outPath).catch(() => {}),
        onAnother: closeVideo,
      }));
      break;
    }
  }
}

// ---------- clean-cut note: find the start keyframe 150 ms after the start handle stops ----------

function watchKeyframe(): void {
  if (state.kind !== 'trim') return;
  const { info, start } = state;
  const want = { info, startS: start };
  // Only a new start (or clip) restarts the search; other changes (end handle, sound, progress) leave it running,
  // and a start whose search failed is not searched again until the start or the clip changes.
  const plan = keyframePlan(want, keyframe, keyframePending, keyframeFailed);
  if (plan === 'keep') return;
  stopKeyframe();
  if (plan === 'stop') return;
  keyframeFailed = null;
  keyframePending = want;
  keyframeTimer = window.setTimeout(() => {
    const ac = new AbortController();
    keyframeAbort = ac;
    findStartKeyframe(tauriRunner, info, start, ac.signal).then((keyframeS) => {
      if (ac.signal.aborted) return; // an abandoned search must not overwrite a newer answer
      keyframe = { info, startS: start, keyframeS };
      if (state.kind === 'trim' && state.info === info && state.start === start) render();
    }).catch(() => {
      // A real failure (not a superseded or closed search) is remembered, so the next dispatch does not rerun it.
      if (!ac.signal.aborted) keyframeFailed = want;
    }).finally(() => {
      if (keyframeAbort === ac) {
        keyframeAbort = null;
        keyframePending = null;
      }
    });
  }, 150);
}

function stopKeyframe(): void {
  window.clearTimeout(keyframeTimer);
  keyframeAbort?.abort();
  keyframeAbort = null;
  keyframePending = null;
}

// ---------- opening a file ----------

const PROBE_ERRORS: Partial<Record<EngineErrorCode, string>> = {
  'no-video': S.noVideo, unreadable: S.unreadable, 'in-use': S.inUse,
};

const canPlay = (mime: string) => document.createElement('video').canPlayType(mime) !== '';

/**
 * Background work for the open clip: the preview copy and thumbnails in its cache folder. Closing or replacing the
 * clip aborts it (killing its ffmpeg runs), waits for those runs to stop, then deletes the cache files.
 * `key` is the cache folder's id (one folder per source file), claimed as soon as the probe succeeds.
 * `proxyTried` is set once a preview copy has been attempted for this clip, at open or after a playback error.
 */
interface Session {
  abort: AbortController; key: string | null; dir: string | null; tasks: Promise<unknown>[]; proxyTried: boolean;
}
let session: Session | null = null;
const TIDY_WAIT_MS = 3000;
/** Per cache folder: settles once every ended session's runs in it have stopped and its files are tidied. */
const tidying = new Map<string, Promise<unknown>>();

/** The one test every delete `s` makes in folder `key` goes through: has another open clip taken the folder? */
const folderTaken = (s: Session, key: string) => () => ownedByAnother(session, s, key);

function endSession(): void {
  stopKeyframe();
  const s = session;
  session = null;
  if (!s) return;
  s.abort.abort();
  const { key, dir } = s;
  // key and dir are set together, so a session without them never claimed a folder and has nothing to tidy.
  if (!key || !dir) return;
  // Each session tidies on its own, so one stuck process never keeps another session's files around. There is no
  // time limit: if the same file is reopened meanwhile, the open clip owns the folder again and nothing is deleted.
  // Best effort: a file the webview still holds stays until the next run overwrites it.
  const tidy = Promise.allSettled(s.tasks).then(() => tidyPreviewFiles(dir, deleteFile, folderTaken(s, key)));
  const all = Promise.allSettled([tidying.get(key), tidy]);
  tidying.set(key, all);
  void all.then(() => { if (tidying.get(key) === all) tidying.delete(key); });
}

async function openFile(path: string): Promise<void> {
  if (!dropOpens(state)) return;
  endSession();
  const mine: Session = { abort: new AbortController(), key: null, dir: null, tasks: [], proxyTried: false };
  session = mine;
  const live = () => session === mine;
  const { signal } = mine.abort;
  preparing = false;
  keyframe = null;
  keyframeFailed = null;
  dispatch({ type: 'open', path });
  try {
    const info = await probe(tauriRunner, path);
    if (!live()) return;
    const cacheSub = cacheId(path, info.sizeBytes);
    // claim_cache creates the folder and marks it in use by this Trimmy (so another Trimmy's start-up sweep of
    // stale caches leaves it alone). No preview or thumbnail is written to it before this session claims it below.
    const dir = await claimCache(cacheSub);
    if (!live()) return;
    // Claim the folder (key and dir together, so whoever ends this session can always tidy it) before anything is
    // written to it: from here on an earlier session's cleanup deletes nothing there, and ending this session
    // tidies the folder instead, including anything the earlier session's cleanup left behind.
    mine.key = cacheSub;
    mine.dir = dir;
    // Reopening the file just closed uses the same folder: give its killed ffmpeg runs a moment to stop so they
    // do not write over the new files, but never wait long on a process that will not die.
    const earlier = tidying.get(cacheSub);
    if (earlier) await Promise.race([earlier, new Promise((r) => window.setTimeout(r, TIDY_WAIT_MS))]);
    if (!live()) return;
    let previewPath = path;
    if (needsProxy(info, canPlay)) {
      mine.proxyTried = true;
      preparing = true;
      render();
      const enc = await encoderReady;
      if (!live()) return;
      // If the proxy fails or ffmpeg cannot start, fall back to the original: saving still works without a preview.
      const run = makeProxy(tauriRunner, info, dir, enc, signal);
      mine.tasks.push(run);
      const proxy = await run;
      if (!live()) return;
      if (proxy) previewPath = proxy;
    }
    preparing = false;
    dispatch({ type: 'loaded', info, previewPath });
    // temp_dir creates the folder (again, if it was cleaned up meanwhile); delete_file tidies a failed run, but only
    // while no reopened clip owns the folder (a run killed by closing can take a while to die).
    const thumbFs = { ensureDir: async () => { await tempDir(cacheSub); }, deleteFile, inUse: folderTaken(mine, cacheSub) };
    const thumbs = makeThumbnails(tauriRunner, info, dir, thumbFs, THUMB_COUNT, 4, signal);
    mine.tasks.push(thumbs);
    thumbs.then((t) => {
      if (live()) dispatch({ type: 'thumbsReady', thumbs: t });
    }).catch(() => {});
  } catch (e) {
    if (!live()) return;
    preparing = false;
    const code = e instanceof EngineError ? e.code : 'unreadable';
    dispatch({ type: 'failed', message: PROBE_ERRORS[code] ?? S.unreadable });
  }
}

/**
 * The webview said it could play the original (canPlayType), then failed on it: make the preview copy after all,
 * once per clip, as background work of the clip's session. A late error from a clip already closed or replaced, or
 * a proxy that finishes after that, is ignored.
 */
function previewFailed(info: Trim['info']): void {
  const mine = session;
  const t = trimOf(state);
  if (!mine || !mine.dir || !t || t.info !== info || !proxyOnPlaybackError(info, t.previewPath, mine.proxyTried)) return;
  mine.proxyTried = true;
  const dir = mine.dir;
  const live = () => session === mine && trimOf(state)?.info === info;
  dispatch({ type: 'preparingPreview', on: true });
  // makeProxy never rejects; on failure the original stays (saving works without a preview).
  const run = encoderReady.then((enc) => (live() ? makeProxy(tauriRunner, info, dir, enc, mine.abort.signal) : null));
  mine.tasks.push(run);
  void run.then((proxy) => {
    if (!live()) return;
    dispatch(proxy ? { type: 'previewReady', previewPath: proxy } : { type: 'preparingPreview', on: false });
  });
}

/** The X on the preview, Cancel while the preview is prepared, and Trim another: back to the empty screen. */
function closeVideo(): void {
  if (!canClose(state)) return;
  trimView?.pause();
  endSession();
  preparing = false;
  keyframe = null;
  keyframeFailed = null;
  focusChoose = true;
  dispatch({ type: 'reset' });
}

async function choose(): Promise<void> {
  const path = await pickVideo().catch(() => null);
  if (path && state.kind === 'empty') void openFile(path);
}

// ---------- saving ----------

const SAVE_ERRORS: Partial<Record<EngineErrorCode, string>> = {
  oversize: S.oversize, 'disk-full': S.diskFull, 'in-use': S.inUse, failed: S.saveFailed,
};

const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1);

/**
 * The Save dialog, for a folder Trimmy cannot write to. The name is made to end in .mp4; if that made it the name of
 * a file that already exists (which Windows did not ask about), the dialog opens again on that name, so Windows asks
 * before it is replaced. Null when the user cancels.
 */
async function askSavePath(suggested: string): Promise<string | null> {
  let shown = suggested;
  for (;;) {
    const picked = await pickSavePath(shown);
    if (!picked) return null;
    const out = asMp4Path(picked);
    if (out === picked || !(await pathExists(out))) return out;
    shown = out;
  }
}

/** Starts a save and remembers it, so closing the window can cancel it and wait for its clean-up. */
function startSave(mode: SaveMode): void {
  // A second start while saving must not replace saveRun, or closing the window would wait on the wrong save.
  if (state.kind !== 'trim' || state.saving || saveRun) return;
  const run = save(mode);
  saveRun = run;
  void run.finally(() => { if (saveRun === run) saveRun = null; });
}

async function save(mode: SaveMode): Promise<void> {
  if (state.kind !== 'trim' || state.saving) return;
  const s = state;
  if (mode === 'small' && !encoder) return;
  saveAbort = new AbortController();
  const { signal } = saveAbort;
  dispatch({ type: 'saveStarted', mode });
  try {
    let outPath: string | null = await outputPath(s.info.path, mode === 'full' ? 'trimmed' : 'small', pathExists);
    if (!(await dirWritable(dirOf(outPath)))) outPath = await askSavePath(outPath);
    if (!outPath || signal.aborted) {
      dispatch({ type: 'cancelSave' });
      return;
    }
    if (samePath(outPath, s.info.path)) {
      dispatch({ type: 'saveFailed', message: S.sameAsSource });
      return;
    }
    // A file picked in the Save dialog may already exist (the user chose to replace it): a failed or cancelled save
    // never deletes that one. When that cannot be checked, assume it exists.
    const outputExisted = await pathExists(outPath).catch(() => true);
    const common = {
      info: s.info, startS: s.start, endS: s.end, sound: s.sound, outPath, outputExisted, deleteFile, signal,
      onProgress: (f: number) => dispatch({ type: 'saveProgress', f }),
    };
    if (mode === 'full') {
      await runLossless(tauriRunner, common);
    } else {
      // A cached encoder that stopped working (new graphics card, driver removed) is detected again, and the save is
      // retried once with the encoder found instead.
      await saveWithRedetect({
        encoder: encoder as H264Encoder,
        save: (enc) => runSmall(tauriRunner, { ...common, encoder: enc, getSize: fileSize }),
        redetect: (failed) => redetectEncoder(tauriRunner, localStorage, failed),
        onEncoderChanged: (enc) => { encoder = enc; },
        signal,
      });
    }
    // The file is saved at this point. If its size cannot be read, still say so, just without the size.
    const bytes = await fileSize(outPath).catch(() => null);
    dispatch({ type: 'saveDone', outPath, bytes });
  } catch (e) {
    const code = e instanceof EngineError ? e.code : 'failed';
    if (code === 'cancelled') dispatch({ type: 'cancelSave' });
    else dispatch({ type: 'saveFailed', message: SAVE_ERRORS[code] ?? S.saveFailed });
  } finally {
    saveAbort = null;
  }
}

// ---------- keyboard ----------

document.addEventListener('keydown', (e) => {
  if (state.kind === 'saved' && e.key === 'Escape') {
    e.preventDefault();
    dispatch({ type: 'back' });
    return;
  }
  if (state.kind !== 'trim' || state.saving || e.ctrlKey || e.altKey || e.metaKey) return;
  const target = e.target as Element | null;
  if (e.key === ' ') {
    if (target?.closest('button')) return; // Space presses the focused button
    if (e.repeat) return;
    e.preventDefault();
    trimView?.togglePlay();
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const step = e.shiftKey ? 1 : 1 / (state.info.video.fps || 30);
    trimView?.pause();
    dispatch({ type: 'nudge', deltaS: e.key === 'ArrowLeft' ? -step : step });
    const t = state as Trim;
    trimView?.seek(t.lastHandle === 'start' ? t.start : t.end);
  }
});

// ---------- startup ----------

async function start(): Promise<void> {
  // Neither rejects: a failure keeps the default accent and the opaque background.
  const themed = [
    loadAccents(accentColors).then((a) => { accents = a; applyTheme(); }),
    loadMica(supportsMica).then((m) => { document.documentElement.classList.toggle('mica', m); }),
  ];
  try {
    applyTheme();
    dark.addEventListener('change', applyTheme);
    render();
  } finally {
    // The window starts hidden so no white frame shows first; show it now, even if the first render threw.
    void revealWhenReady(themed, showWindow, REVEAL_CAP_MS);
  }

  void encoderReady.then((enc) => { encoder = enc; render(); });
  // Closing the window during a save cancels it and waits (5 s at most) for it to delete its half-written file.
  void onWindowClose(() => finishSaveBeforeClose(
    saveAbort && saveRun ? { abort: () => saveAbort?.abort(), done: saveRun } : null,
  )).catch(() => {});
  // A drop opens the file from any screen, replacing the open clip, except while a save runs.
  void onFileDrop((path) => { if (dropOpens(state)) void openFile(path); });

  const path = await launchFile().catch(() => null);
  if (path) void openFile(path);
}

void start();
