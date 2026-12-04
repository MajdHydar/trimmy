/**
 * The window starts hidden (tauri.conf.json "visible": false), so the user never sees WebView2's white or empty
 * frames. Once the first screen is rendered it is shown, after the Windows accent colour and Mica have been
 * applied too (so the first frame already has them), but never later than `capMs` after this is called.
 * Never rejects: a failed `show` is left to the Rust fallback in src-tauri/src/lib.rs, which shows the window
 * anyway if it is still hidden 1.5 s after start.
 */
export async function revealWhenReady(
  ready: Promise<unknown>[],
  show: () => Promise<unknown>,
  capMs: number,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  await Promise.race([Promise.allSettled(ready), wait(capMs)]);
  try {
    await show();
  } catch {
    // The Rust fallback shows the window.
  }
}

/** How long the first show waits for the accent colour and Mica at most. */
export const REVEAL_CAP_MS = 250;
