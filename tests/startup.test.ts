import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { REVEAL_CAP_MS, revealWhenReady } from '../src/app/startup';

const never = () => new Promise<never>(() => {});

describe('revealWhenReady', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the window once the theme is applied, not before', async () => {
    const order: string[] = [];
    let applied!: () => void;
    const themed = new Promise<void>((r) => { applied = r; }).then(() => { order.push('themed'); });
    const shown = revealWhenReady([themed], async () => { order.push('show'); }, 1000, never);
    await Promise.resolve();
    expect(order).toEqual([]);
    applied();
    await shown;
    expect(order).toEqual(['themed', 'show']);
  });

  it('shows the window after the cap if the theme never arrives', async () => {
    vi.useFakeTimers();
    const show = vi.fn(async () => {});
    const shown = revealWhenReady([never()], show, REVEAL_CAP_MS);
    await vi.advanceTimersByTimeAsync(REVEAL_CAP_MS - 1);
    expect(show).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await shown;
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('shows the window when a theme load fails', async () => {
    const show = vi.fn(async () => {});
    await revealWhenReady([Promise.reject(new Error('no accent')), Promise.resolve()], show, 1000, never);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('never rejects when showing fails, so start-up goes on (lib.rs shows the window instead)', async () => {
    await expect(revealWhenReady([], () => Promise.reject(new Error('denied')), 1000, never)).resolves.toBeUndefined();
    await expect(revealWhenReady([], () => { throw new Error('sync'); }, 1000, never)).resolves.toBeUndefined();
  });

  it('caps the wait well inside the 1.5 s Rust fallback and the 1 s cold-start target', () => {
    expect(REVEAL_CAP_MS).toBeGreaterThan(0);
    expect(REVEAL_CAP_MS).toBeLessThanOrEqual(300);
  });
});

describe('src/main.ts start-up', () => {
  const main = readFileSync('src/main.ts', 'utf8');
  const start = main.slice(main.indexOf('async function start()'));

  it('shows the window after the first render, even if that render throws', () => {
    const render = start.indexOf('    render();\n');
    const fin = start.indexOf('  } finally {');
    const reveal = start.indexOf('void revealWhenReady(themed, showWindow, REVEAL_CAP_MS);');
    expect(render).toBeGreaterThan(start.indexOf('  try {'));
    expect(fin).toBeGreaterThan(render);
    expect(reveal).toBeGreaterThan(fin);
    // Opening the launch file waits for nothing of this: it is not behind the reveal.
    expect(start.indexOf('await launchFile()')).toBeGreaterThan(reveal);
    expect(start).not.toContain('await revealWhenReady');
  });
});
