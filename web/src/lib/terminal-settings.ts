// The browser terminal's options from the owner's settings (Settings, Terminal): its font,
// size, line height, cursor and scrollback, as xterm takes them, and whether its colours are
// dark. Plain data in and out; terminal-look.ts applies them to open terminals.
import type { AppSettings, TerminalCursor, TerminalFont, TerminalTheme } from '@shared/types';

/** The system's monospace fonts: every stack ends in them, so a missing font falls back here. */
export const SYSTEM_MONO =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

const STACKS: Record<Exclude<TerminalFont, 'system' | 'custom'>, string> = {
  'sf-mono': '"SF Mono", SFMono-Regular',
  menlo: 'Menlo',
  'jetbrains-mono': '"JetBrains Mono"',
  'fira-code': '"Fira Code"',
  'cascadia-code': '"Cascadia Code", "Cascadia Mono"',
  'source-code-pro': '"Source Code Pro"',
  'ibm-plex-mono': '"IBM Plex Mono"',
};

/** A custom font name the server took (the registry's pattern); anything else is not used. */
const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]{0,63}$/;

/** The font family for xterm: the chosen stack, then the system's monospace fonts. */
export function terminalFontFamily(
  font: TerminalFont | undefined,
  name: string | undefined,
): string {
  if (font === 'custom') {
    const custom = (name ?? '').trim();
    return FONT_NAME.test(custom) ? `"${custom}", ${SYSTEM_MONO}` : SYSTEM_MONO;
  }
  const stack = font && font !== 'system' ? STACKS[font] : undefined;
  return stack ? `${stack}, ${SYSTEM_MONO}` : SYSTEM_MONO;
}

export interface TerminalLook {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: TerminalCursor;
  cursorBlink: boolean;
  scrollback: number;
}

const within = (value: number | undefined, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;

const CURSORS: readonly TerminalCursor[] = ['block', 'bar', 'underline'];

/**
 * The options xterm takes, from the settings (an older server's missing fields read as their
 * defaults). A phone shows the font one pixel smaller.
 */
export function terminalOptions(
  settings: Partial<AppSettings> | undefined,
  phone: boolean,
): TerminalLook {
  return {
    fontFamily: terminalFontFamily(settings?.terminalFont, settings?.terminalFontName),
    fontSize: within(settings?.terminalFontSize, 9, 24, 13) - (phone ? 1 : 0),
    lineHeight: within(settings?.terminalLineHeight, 1, 2, 1.15),
    cursorStyle: CURSORS.find((c) => c === settings?.terminalCursor) ?? 'block',
    cursorBlink: settings?.terminalCursorBlink ?? true,
    scrollback: Math.round(within(settings?.terminalScrollback, 1000, 100_000, 10_000)),
  };
}

/** Whether the terminal's background is dark: a named theme's own, else the app's. */
export function terminalDark(theme: TerminalTheme | string | null | undefined, appDark: boolean) {
  if (theme === 'paper') return false;
  if (theme === 'graphite' || theme === 'midnight') return true;
  return appDark;
}

/** The contrast xterm keeps Claude Code's colours at: stricter on a light background. */
export const minimumContrast = (dark: boolean): number => (dark ? 3 : 4.5);
