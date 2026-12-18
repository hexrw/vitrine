// The appearance settings as the attributes on <html> that app.css and terminal.css read, and
// the copy of them this browser keeps so index.html can paint them before the settings arrive.
import type { AppSettings, StartPage } from '@shared/types';

/** This browser's copy of the attributes last applied (index.html reads the same key). */
export const APPEARANCE_KEY = 'vitrine.appearance';
/** This browser's copy of the start page, read before the settings arrive. */
export const START_KEY = 'vitrine.start';

/** The attributes, in the order index.html lists them. */
export const ROOT_ATTRIBUTES = [
  'data-accent',
  'data-glass',
  'data-density',
  'data-text-size',
  'data-motion',
  'data-term-theme',
  'data-chat-width',
  'data-list-density',
] as const;
export type RootAttribute = (typeof ROOT_ATTRIBUTES)[number];
export type RootAttributes = Record<RootAttribute, string>;

/** The attributes for these settings; a field an older server leaves out reads as its default. */
export function rootAttributes(settings: Partial<AppSettings> | undefined): RootAttributes {
  return {
    'data-accent': settings?.accent ?? 'blue',
    'data-glass': settings?.glass ?? 'full',
    'data-density': settings?.uiDensity ?? 'comfortable',
    'data-text-size': settings?.textSize ?? 'default',
    'data-motion': settings?.reduceMotion ?? 'system',
    'data-term-theme': settings?.terminalTheme ?? 'app',
    'data-chat-width': settings?.chatWidth ?? 'wide',
    'data-list-density': settings?.sessionsDensity ?? 'compact',
  };
}

/** A value the cache may hold: a plain lowercase word, as every choice is. */
const SAFE = /^[a-z][a-z-]{0,23}$/;

/**
 * The cached attributes, as index.html applies them: known names with plain words only,
 * anything else (an edited or broken cache) left out.
 */
export function parseAppearance(raw: string | null): Partial<RootAttributes> {
  let data: unknown = null;
  try {
    data = JSON.parse(raw ?? 'null');
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const found: Partial<RootAttributes> = {};
  for (const name of ROOT_ATTRIBUTES) {
    const value = (data as Record<string, unknown>)[name];
    if (typeof value === 'string' && SAFE.test(value)) found[name] = value;
  }
  return found;
}

const STARTS: readonly StartPage[] = ['board', 'sessions', 'todo'];

/** The cached start page, or null when this browser has none. */
export function parseStartPage(raw: string | null): StartPage | null {
  return STARTS.find((s) => s === raw) ?? null;
}

/** Where `/` goes: the owner's start page, Sessions when none is chosen. */
export function startRedirect(start: StartPage | null): '/sessions' | '/todo' | '/everything' {
  if (start === 'todo') return '/todo';
  if (start === 'board') return '/everything';
  return '/sessions';
}
