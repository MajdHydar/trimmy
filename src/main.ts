import './styles.css';
import { cacheId, reduce, type Action, type AppState, type SaveMode, type Trim } from './app/state';
import { detectEncoder, ENCODER_ORDER, type H264Encoder } from './engine/encoders';
import { findStartKeyframe } from './engine/keyframes';
import { outputPath } from './engine/naming';
import { makeThumbnails, needsProxy, proxyArgs } from './engine/preview';
import { probe } from './engine/probe';
import { runLossless, runSmall } from './engine/save';
import { EngineError, type EngineErrorCode } from './engine/types';
import {
  accentColors, copyFileToClipboard, deleteFile, dirWritable, fileSize, fileUrl, launchFile, onFileDrop,
  pathExists, pickSavePath, pickVideo, revealInFolder, setTitle, supportsMica, tempDir, type AccentColors,
} from './platform/native';
import { tauriRunner } from './platform/tauriRunner';
import { fill, S } from './strings';
import { renderEmpty, renderLoading } from './ui/empty';
import { fileName, renderSaved } from './ui/saved';
import { TrimView } from './ui/trim';

const root = document.getElementById('app') as HTMLElement;

let state: AppState = { kind: 'empty' };
let encoder: H264Encoder | null | undefined; // undefined while detection runs
let preparing = false;
let loadToken = 0;
let loadAbort: AbortController | null = null;
let saveAbort: AbortController | null = null;
let trimView: TrimView | null = null;
let keyframe: { info: Trim['info']; startS: number; keyframeS: number } | null = null;
let keyframeTimer: number | undefined;

// ---------- theme ----------

const dark = matchMedia('(prefers-color-scheme: dark)');
let accents: AccentColors = { dark: '#60CDFF', light: '#005FB8' };

function applyTheme(): void {
  const theme = dark.matches ? 'dark' : 'light';
  const html = document.documentElement;
  html.dataset.theme = theme;
  html.style.setProperty('--accent', accents[theme]);
}

// ---------- encoder detection, cached per ffmpeg build ----------

async function detectCachedEncoder(): Promise<H264Encoder | null> {
  const r = await tauriRunner.run('ffmpeg', ['-version']);
  const key = `enc:${r.stdout.split(/\r?\n/)[0] ?? ''}`;
  const cached = localStorage.getItem(key);
  if (cached === 'null') return null;
  if (cached && (ENCODER_ORDER as string[]).includes(cached)) return cached as H264Encoder;
  const found = await detectEncoder(tauriRunner);
  localStorage.setItem(key, found ?? 'null');
  return found;
}

const encoderReady: Promise<H264Encoder | null> = detectCachedEncoder().catch(() => null);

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
      mount(`empty:${error ?? ''}`, () => renderEmpty({ error, onChoose: () => void choose() }));
      break;
    }
    case 'loading':
      mount(`loading:${preparing}`, () => renderLoading({ preparing, onCancel: cancelLoad }));
      break;
    case 'trim': {
      if (!trimView) {
        unmount();
        trimView = new TrimView(state, {
          url: fileUrl, dispatch, save: (m) => void save(m), cancelSave: () => saveAbort?.abort(),
        });
        root.append(trimView.el);
      } else if (mounted) {
        unmount();
      }
      trimView.el.hidden = false;
      const kf = keyframe && keyframe.info === state.info && keyframe.startS === state.start ? keyframe.keyframeS : null;
      trimView.update(state, { encoder, keyframeS: kf });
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
        onAnother: () => dispatch({ type: 'reset' }),
      }));
      break;
    }
  }
}

// ---------- clean-cut note: find the start keyframe 150 ms after the start handle stops ----------

function watchKeyframe(): void {
  if (state.kind !== 'trim') return;
  const { info, start } = state;
  if (keyframe?.info === info && keyframe.startS === start) return;
  window.clearTimeout(keyframeTimer);
  keyframeTimer = window.setTimeout(() => {
    findStartKeyframe(tauriRunner, info, start).then((keyframeS) => {
      keyframe = { info, startS: start, keyframeS };
      if (state.kind === 'trim' && state.info === info && state.start === start) render();
    }).catch(() => {});
  }, 150);
}

// ---------- opening a file ----------

const PROBE_ERRORS: Partial<Record<EngineErrorCode, string>> = { 'no-video': S.noVideo, unreadable: S.unreadable };

const canPlay = (mime: string) => document.createElement('video').canPlayType(mime) !== '';

async function openFile(path: string): Promise<void> {
  const token = ++loadToken;
  const live = () => token === loadToken;
  loadAbort?.abort();
  loadAbort = new AbortController();
  const { signal } = loadAbort;
  preparing = false;
  keyframe = null;
  dispatch({ type: 'open', path });
  try {
    const info = await probe(tauriRunner, path);
    if (!live()) return;
    const dir = await tempDir(cacheId(path, info.sizeBytes));
    let previewPath = path;
    if (needsProxy(info, canPlay)) {
      preparing = true;
      render();
      const enc = await encoderReady;
      const { args, outPath } = proxyArgs(info, `${dir}\\preview`, enc);
      const r = await tauriRunner.run('ffmpeg', args, { signal });
      if (!live()) return;
      // If the proxy fails, fall back to the original: saving still works without a preview.
      if (r.code === 0) previewPath = outPath;
    }
    preparing = false;
    dispatch({ type: 'loaded', info, previewPath });
    makeThumbnails(tauriRunner, info, dir).then((thumbs) => {
      if (live()) dispatch({ type: 'thumbsReady', thumbs });
    }).catch(() => {});
  } catch (e) {
    if (!live()) return;
    preparing = false;
    const code = e instanceof EngineError ? e.code : 'unreadable';
    dispatch({ type: 'failed', message: PROBE_ERRORS[code] ?? S.unreadable });
  }
}

function cancelLoad(): void {
  loadToken++;
  loadAbort?.abort();
  preparing = false;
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

async function save(mode: SaveMode): Promise<void> {
  if (state.kind !== 'trim' || state.saving) return;
  const s = state;
  if (mode === 'small' && !encoder) return;
  saveAbort = new AbortController();
  const { signal } = saveAbort;
  dispatch({ type: 'saveStarted', mode });
  try {
    let outPath: string | null = await outputPath(s.info.path, mode === 'full' ? 'trimmed' : 'small', pathExists);
    if (!(await dirWritable(dirOf(outPath)))) outPath = await pickSavePath(outPath);
    if (!outPath || signal.aborted) {
      dispatch({ type: 'cancelSave' });
      return;
    }
    const common = {
      info: s.info, startS: s.start, endS: s.end, sound: s.sound, outPath, deleteFile, signal,
      onProgress: (f: number) => dispatch({ type: 'saveProgress', f }),
    };
    if (mode === 'full') await runLossless(tauriRunner, common);
    else await runSmall(tauriRunner, { ...common, encoder: encoder as H264Encoder, getSize: fileSize });
    dispatch({ type: 'saveDone', outPath, bytes: await fileSize(outPath) });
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
  applyTheme();
  dark.addEventListener('change', applyTheme);
  render();

  void accentColors().then((a) => { accents = a; applyTheme(); }).catch(() => {});
  void supportsMica().then((m) => document.documentElement.classList.toggle('mica', m)).catch(() => {});
  void encoderReady.then((enc) => { encoder = enc; render(); });
  void onFileDrop((path) => { if (state.kind === 'empty') void openFile(path); });

  const path = await launchFile().catch(() => null);
  if (path) void openFile(path);
}

void start();
