import type { Action, SaveMode, Trim } from '../app/state';
import { timeAt } from '../app/trimbar';
import type { H264Encoder } from '../engine/encoders';
import { formatClock, formatSeconds, formatSize } from '../engine/format';
import { estimateLosslessBytes, estimateLosslessSeconds } from '../engine/lossless';
import { THUMB_COUNT } from '../engine/preview';
import { estimateSmallSeconds, planSmall } from '../engine/sizing';
import type { MediaInfo } from '../engine/types';
import { fill, S } from '../strings';
import { h, icon, withStrong } from './dom';
import { pointerFocus, watchPointerFocus } from './focus';

const HANDLE_W = 14; // px, matches .handle and the .track inset in styles.css

// ---- trim bar geometry (pure) ----
// The handles sit outside the selection, so the track (the strip that maps to the clip's time) is inset by one
// handle width at each end of the bar. At start 0 and end = duration the handles then lie inside the bar.

/** Box of a horizontal span, as from getBoundingClientRect(). */
export interface Span { left: number; width: number }

/** The track inside a bar `bar` wide. */
export function trackOf(bar: Span): Span {
  return { left: bar.left + HANDLE_W, width: Math.max(0, bar.width - 2 * HANDLE_W) };
}

/** Pixel x of time `t` on the track. */
export function trackX(track: Span, t: number, durationS: number): number {
  return track.left + (durationS > 0 ? (t / durationS) * track.width : 0);
}

/**
 * Time under pointer x on the track, clamped to the clip. `grab` is how far from the value's position the handle
 * was first grabbed, so dragging keeps that point under the pointer instead of jumping the edge to it.
 */
export function timeAtPointer(track: Span, clientX: number, durationS: number, grab = 0): number {
  return timeAt(clientX - grab - track.left, track.width, durationS);
}

// ---- button lines (pure) ----

/** "N seconds" for a time estimate, never below "1 second". */
export function takesAbout(secs: number): string {
  const n = Number.isFinite(secs) ? Math.max(1, Math.round(secs)) : 1;
  return n === 1 ? S.secondsOne : fill(S.secondsMany, { n });
}

export function fullLine(info: MediaInfo, startS: number, endS: number): string {
  const bytes = estimateLosslessBytes(info, startS, endS);
  return fill(S.saveFullSub, { size: formatSize(bytes), time: takesAbout(estimateLosslessSeconds(bytes)) });
}

/** The clean-cut note, only when the keyframe is more than 0.5 s before the handle. */
export function earlierLine(handleS: number, keyframeS: number | null): string | null {
  if (keyframeS === null) return null;
  const gap = handleS - keyframeS;
  return gap > 0.5 ? fill(S.startsEarlier, { d: gap.toFixed(1) }) : null;
}

/** The small button's line and whether it can be pressed. `encoder` is undefined while detection runs. */
export function smallLine(
  info: MediaInfo, startS: number, endS: number, sound: boolean, encoder: H264Encoder | null | undefined,
): { enabled: boolean; text: string } {
  if (encoder === undefined) return { enabled: false, text: '' };
  if (encoder === null) return { enabled: false, text: S.noSmall };
  const durationS = endS - startS;
  const r = planSmall(info, durationS, sound && info.audio.length > 0);
  if (!r.ok) return { enabled: false, text: fill(S.tooLong, { 'm:ss': formatClock(r.maxDurationS, false) }) };
  return {
    enabled: true,
    text: fill(S.saveSmallSub, {
      res: r.plan.height, fps: Math.round(r.plan.fps), time: takesAbout(estimateSmallSeconds(durationS, encoder)),
    }),
  };
}

// ---- view ----

const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg>';
const CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

export interface TrimDeps {
  url: (path: string) => string;
  dispatch: (a: Action) => void;
  save: (mode: SaveMode) => void;
  cancelSave: () => void;
  /** Closes this clip and goes back to the empty screen (the X on the preview). */
  close: () => void;
  /** The preview of `info` failed to load or play (a media 'error' event). */
  previewFailed: (info: MediaInfo) => void;
}

/** Things the view shows that are not in the app state. */
export interface TrimExtras {
  encoder: H264Encoder | null | undefined;
  /** Keyframe a full-quality save of the current start would begin at, once known. */
  keyframeS: number | null;
}

interface Slot {
  wrap: HTMLElement; button: HTMLButtonElement; sub: HTMLElement; note: HTMLElement;
  progress: HTMLElement; meter: HTMLElement; fill: HTMLElement; cancel: HTMLButtonElement;
  /** The progress card's title: the button's title, or S.starting until the first progress arrives. */
  head: HTMLElement; title: string; pulse: Animation | null;
}

const pct = (t: number, d: number) => `${(d > 0 ? (t / d) * 100 : 0).toFixed(4)}%`;

export class TrimView {
  readonly el: HTMLElement;
  private s: Trim;
  private readonly video: HTMLVideoElement;
  private readonly videoBox: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly preparing: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly strip: HTMLElement;
  private readonly cutL: HTMLElement;
  private readonly cutR: HTMLElement;
  private readonly keep: HTMLElement;
  private readonly hStart: HTMLElement;
  private readonly hEnd: HTMLElement;
  private readonly playhead: HTMLElement;
  private readonly times: HTMLElement;
  private readonly tStart: HTMLElement;
  private readonly tKeep: HTMLElement;
  private readonly tEnd: HTMLElement;
  private readonly row: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly slots: Record<SaveMode, Slot>;
  private readonly error: HTMLElement;
  private shownThumbs: string[] | null = null;
  private shownPreview: string;
  private pendingSeek: number | null = null;
  private playGen = 0;
  private savingMode: SaveMode | undefined;
  private lastSaved: SaveMode | undefined;

  constructor(s: Trim, private readonly deps: TrimDeps) {
    this.s = s;
    this.video = h('video', { preload: 'auto', disablepictureinpicture: '', playsinline: '' });
    this.video.src = deps.url(s.previewPath);
    this.shownPreview = s.previewPath;
    this.closeBtn = h('button', { class: 'close', type: 'button', title: S.closeVideo, 'aria-label': S.closeVideo },
      icon(CLOSE));
    this.preparing = h('div', { class: 'preparing', role: 'status' }, S.preparingPreview);
    this.preparing.hidden = true;
    this.videoBox = h('div', { class: 'video' }, this.video, this.preparing, this.closeBtn);

    this.strip = h('div', { class: 'strip' });
    this.cutL = h('div', { class: 'cutaway' });
    this.cutR = h('div', { class: 'cutaway' });
    this.keep = h('div', { class: 'keep' });
    this.hStart = h('div', { class: 'handle l', role: 'slider', tabindex: '0', 'aria-label': S.start });
    this.hEnd = h('div', { class: 'handle r', role: 'slider', tabindex: '0', 'aria-label': S.end });
    this.playhead = h('div', { class: 'playhead' });
    // Positions inside the track are percentages of the clip; the track is inset by a handle width (trackOf).
    const track = h('div', { class: 'track' },
      this.strip, this.cutL, this.cutR, this.keep, this.hStart, this.hEnd, this.playhead);
    this.bar = h('div', { class: 'trim', 'aria-label': S.trimBar }, track);

    this.tStart = h('span');
    this.tKeep = h('span');
    this.tEnd = h('span');
    this.times = h('div', { class: 'times' }, this.tStart, this.tKeep, this.tEnd);

    this.playBtn = h('button', { class: 'btn', type: 'button' }, icon(PLAY), S.playSelection);
    this.soundBtn = h('button', { class: 'toggle', type: 'button', role: 'switch' },
      h('span', { class: 'sw', 'aria-hidden': 'true' }), S.sound);
    this.row = h('div', { class: 'row' }, this.playBtn, this.soundBtn);

    this.slots = { full: this.slot('full', S.saveFull, true), small: this.slot('small', S.saveSmall, false) };
    this.error = h('div', { class: 'error', role: 'alert' });

    this.el = h('div', { class: 'view trim-view' },
      this.videoBox, this.bar, this.times, this.row,
      h('div', { class: 'saves' }, this.slots.full.wrap, this.slots.small.wrap),
      this.error);

    this.wire();
  }

  private slot(mode: SaveMode, title: string, accent: boolean): Slot {
    const sub = h('span', { class: 's' });
    const note = h('span', { class: 's note' });
    const button = h('button', { class: `btn save${accent ? ' accent' : ''}`, type: 'button' },
      h('span', { class: 't' }, title), sub, note);
    button.addEventListener('click', () => this.deps.save(mode));
    const fillEl = h('i');
    const meter = h('div', {
      class: 'meter', role: 'progressbar', 'aria-label': title, 'aria-valuemin': '0', 'aria-valuemax': '100',
    }, fillEl);
    const cancel = h('button', { class: 'link', type: 'button' }, S.cancel);
    cancel.addEventListener('click', () => this.deps.cancelSave());
    // The button and its progress card share one grid cell and swap with visibility (`off`), so the slot keeps the
    // height of the taller one and nothing below or above it moves when a save starts or ends.
    const head = h('span', { class: 't' }, title);
    const progress = h('div', { class: `save progress off${accent ? ' accent' : ''}` },
      h('span', { class: 'head' }, head, cancel), meter);
    const wrap = h('div', { class: 'slot' }, button, progress);
    return { wrap, button, sub, note, progress, meter, fill: fillEl, cancel, head, title, pulse: null };
  }

  /**
   * Until a save reports progress (the engine never reports 0) its card says "Starting…" and the empty meter
   * pulses, so a slow start (the GPU compiling its code after a driver update, say) never looks frozen.
   */
  private showStarting(sl: Slot, starting: boolean): void {
    sl.head.textContent = starting ? S.starting : sl.title;
    if (starting) {
      sl.meter.removeAttribute('aria-valuenow');
      sl.meter.setAttribute('aria-valuetext', S.starting);
    } else {
      sl.meter.removeAttribute('aria-valuetext');
    }
    if (starting && !sl.pulse && typeof sl.meter.animate === 'function'
      && !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      sl.pulse = sl.meter.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }],
        { duration: 1400, iterations: Infinity, easing: 'ease-in-out' });
    } else if (!starting && sl.pulse) {
      sl.pulse.cancel();
      sl.pulse = null;
    }
  }

  get info(): Trim['info'] {
    return this.s.info;
  }

  private wire(): void {
    const v = this.video;
    v.addEventListener('click', () => this.togglePlay());
    v.addEventListener('seeked', () => {
      if (this.pendingSeek === null) return;
      const t = this.pendingSeek;
      this.pendingSeek = null;
      v.currentTime = t;
    });
    v.addEventListener('timeupdate', () => {
      if (!v.paused && v.currentTime >= this.s.end) this.stopAtEnd();
      else if (v.paused) this.drawPlayhead(this.pendingSeek ?? v.currentTime);
    });
    v.addEventListener('play', () => this.playBtn.firstElementChild?.replaceWith(icon(PAUSE)));
    v.addEventListener('pause', () => this.playBtn.firstElementChild?.replaceWith(icon(PLAY)));
    // main.ts decides whether this is worth a proxy, and ignores it once the clip is closed.
    v.addEventListener('error', () => this.deps.previewFailed(this.s.info));

    this.closeBtn.addEventListener('click', () => {
      this.pause();
      this.deps.close();
    });
    this.playBtn.addEventListener('click', () => this.togglePlay());
    this.soundBtn.addEventListener('click', () => this.deps.dispatch({ type: 'toggleSound' }));

    this.bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      v.pause();
      this.seek(timeAtPointer(this.trackSpan(), e.clientX, this.s.info.durationS));
    });
    this.dragHandle(this.hStart, 'start');
    this.dragHandle(this.hEnd, 'end');
  }

  /** The track's box on screen: the part of the bar that maps to the clip's time. */
  private trackSpan(): Span {
    const r = this.bar.getBoundingClientRect();
    return trackOf({ left: r.left, width: r.width });
  }

  private dragHandle(el: HTMLElement, which: 'start' | 'end'): void {
    const value = () => (which === 'start' ? this.s.start : this.s.end);
    // Focusing a handle makes it the one the arrow keys move.
    el.addEventListener('focus', () => {
      this.deps.dispatch(which === 'start' ? { type: 'setStart', t: this.s.start } : { type: 'setEnd', t: this.s.end });
    });
    watchPointerFocus(el);
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      // A mouse press focuses the handle without the keyboard focus ring.
      pointerFocus(el);
      this.video.pause();
      const track = this.trackSpan();
      const dur = this.s.info.durationS;
      // Keep the grab point under the pointer instead of jumping the edge to it.
      const grab = e.clientX - trackX(track, value(), dur);
      this.seek(value());
      const move = (ev: PointerEvent) => {
        const t = timeAtPointer(track, ev.clientX, dur, grab);
        this.deps.dispatch(which === 'start' ? { type: 'setStart', t } : { type: 'setEnd', t });
        this.seek(value());
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }

  /** Moves the preview to `t`, coalescing seeks that arrive while one is still running. */
  seek(t: number): void {
    this.drawPlayhead(t);
    if (this.video.seeking) this.pendingSeek = t;
    else this.video.currentTime = t;
  }

  /** Plays only [start, end), or pauses if playing. */
  togglePlay(): void {
    const v = this.video;
    if (!v.paused) {
      v.pause();
      return;
    }
    const { start, end } = this.s;
    this.pendingSeek = null;
    if (v.currentTime < start || v.currentTime >= end - 0.001) v.currentTime = start;
    const gen = ++this.playGen;
    void v.play().then(() => {
      const tick: VideoFrameRequestCallback = (_now, meta) => {
        if (gen !== this.playGen || v.paused) return;
        if (meta.mediaTime >= this.s.end) {
          this.stopAtEnd();
          return;
        }
        this.drawPlayhead(meta.mediaTime);
        v.requestVideoFrameCallback(tick);
      };
      v.requestVideoFrameCallback(tick);
    }).catch(() => {});
  }

  private stopAtEnd(): void {
    this.playGen++;
    this.video.pause();
    this.video.currentTime = this.s.end;
    this.drawPlayhead(this.s.end);
  }

  pause(): void {
    this.video.pause();
  }

  private drawPlayhead(t: number): void {
    this.playhead.style.left = pct(t, this.s.info.durationS);
  }

  update(s: Trim, x: TrimExtras): void {
    this.s = s;
    const { info, start, end } = s;
    const dur = info.durationS;

    if (s.previewPath !== this.shownPreview) {
      // The proxy that replaces an original the webview could not play: show it at the handle last moved.
      this.shownPreview = s.previewPath;
      this.playGen++;
      this.pendingSeek = null;
      this.video.src = this.deps.url(s.previewPath);
      this.seek(s.lastHandle === 'start' ? start : end);
    }

    this.cutL.style.left = '0';
    this.cutL.style.width = pct(start, dur);
    this.cutR.style.left = pct(end, dur);
    this.cutR.style.right = '0';
    this.keep.style.left = pct(start, dur);
    this.keep.style.width = pct(end - start, dur);
    this.hStart.style.left = `calc(${pct(start, dur)} - ${HANDLE_W}px)`;
    this.hEnd.style.left = pct(end, dur);
    this.setSlider(this.hStart, start, 0, dur);
    this.setSlider(this.hEnd, end, 0, dur);

    this.tStart.replaceChildren(`${S.start} `, h('strong', {}, formatClock(start, true)));
    this.tKeep.replaceChildren(withStrong(S.keeping, 'len', formatSeconds(end - start), { total: formatClock(dur, false) }));
    this.tEnd.replaceChildren(`${S.end} `, h('strong', {}, formatClock(end, true)));

    if (s.thumbs !== this.shownThumbs) {
      this.shownThumbs = s.thumbs;
      this.strip.classList.toggle('plain', s.thumbs.length === 0);
      this.strip.replaceChildren(...s.thumbs.slice(0, THUMB_COUNT).map((p) =>
        h('img', { src: this.deps.url(p), alt: '', draggable: 'false', decoding: 'async' })));
    }

    this.soundBtn.setAttribute('aria-checked', String(s.sound));
    // A clip with no audio track: the toggle stays off and cannot be pressed, and says why.
    const silent = info.audio.length === 0;
    this.soundBtn.disabled = silent;
    if (silent) {
      this.soundBtn.title = S.noSound;
      this.soundBtn.setAttribute('aria-description', S.noSound);
    } else {
      this.soundBtn.removeAttribute('title');
      this.soundBtn.removeAttribute('aria-description');
    }
    this.video.muted = !s.sound;
    this.preparing.hidden = !s.preparing;

    const full = this.slots.full;
    full.sub.textContent = fullLine(info, start, end);
    const note = earlierLine(start, x.keyframeS);
    full.note.textContent = note ?? '';
    full.note.hidden = note === null;

    const small = this.slots.small;
    const sl = smallLine(info, start, end, s.sound, x.encoder);
    small.sub.textContent = sl.text || ' ';
    small.button.disabled = !sl.enabled;
    small.note.hidden = true;

    this.closeBtn.disabled = s.saving !== undefined;

    this.error.textContent = s.error ?? '';
    this.error.hidden = !s.error;

    this.showSaving(s.saving);
  }

  private setSlider(el: HTMLElement, t: number, min: number, max: number): void {
    el.setAttribute('aria-valuemin', String(min));
    el.setAttribute('aria-valuemax', max.toFixed(3));
    el.setAttribute('aria-valuenow', t.toFixed(3));
    el.setAttribute('aria-valuetext', formatClock(t, true));
  }

  private showSaving(saving: Trim['saving']): void {
    const mode = saving?.mode;
    const started = mode !== undefined && this.savingMode === undefined;
    const ended = mode === undefined && this.savingMode !== undefined;
    const endedMode = this.savingMode;
    this.savingMode = mode;

    for (const m of ['full', 'small'] as const) {
      const sl = this.slots[m];
      const active = m === mode;
      sl.button.classList.toggle('off', active);
      sl.progress.classList.toggle('off', !active);
      sl.wrap.inert = mode !== undefined && !active;
      if (active && saving) {
        const starting = !(saving.progress > 0);
        const p = Math.round(Math.min(1, Math.max(0, saving.progress)) * 100);
        sl.fill.style.width = `${p}%`;
        if (!starting) sl.meter.setAttribute('aria-valuenow', String(p));
        this.showStarting(sl, starting);
      } else {
        this.showStarting(sl, false);
      }
    }
    for (const el of [this.videoBox, this.bar, this.times, this.row]) el.inert = mode !== undefined;

    if (started && mode) {
      this.video.pause();
      this.slots[mode].cancel.focus({ preventScroll: true });
    }
    if (ended && endedMode) {
      this.lastSaved = endedMode;
      this.slots[endedMode].button.focus({ preventScroll: true });
    }
  }

  /**
   * Puts keyboard focus back after the view is shown again (Saved, then Esc): on the save button that was
   * used, or the start handle if none was. Call after update() so a disabled button is not chosen.
   */
  restoreFocus(): void {
    const b = this.lastSaved && this.slots[this.lastSaved].button;
    const target = b && !b.disabled && !b.classList.contains('off') ? b : this.hStart;
    target.focus({ preventScroll: true });
  }

  destroy(): void {
    this.playGen++;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.el.remove();
  }
}
