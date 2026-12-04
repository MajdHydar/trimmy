// Keyboard focus that never gets lost: Tab cycles through the app's own controls on every screen, and a control
// focused by a mouse press does not show the keyboard focus ring.

const TABBABLE = 'button, [tabindex], a[href], input, select, textarea';

/**
 * Where Tab (or Shift+Tab when `back`) should go from `current` among `stops`, in tab order, when the browser
 * would leave them: past either end, or from outside them. null leaves it to the browser (a move between two stops).
 */
export function wrapTarget<T>(stops: readonly T[], current: T | null, back: boolean): T | null {
  if (stops.length === 0) return null;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const i = current === null ? -1 : stops.indexOf(current);
  if (i === -1) return back ? last : first;
  if (!back && i === stops.length - 1) return first;
  if (back && i === 0) return last;
  return null;
}

/** The controls in `root` that Tab can reach now, in tab order (every one uses tabindex 0 or none). */
export function tabStops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) =>
    el.tabIndex >= 0
    && !(el as HTMLButtonElement).disabled
    && !el.closest('[inert], [hidden]')
    && el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true }));
}

/**
 * Keeps Tab and Shift+Tab inside `root`. Without this, Tab past the last control lands on the webview itself
 * (nothing visibly focused) before it wraps round.
 */
export function keepTabInside(root: HTMLElement): void {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    const stops = tabStops(root);
    if (stops.length === 0) {
      e.preventDefault();
      return;
    }
    const active = document.activeElement;
    const current = active instanceof HTMLElement && stops.includes(active) ? active : null;
    const target = wrapTarget(stops, current, e.shiftKey);
    if (!target) return;
    e.preventDefault();
    target.focus();
  });
}

/**
 * For a control that focuses itself on a mouse press (the trim handles): marks that focus as pointer-made, which
 * hides the focus ring (styles.css), until the next key press on it or until it loses focus.
 */
export function pointerFocus(el: HTMLElement): void {
  el.classList.add('by-pointer');
  el.focus({ preventScroll: true });
}

/** Wire once per control used with pointerFocus(): a key press on it or losing focus shows the ring again. */
export function watchPointerFocus(el: HTMLElement): void {
  const clear = () => el.classList.remove('by-pointer');
  el.addEventListener('blur', clear);
  el.addEventListener('keydown', clear);
}
