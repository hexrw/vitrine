// The shortcut for the needs-you panel (src/shared/shortcut.ts): what counts as a combination, its
// one spelling, and the setting that keeps it, whose write the server checks by the same function.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  DEFAULT_SETTINGS,
  parseSettingsPatch,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import { MAC_ONLY_SETTINGS, sessionMayChange } from '../src/server/mac-only.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import {
  CAPTURE_SHORTCUT,
  PANEL_SHORTCUT,
  readShortcut,
  SHORTCUT_KEYS,
  SHORTCUT_REFUSED,
  sameShortcut,
  shortcutWords,
} from '../src/shared/shortcut.ts';

const dir = mkdtempSync(join(tmpdir(), 'vshort-'));
const db = open(join(dir, 'vitrine.db'));
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const spelled = (text: string) => {
  const read = readShortcut(text);
  return 'shortcut' in read ? read.shortcut : null;
};

describe('a combination', () => {
  test('has one spelling, whatever the case, the order and the names given', () => {
    for (const [given, kept] of [
      [PANEL_SHORTCUT, PANEL_SHORTCUT],
      ['ctrl+alt+space', 'Ctrl+Option+Space'],
      ['Shift + Control + k', 'Ctrl+Shift+K'],
      ['super+f12', 'Command+F12'],
      ['cmd+shift+alt+ctrl+pagedown', 'Ctrl+Option+Shift+Command+PageDown'],
    ] as const) {
      expect([given, spelled(given)]).toEqual([given, kept]);
    }
  });

  test('takes every key of the list, and is read again as it was spelled', () => {
    expect(SHORTCUT_KEYS).toHaveLength(26 + 10 + 12 + 10);
    for (const key of SHORTCUT_KEYS)
      expect(spelled(`Ctrl+Option+${key}`)).toBe(`Ctrl+Option+${key}`);
  });

  test('holds two modifiers, but F1 to F12 one that is not Shift', () => {
    for (const taken of [
      'Ctrl+Shift+C',
      'Shift+Command+V',
      'Ctrl+F1',
      'Option+F5',
      'Command+F12',
    ]) {
      expect(spelled(taken)).toBe(taken);
    }
    // What a person presses in every program stays theirs.
    for (const everyday of ['Command+C', 'Ctrl+V', 'Option+Space', 'Command+1', 'Ctrl+Up']) {
      expect([everyday, readShortcut(everyday)]).toEqual([
        everyday,
        { refused: SHORTCUT_REFUSED.few },
      ]);
    }
  });

  test('is refused with why', () => {
    for (const [given, refused] of [
      ['', SHORTCUT_REFUSED.key],
      ['Ctrl', SHORTCUT_REFUSED.key],
      ['Ctrl+', SHORTCUT_REFUSED.key],
      ['Ctrl+Option', SHORTCUT_REFUSED.key],
      ['Ctrl+F13', SHORTCUT_REFUSED.key],
      ['Ctrl+Tab', SHORTCUT_REFUSED.key],
      ['Ctrl+é', SHORTCUT_REFUSED.key],
      ['Ctrl+constructor', SHORTCUT_REFUSED.key],
      ['Ctrl+A+B', SHORTCUT_REFUSED.modifiers],
      ['Ctrl+Control+A', SHORTCUT_REFUSED.modifiers],
      ['Hyper+A', SHORTCUT_REFUSED.modifiers],
      ['+A', SHORTCUT_REFUSED.modifiers],
      ['K', SHORTCUT_REFUSED.few],
      ['Shift+K', SHORTCUT_REFUSED.few],
      ['F5', SHORTCUT_REFUSED.few],
      ['Shift+F5', SHORTCUT_REFUSED.few],
    ] as const) {
      expect([given, readShortcut(given)]).toEqual([given, { refused }]);
    }
  });

  test('off a Mac says Alt and Super', () => {
    expect(shortcutWords('Ctrl+Option+Shift+Command+K', false)).toBe('Ctrl+Alt+Shift+Super+K');
    expect(shortcutWords(PANEL_SHORTCUT, true)).toBe(PANEL_SHORTCUT);
  });
});

describe('the setting', () => {
  test('is empty by default, and kept in the one spelling', () => {
    expect(DEFAULT_SETTINGS.panelShortcut).toBe('');
    expect(parseSettingsPatch({ panelShortcut: '' })).toEqual({ panelShortcut: '' });
    expect(parseSettingsPatch({ panelShortcut: 'alt+shift+p' })).toEqual({
      panelShortcut: 'Option+Shift+P',
    });
  });

  test('refuses anything else in a sentence that names it', () => {
    for (const value of ['Command+C', 'Shift+P', 'P', 'Ctrl+Escape', 7, null, 'Ctrl+'.repeat(20)]) {
      expect(() => parseSettingsPatch({ panelShortcut: value })).toThrow(SettingsError);
    }
    expect(() => parseSettingsPatch({ panelShortcut: 'Command+C' })).toThrow(
      `panelShortcut: ${SHORTCUT_REFUSED.few}`,
    );
  });

  test('of quick capture is never the panel’s, whichever is set', () => {
    const sets = (patch: object) => setSettings(db, parseSettingsPatch(patch));
    expect(sameShortcut('', '')).toBeNull();
    for (const patch of [
      { captureShortcut: PANEL_SHORTCUT },
      { panelShortcut: CAPTURE_SHORTCUT },
      { panelShortcut: 'Ctrl+Option+K', captureShortcut: 'Alt+Ctrl+K' },
    ]) {
      expect(() => sets(patch)).toThrow('two different shortcuts');
    }
    sets({ panelShortcut: 'Ctrl+Option+K' });
    expect(() => sets({ captureShortcut: 'Ctrl+Option+K' })).toThrow(SettingsError);
    // Free again, and the two change places in one write.
    expect(sets({ captureShortcut: PANEL_SHORTCUT }).captureShortcut).toBe(PANEL_SHORTCUT);
    sets({ panelShortcut: PANEL_SHORTCUT, captureShortcut: 'Ctrl+Option+K' });
    for (const key of ['captureShortcut', 'captureTarget'] as const) {
      expect(MAC_ONLY_SETTINGS.has(key)).toBe(true);
      expect(settingOf(key)).toMatchObject({ group: 'desktop', helper: 'never' });
    }
  });

  test('is the owner’s at this computer: no device, no helper, no session', () => {
    const def = settingOf('panelShortcut');
    expect(def).toMatchObject({ group: 'desktop', type: 'text', helper: 'never' });
    expect(MAC_ONLY_SETTINGS.has('panelShortcut')).toBe(true);
    expect(def && sessionMayChange(def)).toBe(false);
    expect(def?.type === 'text' && def.empty).toStartWith(PANEL_SHORTCUT);
  });
});
