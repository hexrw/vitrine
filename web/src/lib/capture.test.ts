import { describe, expect, test } from 'bun:test';
import type { HostedFolderChoice } from '@shared/types';
import {
  type CaptureTarget,
  captured,
  captureTargets,
  firstTarget,
  keepDraft,
  keepFolder,
  keptDraft,
  lastFolder,
  sendsCapture,
} from './capture';

const folder = (path: string): HostedFolderChoice => ({ path, name: path, git: true });
const FOLDERS = [folder('/w/shop'), folder('/w/tax')];

describe('where a prompt goes', () => {
  test('the Master while it is on, then the folders used lately', () => {
    expect(captureTargets(true, FOLDERS)).toEqual(['master', '/w/shop', '/w/tax']);
    expect(captureTargets(false, FOLDERS)).toEqual(['/w/shop', '/w/tax']);
    expect(captureTargets(false, [folder('master')])).toEqual([]);
  });

  test('first where the setting says, else where it can', () => {
    const all = captureTargets(true, FOLDERS);
    const says = (captureTarget?: 'master' | 'session') => ({ settings: { captureTarget } });
    expect(firstTarget(all, says('master'), '/w/tax')).toBe('master');
    expect(firstTarget(all, undefined, null)).toBe('master');
    expect(firstTarget(all, says(), null)).toBe('master');
    expect(firstTarget(all, says('session'), '/w/tax')).toBe('/w/tax');
    expect(firstTarget(all, says('session'), '/w/gone')).toBe('/w/shop');
    expect(firstTarget(captureTargets(false, FOLDERS), says('master'), null)).toBe('/w/shop');
    expect(firstTarget(captureTargets(true, []), says('session'), null)).toBe('master');
    expect(firstTarget([], says('master'), null)).toBeNull();
  });

  test('with the text as it was typed, and nothing empty', () => {
    expect(captured('master', ' a\nb ')).toEqual({ to: 'master', body: { text: 'a\nb' } });
    expect(captured('/w/shop', 'x')).toEqual({
      to: 'session',
      body: { cwd: '/w/shop', prompt: 'x' },
    });
    expect([captured('master', ' \n'), captured(null, 'x')]).toEqual([null, null]);
  });
});

test('Enter alone sends', () => {
  const key = {
    key: 'Enter',
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
  };
  expect(sendsCapture(key)).toBe(true);
  for (const held of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey', 'isComposing'] as const) {
    expect(sendsCapture({ ...key, [held]: true })).toBe(false);
  }
  expect(sendsCapture({ ...key, key: 'a' })).toBe(false);
});

test('a text half written and the folder used last are kept', () => {
  const held = new Map<string, string>();
  const storage = {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
  expect([keptDraft(storage), lastFolder(storage)]).toEqual(['', null]);
  keepDraft(storage, 'half');
  for (const target of ['/w/shop', 'master'] as CaptureTarget[]) keepFolder(storage, target);
  expect([keptDraft(storage), lastFolder(storage)]).toEqual(['half', '/w/shop']);
  keepDraft(storage, '');
  expect(held.size).toBe(1);
});
