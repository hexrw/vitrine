import { describe, expect, test } from 'bun:test';
import {
  BREAKPOINTS,
  barGlass,
  FOLDS_BELOW,
  foldClass,
  HEADER_PARTS,
  headerParts,
  headerShows,
  nameInBar,
  titlePlace,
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

describe('nameInBar: the page’s name once at a time', () => {
  test('a page with its title in view does not say it in the bar; scrolled off, it does', () => {
    expect(nameInBar({ session: false, title: 'in-view' })).toBe(false);
    expect(nameInBar({ session: false, title: 'passing' })).toBe(false);
    expect(nameInBar({ session: false, title: 'away' })).toBe(true);
  });

  test('no title on the page (loading, a failure): the bar says where you are', () => {
    expect(nameInBar({ session: false, title: 'none' })).toBe(true);
  });

  test('a session’s page: its title is the bar’s, always', () => {
    for (const title of ['none', 'in-view', 'away'] as const) {
      expect(nameInBar({ session: true, title })).toBe(true);
    }
  });
});

describe('titlePlace: in view, passing under the bar, or away', () => {
  test('whole, a rounded pixel aside, it is in view; less of it passes; none is away', () => {
    expect(titlePlace({ any: true, ratio: 1 })).toBe('in-view');
    expect(titlePlace({ any: true, ratio: 0.97 })).toBe('in-view');
    expect(titlePlace({ any: true, ratio: 0.5 })).toBe('passing');
    // Its last edge touches the bar's: still there, with nothing of it seen.
    expect(titlePlace({ any: true, ratio: 0 })).toBe('passing');
    expect(titlePlace({ any: false, ratio: 0 })).toBe('away');
  });
});

describe('barGlass: the bar is drawn round something, never empty', () => {
  const top = { session: false, title: 'in-view', actions: false, parents: false } as const;

  test('a page at its top with nothing in the bar: no glass', () => {
    expect(barGlass(top)).toBe('none');
  });

  test('its own actions, or a session’s page: always', () => {
    expect(barGlass({ ...top, actions: true })).toBe('always');
    expect(barGlass({ ...top, session: true })).toBe('always');
  });

  test('once the title starts to pass under it, and with no title on the page: always', () => {
    for (const title of ['passing', 'away', 'none'] as const) {
      expect(barGlass({ ...top, title })).toBe('always');
      expect(barGlass({ ...top, title, parents: true })).toBe('always');
    }
  });

  test('only the pages above it, which fold under 640 px: from that width', () => {
    expect(barGlass({ ...top, parents: true })).toBe('wide');
  });
});
