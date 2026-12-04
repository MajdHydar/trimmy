import { formatSize } from '../engine/format';
import { fill, S } from '../strings';
import { h, icon } from './dom';

const CHECK = '<svg class="check" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"/><path d="M13 22.5l6 6 12-13"/></svg>';
const COPIED_MS = 1500;

export const fileName = (path: string) => path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);

/** "name, size", or just the name when the size could not be read. */
export function savedFileLine(outPath: string, bytes: number | null): string {
  const name = fileName(outPath);
  return bytes === null ? name : fill(S.savedFile, { name, size: formatSize(bytes) });
}

export function renderSaved(p: {
  outPath: string; bytes: number | null;
  onCopy: () => Promise<void>; onReveal: () => void; onAnother: () => void;
}): HTMLElement {
  const copy = h('button', { class: 'btn accent', type: 'button' }, S.copyFile);
  const reveal = h('button', { class: 'btn', type: 'button' }, S.showInFolder);
  const another = h('button', { class: 'btn', type: 'button' }, S.trimAnother);

  let timer: number | undefined;
  copy.addEventListener('click', () => {
    void p.onCopy().then(() => {
      copy.textContent = S.copied;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { copy.textContent = S.copyFile; }, COPIED_MS);
    }).catch(() => {});
  });
  reveal.addEventListener('click', p.onReveal);
  another.addEventListener('click', p.onAnother);

  const view = h('div', { class: 'view' },
    h('div', { class: 'done' },
      icon(CHECK),
      h('div', { class: 'big' }, S.saved),
      h('div', { class: 'file' }, savedFileLine(p.outPath, p.bytes)),
      h('div', { class: 'row' }, copy, reveal, another),
      h('div', { class: 'hint' }, S.whatsappHint),
    ),
  );
  queueMicrotask(() => copy.focus({ preventScroll: true }));
  return view;
}
