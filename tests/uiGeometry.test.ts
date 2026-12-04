import { describe, expect, it } from 'vitest';
import { wrapTarget } from '../src/ui/focus';
import { timeAtPointer, trackOf, trackX } from '../src/ui/trim';

const HANDLE_W = 14;

describe('trim bar track (handles inside the bar at both ends)', () => {
  // A 940 px bar starting 20 px from the window edge, like the 980 px window.
  const bar = { left: 20, width: 940 };
  const track = trackOf(bar);
  const dur = 90;

  it('is the bar inset by one handle width at each end', () => {
    expect(track).toEqual({ left: 34, width: 912 });
    expect(trackOf({ left: 0, width: 10 })).toEqual({ left: HANDLE_W, width: 0 });
  });

  it('with no trim, the start handle begins at the bar\'s left edge and the end handle ends at its right edge', () => {
    const startHandleLeft = trackX(track, 0, dur) - HANDLE_W;
    const endHandleRight = trackX(track, dur, dur) + HANDLE_W;
    expect(startHandleLeft).toBe(bar.left);
    expect(endHandleRight).toBe(bar.left + bar.width);
  });

  it('maps pointer x to time on the track and clamps outside it', () => {
    expect(timeAtPointer(track, 34, dur)).toBe(0);
    expect(timeAtPointer(track, 34 + 912, dur)).toBe(90);
    expect(timeAtPointer(track, 34 + 228, dur)).toBe(22.5);
    // Clicks on the handle-wide margins at the bar's ends give the clip's ends.
    expect(timeAtPointer(track, bar.left, dur)).toBe(0);
    expect(timeAtPointer(track, bar.left + bar.width - 1, dur)).toBe(90);
    expect(timeAtPointer({ left: 0, width: 0 }, 50, dur)).toBe(0);
  });

  it('a drag keeps the grab point under the pointer: no move gives the same value, a move shifts it', () => {
    for (const v of [0, 12.25, 41.65, 90]) {
      // Grab the end handle 5 px inside it and the start handle 5 px inside it (which is left of the value).
      for (const grabPx of [5, -5]) {
        const x0 = trackX(track, v, dur) + grabPx;
        const grab = x0 - trackX(track, v, dur);
        expect(timeAtPointer(track, x0, dur, grab)).toBeCloseTo(v, 9);
        const moved = timeAtPointer(track, x0 + 912 / 90, dur, grab); // one second's worth of pixels
        expect(moved).toBeCloseTo(Math.min(90, v + 1), 9);
      }
    }
  });
});

describe('Tab wrapping (no dead stop on the webview itself)', () => {
  const stops = ['close', 'start', 'end', 'play', 'sound', 'full', 'small'];

  it('wraps past the last control to the first, and Shift+Tab before the first to the last', () => {
    expect(wrapTarget(stops, 'small', false)).toBe('close');
    expect(wrapTarget(stops, 'close', true)).toBe('small');
  });

  it('leaves moves between two controls to the browser', () => {
    expect(wrapTarget(stops, 'close', false)).toBeNull();
    expect(wrapTarget(stops, 'full', false)).toBeNull();
    expect(wrapTarget(stops, 'small', true)).toBeNull();
  });

  it('from nothing focused (or something outside the stops) goes to the first or last control', () => {
    expect(wrapTarget(stops, null, false)).toBe('close');
    expect(wrapTarget(stops, null, true)).toBe('small');
    expect(wrapTarget(stops, 'gone', false)).toBe('close');
  });

  it('a single stop (Cancel while saving) keeps focus on it; no stops leaves it alone', () => {
    expect(wrapTarget(['cancel'], 'cancel', false)).toBe('cancel');
    expect(wrapTarget(['cancel'], 'cancel', true)).toBe('cancel');
    expect(wrapTarget([], null, false)).toBeNull();
  });
});
