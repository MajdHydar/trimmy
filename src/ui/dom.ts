type Child = Node | string | null | undefined | false;

/** `document.createElement` with attributes and children. Text children are set as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c) el.append(c);
  return el;
}

/** An inline SVG from a constant markup string (icons only, never user data). */
export function icon(markup: string): Element {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild as Element;
}

/** Text with one `{key}` rendered as `<strong>`, e.g. "Keeping <strong>29.4 s</strong> of 1:30". */
export function withStrong(template: string, key: string, value: string, rest: Record<string, string> = {}): DocumentFragment {
  const [pre, post = ''] = template.split(`{${key}}`);
  const f = document.createDocumentFragment();
  const sub = (t: string) => t.replace(/\{([^}]+)\}/g, (m, k: string) => rest[k] ?? m);
  f.append(sub(pre), h('strong', {}, value), sub(post));
  return f;
}
