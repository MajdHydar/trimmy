import { describe, it, expect, vi, afterEach } from 'vitest';
import { CLOSE_WAIT_MS, finishSaveBeforeClose } from '../src/app/closing';

afterEach(() => { vi.useRealTimers(); });

describe('finishSaveBeforeClose (the window is closed while a save runs)', () => {
  it('with no save running it resolves at once and cancels nothing', async () => {
    await expect(finishSaveBeforeClose(null)).resolves.toBeUndefined();
  });

  it('cancels the save and waits for it to finish (its clean-up deletes the half-written file)', async () => {
    const order: string[] = [];
    let finish = () => {};
    const done = new Promise<void>((r) => { finish = () => { order.push('cleaned up'); r(); }; });
    const closing = finishSaveBeforeClose({ abort: () => { order.push('aborted'); setTimeout(finish, 10); }, done })
      .then(() => order.push('closed'));
    await closing;
    expect(order).toEqual(['aborted', 'cleaned up', 'closed']);
  });

  it('a save that rejects still lets the window close', async () => {
    await expect(finishSaveBeforeClose({ abort: () => {}, done: Promise.reject(new Error('boom')) })).resolves.toBeUndefined();
  });

  it('an abort that throws still lets the window close', async () => {
    await expect(finishSaveBeforeClose({ abort: () => { throw new Error('x'); }, done: Promise.resolve() }))
      .resolves.toBeUndefined();
  });

  it('never hangs: a save that does not stop is given up on after the cap (5 s)', async () => {
    vi.useFakeTimers();
    expect(CLOSE_WAIT_MS).toBe(5000);
    let closed = false;
    void finishSaveBeforeClose({ abort: () => {}, done: new Promise(() => {}) }).then(() => { closed = true; });
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MS - 1);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(closed).toBe(true);
  });
});
