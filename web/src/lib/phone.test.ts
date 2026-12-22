import { describe, expect, test } from 'bun:test';
import type { ModeContext } from './modes';
import {
  BAR_ENTRIES,
  barHidden,
  barPlace,
  isPhoneLayout,
  KEYBOARD_MIN,
  keyboardUp,
  moreEntries,
  PHONE_WIDTH,
  shellParts,
} from './phone';

const SIMPLE: ModeContext = { mode: 'simple', vault: false };
const SIMPLE_VAULT: ModeContext = { mode: 'simple', vault: true };
const ADVANCED: ModeContext = { mode: 'advanced', vault: false };

describe('isPhoneLayout', () => {
  test('a touch screen narrower than 640 px is a phone', () => {
    expect(isPhoneLayout({ paired: false, coarse: true, width: 390 })).toBe(true);
    expect(isPhoneLayout({ paired: false, coarse: true, width: PHONE_WIDTH - 1 })).toBe(true);
  });
  test('a narrow desktop window, a tablet and a phone on its side keep the desk layout', () => {
    expect(isPhoneLayout({ paired: false, coarse: false, width: 390 })).toBe(false);
    expect(isPhoneLayout({ paired: false, coarse: true, width: 820 })).toBe(false);
    expect(isPhoneLayout({ paired: false, coarse: true, width: PHONE_WIDTH })).toBe(false);
    expect(isPhoneLayout({ paired: false, coarse: false, width: 1440 })).toBe(false);
  });
  test('a paired device is a phone at any width', () => {
    expect(isPhoneLayout({ paired: true, coarse: true, width: 390 })).toBe(true);
    expect(isPhoneLayout({ paired: true, coarse: false, width: 1024 })).toBe(true);
  });
});

describe('the bar', () => {
  test('four entries in order: To do carries its open count, the Inbox its unread one', () => {
    expect(BAR_ENTRIES.map((e) => e.place)).toEqual(['sessions', 'todo', 'inbox', 'more']);
    expect(BAR_ENTRIES.map((e) => e.count)).toEqual([null, 'open', 'unread', null]);
    expect(BAR_ENTRIES.map((e) => e.path)).toEqual(['/sessions', '/todo', '/inbox', null]);
  });
  test('the current place: a session belongs to Sessions, other pages to More', () => {
    expect(barPlace('/')).toBe('sessions');
    expect(barPlace('/sessions')).toBe('sessions');
    expect(barPlace('/sessions/abc')).toBe('sessions');
    expect(barPlace('/s/abc')).toBe('sessions');
    expect(barPlace('/todo')).toBe('todo');
    expect(barPlace('/inbox')).toBe('inbox');
    expect(barPlace('/settings')).toBe('more');
    expect(barPlace('/search')).toBe('more');
    expect(barPlace('/sessionsx')).toBe('more');
    expect(barPlace('/todos')).toBe('more');
  });
});

describe("More's sheet", () => {
  const ids = (ctx: ModeContext, on = { master: true, helper: true }): string[] =>
    moreEntries(ctx, on).map((e) => (e.kind === 'action' ? e.id : e.page));
  test('the simple mode: New session, Search, the palette, its pages, the helper, Settings, the theme and Refresh', () => {
    expect(ids(SIMPLE)).toEqual([
      'newSession',
      'search',
      'palette',
      'usage',
      'helper',
      'settings',
      'theme',
      'refresh',
    ]);
  });
  test('nothing the column offered at a phone’s width is lost: the palette and the theme are in More in every mode', () => {
    for (const ctx of [SIMPLE, SIMPLE_VAULT, ADVANCED]) {
      expect(ids(ctx)).toContain('palette');
      expect(ids(ctx)).toContain('theme');
    }
  });
  test('the vault on adds its page; the bar never lists its own pages again', () => {
    expect(ids(SIMPLE_VAULT)).toContain('vault');
    for (const ctx of [SIMPLE, SIMPLE_VAULT, ADVANCED]) {
      const listed = ids(ctx);
      for (const own of ['sessions', 'todo', 'inbox']) expect(listed).not.toContain(own);
    }
  });
  test('Advanced mode lists every page the column has, and the Master agent', () => {
    const listed = ids(ADVANCED);
    for (const page of ['board', 'days', 'projects', 'skills', 'trash', 'master']) {
      expect(listed).toContain(page);
    }
  });
  test('the Master agent and the helper turned off are left out', () => {
    expect(ids(ADVANCED, { master: false, helper: false })).not.toContain('master');
    expect(ids(ADVANCED, { master: false, helper: false })).not.toContain('helper');
  });
  test('every page entry has an address', () => {
    for (const e of moreEntries(ADVANCED, { master: true, helper: true })) {
      if (e.kind === 'page') expect(e.path.startsWith('/')).toBe(true);
    }
  });
});

describe('when the bar hides', () => {
  test('the keyboard is up when the visible part is much shorter than the layout', () => {
    expect(keyboardUp(844, 844)).toBe(false);
    // The browser's toolbars coming and going is no keyboard.
    expect(keyboardUp(844, 844 - KEYBOARD_MIN)).toBe(false);
    expect(keyboardUp(844, 500)).toBe(true);
  });
  test('hidden while the keyboard is up or the message box has the focus', () => {
    expect(barHidden({ keyboard: false, boxFocused: false })).toBe(false);
    expect(barHidden({ keyboard: true, boxFocused: false })).toBe(true);
    expect(barHidden({ keyboard: false, boxFocused: true })).toBe(true);
  });
});

describe('the shell', () => {
  test('at a desk it is as before: the column, its toggle, no bar, the same inset', () => {
    expect(shellParts(false)).toEqual({
      sidebar: true,
      toggle: true,
      bar: false,
      inset: 'min-w-0 bg-transparent',
    });
  });
  test('on a phone: no column and no toggle, the bar, the page clear of it', () => {
    const phone = shellParts(true);
    expect(phone.sidebar).toBe(false);
    expect(phone.toggle).toBe(false);
    expect(phone.bar).toBe(true);
    expect(phone.inset.startsWith('min-w-0 bg-transparent')).toBe(true);
    expect(phone.inset).toContain('pb-(--phone-bar)');
  });
});
