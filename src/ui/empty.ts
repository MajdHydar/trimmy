import { S } from '../strings';
import { h } from './dom';

/** The opening screen. The whole window is the drop target (wired in main.ts). */
export function renderEmpty(p: { error?: string; onChoose: () => void; focus?: boolean }): HTMLElement {
  const choose = h('button', { class: 'btn accent', type: 'button' }, S.chooseFile);
  choose.addEventListener('click', p.onChoose);
  // After a clip is closed, keyboard focus lands on the next thing to do.
  if (p.focus) queueMicrotask(() => choose.focus({ preventScroll: true }));
  return h('div', { class: 'view' },
    h('div', { class: 'drop' },
      h('div', { class: 'big' }, S.dropHere),
      h('div', {}, choose),
      h('div', { class: 'sub' }, S.dropSub),
      p.error && h('div', { class: 'error', role: 'alert' }, p.error),
    ),
  );
}

/** Shown while a file opens. Says something only while a preview copy is being made. */
export function renderLoading(p: { preparing: boolean; onCancel: () => void }): HTMLElement {
  const drop = h('div', { class: 'drop', 'aria-busy': 'true' });
  if (p.preparing) {
    const cancel = h('button', { class: 'link', type: 'button' }, S.cancel);
    cancel.addEventListener('click', p.onCancel);
    drop.append(h('div', { class: 'sub', role: 'status' }, S.preparingPreview), h('div', {}, cancel));
  }
  return h('div', { class: 'view' }, drop);
}
