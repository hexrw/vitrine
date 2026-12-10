import { describe, expect, test } from 'bun:test';
import {
  minimumContrast,
  SYSTEM_MONO,
  terminalDark,
  terminalFontFamily,
  terminalOptions,
} from './terminal-settings';

describe('the terminal options', () => {
  test('the defaults, as before the settings existed', () => {
    expect(terminalOptions(undefined, false)).toEqual({
      fontFamily: SYSTEM_MONO,
      fontSize: 13,
      lineHeight: 1.15,
      cursorStyle: 'block',
      cursorBlink: true,
      scrollback: 10_000,
    });
    expect(terminalOptions(undefined, true).fontSize).toBe(12);
  });

  test('the owner’s font, size, line height, cursor and scrollback', () => {
    expect(
      terminalOptions(
        {
          terminalFont: 'jetbrains-mono',
          terminalFontSize: 16,
          terminalLineHeight: 1.4,
          terminalCursor: 'bar',
          terminalCursorBlink: false,
          terminalScrollback: 50_000,
        },
        false,
      ),
    ).toEqual({
      fontFamily: `"JetBrains Mono", ${SYSTEM_MONO}`,
      fontSize: 16,
      lineHeight: 1.4,
      cursorStyle: 'bar',
      cursorBlink: false,
      scrollback: 50_000,
    });
  });

  test('values out of range are held in it', () => {
    const look = terminalOptions({ terminalFontSize: 90, terminalScrollback: 5 }, false);
    expect(look.fontSize).toBe(24);
    expect(look.scrollback).toBe(1000);
  });

  test('every stack falls back to the system’s monospace fonts', () => {
    for (const font of ['menlo', 'sf-mono', 'fira-code', 'ibm-plex-mono'] as const) {
      expect(terminalFontFamily(font, '').endsWith(SYSTEM_MONO)).toBe(true);
    }
  });

  test('a custom name is quoted and used only when it is a plain font name', () => {
    expect(terminalFontFamily('custom', 'Iosevka Term')).toBe(`"Iosevka Term", ${SYSTEM_MONO}`);
    expect(terminalFontFamily('custom', '')).toBe(SYSTEM_MONO);
    expect(terminalFontFamily('custom', 'x", serif; color: red')).toBe(SYSTEM_MONO);
    expect(terminalFontFamily('menlo', 'Iosevka')).toBe(`Menlo, ${SYSTEM_MONO}`);
  });
});

describe('the terminal’s colours', () => {
  test('a named theme is light or dark on its own; the app’s follows the app', () => {
    expect(terminalDark('paper', true)).toBe(false);
    expect(terminalDark('midnight', false)).toBe(true);
    expect(terminalDark('graphite', false)).toBe(true);
    expect(terminalDark('app', true)).toBe(true);
    expect(terminalDark(null, false)).toBe(false);
    expect(minimumContrast(false)).toBe(4.5);
    expect(minimumContrast(true)).toBe(3);
  });
});
