import type { AccentColors } from '../platform/native';

/** Windows 11's default accent, used until (or instead of, if it fails) the real one arrives. */
export const DEFAULT_ACCENTS: AccentColors = { dark: '#60CDFF', light: '#005FB8' };

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Keeps each theme's colour only if it is `#RRGGBB`; anything else falls back to the default. */
export function safeAccents(a: unknown): AccentColors {
  const o = (typeof a === 'object' && a !== null ? a : {}) as Partial<Record<keyof AccentColors, unknown>>;
  const pick = (k: keyof AccentColors) => {
    const v = o[k];
    return typeof v === 'string' && HEX.test(v) ? v : DEFAULT_ACCENTS[k];
  };
  return { dark: pick('dark'), light: pick('light') };
}

/** The Windows accent colours, or the defaults if the native call fails in any way. Never rejects. */
export async function loadAccents(get: () => Promise<AccentColors>): Promise<AccentColors> {
  try {
    return safeAccents(await get());
  } catch {
    return DEFAULT_ACCENTS;
  }
}

/** Whether to show Mica. Any failure means no Mica, so the opaque background stays. Never rejects. */
export async function loadMica(get: () => Promise<boolean>): Promise<boolean> {
  try {
    return (await get()) === true;
  } catch {
    return false;
  }
}
