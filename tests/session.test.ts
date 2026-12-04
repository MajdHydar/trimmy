import { describe, it, expect } from 'vitest';
import { keyframePlan, ownedByAnother } from '../src/app/session';

describe('ownedByAnother (may a closed clip delete files in its cache folder?)', () => {
  const closed = { key: 'ab12' };
  it('is false when no clip is open', () => {
    expect(ownedByAnother(null, closed, 'ab12')).toBe(false);
  });
  it('is false while the clip doing the delete is itself still open (a failed run tidies its own files)', () => {
    expect(ownedByAnother(closed, closed, 'ab12')).toBe(false);
  });
  it('is false when a different file is open', () => {
    expect(ownedByAnother({ key: 'cd34' }, closed, 'ab12')).toBe(false);
  });
  it('is false while the newly opened clip has not claimed a folder yet', () => {
    expect(ownedByAnother({ key: null }, closed, 'ab12')).toBe(false);
  });
  it('is true once the same file is reopened and owns the folder', () => {
    expect(ownedByAnother({ key: 'ab12' }, closed, 'ab12')).toBe(true);
  });
});

describe('keyframePlan (clean-cut note search)', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  it('searches when nothing is known or pending', () => {
    expect(keyframePlan({ info: a, startS: 1 }, null, null)).toBe('search');
  });
  it('keeps the running search when the start is unchanged (end handle, sound, thumbnails, progress)', () => {
    expect(keyframePlan({ info: a, startS: 1 }, null, { info: a, startS: 1 })).toBe('keep');
  });
  it('restarts when the start moved while a search was pending', () => {
    expect(keyframePlan({ info: a, startS: 2 }, null, { info: a, startS: 1 })).toBe('search');
  });
  it('restarts for another clip with the same start', () => {
    expect(keyframePlan({ info: b, startS: 1 }, { info: a, startS: 1 }, { info: a, startS: 1 })).toBe('search');
  });
  it('does nothing when the answer is already known', () => {
    expect(keyframePlan({ info: a, startS: 1 }, { info: a, startS: 1 }, null)).toBe('keep');
  });
  it('stops a search for an abandoned start when the start returns to a known one', () => {
    expect(keyframePlan({ info: a, startS: 1 }, { info: a, startS: 1 }, { info: a, startS: 2 })).toBe('stop');
  });
});
