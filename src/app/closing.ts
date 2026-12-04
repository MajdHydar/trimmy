/** How long closing the window waits for a cancelled save to stop and clean up before it closes anyway. */
export const CLOSE_WAIT_MS = 5000;

/**
 * Runs when the window is asked to close. With a save running, cancels it and waits for the save to finish: its own
 * failure path deletes the half-written output, which it could not do once the app has exited (the shell plugin kills
 * ffmpeg on exit, and the UI's clean-up never runs). Never waits longer than `capMs`, so a save that will not stop
 * never keeps the window open, and never rejects, so the window always closes afterwards.
 */
export async function finishSaveBeforeClose(
  running: { abort: () => void; done: Promise<unknown> } | null, capMs = CLOSE_WAIT_MS,
): Promise<void> {
  if (!running) return;
  try {
    running.abort();
  } catch {
    // the save's own promise below still settles, or the cap ends the wait
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    running.done.then(() => {}, () => {}),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, capMs); }),
  ]);
  clearTimeout(timer);
}
