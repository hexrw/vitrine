import { describe, expect, test } from 'bun:test';
import { SETTINGS } from '@shared/settings-registry';
import type { AppSettings, SettingDefinition } from '@shared/types';
import {
  changedOf,
  isChanged,
  matches,
  matchesText,
  settingValue,
  valueText,
} from './settings-page';

const def = (key: string): SettingDefinition => {
  const found = SETTINGS.find((s) => s.key === key);
  if (!found) throw new Error(key);
  return found;
};
const DEFAULTS = Object.fromEntries(
  SETTINGS.map((s) => [s.key, s.default]),
) as unknown as AppSettings;
const WORDS = { on: 'On', off: 'Off', none: 'None' };

describe('a search over the settings', () => {
  test('finds a setting by its name, description, key or a choice; every word must be there', () => {
    expect(matches(def('accent'), 'accent')).toBe(true);
    expect(matches(def('accent'), 'focus ring')).toBe(true);
    expect(matches(def('accent'), 'graphite')).toBe(true);
    expect(matches(def('terminalFontSize'), 'TERMINALFONT')).toBe(true);
    expect(matches(def('accent'), 'ring blink')).toBe(false);
    expect(SETTINGS.filter((s) => matches(s, 'cursor')).map((s) => s.key)).toEqual([
      'terminalCursor',
      'terminalCursorBlink',
    ]);
    expect(matchesText('Heavy slot One heavy command', 'heavy')).toBe(true);
    expect(matches(def('theme'), '  ')).toBe(true);
  });
});

describe('what differs from the defaults', () => {
  test('a value against its default; an unordered list by its items only', () => {
    expect(isChanged(def('accent'), 'blue')).toBe(false);
    expect(isChanged(def('accent'), 'pink')).toBe(true);
    expect(isChanged(def('sidebarHidden'), [])).toBe(false);
    expect(isChanged(def('sidebarHidden'), ['days'])).toBe(true);
    const order = def('sidebarOrder');
    const usual = order.default as string[];
    expect(isChanged(order, [...usual])).toBe(false);
    expect(isChanged(order, [...usual].reverse())).toBe(true);
  });

  test('a group’s changed settings; a field an older server leaves out is its default', () => {
    const settings = { ...DEFAULTS, accent: 'teal', textSize: 'large' } as AppSettings;
    const appearance = SETTINGS.filter((s) => s.group === 'appearance');
    expect(changedOf(appearance, settings).map((s) => s.key)).toEqual(['accent', 'textSize']);
    const older = { ...DEFAULTS } as Partial<AppSettings>;
    delete older.glass;
    expect(settingValue(older as AppSettings, def('glass'))).toBe('full');
  });
});

describe('a value in words', () => {
  test('choices, numbers with their unit, on or off, a list, null', () => {
    expect(valueText(def('accent'), 'teal', WORDS)).toBe('Teal');
    expect(valueText(def('terminalFontSize'), 13, WORDS)).toBe('13 px');
    expect(valueText(def('terminalLineHeight'), 1.15, WORDS)).toBe('1.15');
    expect(valueText(def('terminalCursorBlink'), false, WORDS)).toBe('Off');
    expect(valueText(def('sidebarHidden'), ['days', 'usage'], WORDS)).toBe('Day by day, Usage');
    expect(valueText(def('sidebarHidden'), [], WORDS)).toBe('None');
    expect(valueText(def('videoRetentionDays'), null, WORDS)).toBe('keep videos for good');
    expect(valueText(def('terminalFontName'), '', WORDS)).toBe('None');
  });
});
