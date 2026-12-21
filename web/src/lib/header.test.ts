import { describe, expect, test } from 'bun:test';
import {
  BREAKPOINTS,
  FOLDS_BELOW,
  foldClass,
  HEADER_PARTS,
  headerParts,
  headerShows,
} from './header';

describe('the header’s one row: what folds at which width', () => {
  test('at 390 px: the toggle, the switcher’s icon, the title with its mark, the views’ icons, Pin and the menu', () => {
    expect(headerParts(390)).toEqual([
      'toggle',
      'switcher',
      'title',
      'stateMark',
      'views',
      'pin',
      'more',
    ]);
  });

  test('from 640 px Copy resume and the parents come back; the views’ words from 1024 px', () => {
    expect(headerShows('copyResume', 639)).toBe(false);
    expect(headerShows('copyResume', 640)).toBe(true);
    expect(headerShows('parents', 640)).toBe(true);
    expect(headerShows('viewWords', 1023)).toBe(false);
    expect(headerShows('viewWords', 1024)).toBe(true);
    expect(headerParts(1280)).toEqual([...HEADER_PARTS]);
  });

  test('the title, the views, the toggle and the menu never fold', () => {
    for (const part of ['toggle', 'title', 'views', 'pin', 'more'] as const) {
      expect(FOLDS_BELOW[part]).toBeUndefined();
      expect(foldClass(part)).toBe('');
    }
  });

  test('each fold’s class is its breakpoint’s: words go to a screen reader, controls away', () => {
    for (const part of HEADER_PARTS) {
      const below = FOLDS_BELOW[part];
      if (!below) continue;
      expect(BREAKPOINTS[below]).toBeGreaterThan(390);
      expect(foldClass(part)).toBe(
        part.endsWith('Words') ? `max-${below}:sr-only` : `max-${below}:hidden`,
      );
    }
  });
});
