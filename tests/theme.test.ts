import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCENTS, loadAccents, loadMica, safeAccents } from '../src/app/theme';

describe('accent colours', () => {
  it('defaults are the Windows 11 default blue', () => {
    expect(DEFAULT_ACCENTS).toEqual({ dark: '#60CDFF', light: '#005FB8' });
  });

  it('keeps valid #RRGGBB values from Windows', () => {
    expect(safeAccents({ dark: '#99EBFF', light: '#0063B1' })).toEqual({ dark: '#99EBFF', light: '#0063B1' });
  });

  it('falls back per theme when a value is missing or malformed', () => {
    expect(safeAccents({ dark: 'red', light: '#0063B1' })).toEqual({ dark: '#60CDFF', light: '#0063B1' });
    expect(safeAccents({ dark: '#99EBFF' })).toEqual({ dark: '#99EBFF', light: '#005FB8' });
    expect(safeAccents(null)).toEqual(DEFAULT_ACCENTS);
    expect(safeAccents('nope')).toEqual(DEFAULT_ACCENTS);
  });

  it('loadAccents falls back to the defaults when the native call rejects or throws', async () => {
    await expect(loadAccents(() => Promise.reject(new Error('accent_colors failed')))).resolves.toEqual(DEFAULT_ACCENTS);
    await expect(loadAccents(() => { throw new Error('no ipc'); })).resolves.toEqual(DEFAULT_ACCENTS);
    await expect(loadAccents(() => Promise.resolve({ dark: '#99EBFF', light: '#0063B1' })))
      .resolves.toEqual({ dark: '#99EBFF', light: '#0063B1' });
  });

  it('a failed Mica check means no Mica', async () => {
    await expect(loadMica(() => Promise.reject(new Error('x')))).resolves.toBe(false);
    await expect(loadMica(() => { throw new Error('no ipc'); })).resolves.toBe(false);
    await expect(loadMica(() => Promise.resolve(true))).resolves.toBe(true);
    await expect(loadMica(() => Promise.resolve('yes' as unknown as boolean))).resolves.toBe(false);
  });
});
