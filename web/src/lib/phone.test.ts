import { describe, expect, test } from 'bun:test';
import type { ModeContext } from './modes';
import {
  BAR_ENTRIES,
  barePage,
  barHidden,
  barPlace,
  isPhoneLandscape,
  isPhoneLayout,
  KEYBOARD_MIN,
  keyboardUp,
  moreEntries,
  moreGroups,
  PHONE_WIDTH,
  sessionOpen,
  shellParts,
} from './phone';

const SIMPLE: ModeContext = { mode: 'simple', vault: false };
const SIMPLE_VAULT: ModeContext = { mode: 'simple', vault: true };
const ADVANCED: ModeContext = { mode: 'advanced', vault: false };

describe('isPhoneLayout', () => {
  test('a touch screen narrower than 640 px is a phone', () => {
    expect(isPhoneLayout({ coarse: true, width: 390, short: 390 })).toBe(true);
    expect(isPhoneLayout({ coarse: true, width: PHONE_WIDTH - 1, short: 600 })).toBe(true);
  });
  test('a narrow desktop window and a tablet keep the desk layout', () => {
    expect(isPhoneLayout({ coarse: false, width: 390, short: 390 })).toBe(false);
    expect(isPhoneLayout({ coarse: true, width: 820, short: 820 })).toBe(false);
    expect(isPhoneLayout({ coarse: true, width: PHONE_WIDTH, short: 600 })).toBe(false);
    expect(isPhoneLayout({ coarse: false, width: 1440, short: 900 })).toBe(false);
  });
  test('a phone on its side stays a phone', () => {
    expect(isPhoneLayout({ coarse: true, width: 844, short: 390 })).toBe(true);
    expect(isPhoneLayout({ coarse: true, width: 956, short: 440 })).toBe(true);
    // A desk's window as short has a fine pointer.
    expect(isPhoneLayout({ coarse: false, width: 844, short: 390 })).toBe(false);
  });
  test('a laptop paired through remote access has a desk’s screen and pointer', () => {
    expect(isPhoneLayout({ coarse: false, width: 1440, short: 900 })).toBe(false);
    expect(isPhoneLayout({ coarse: false, width: 600, short: 900 })).toBe(false);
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
    expect(barPlace('/blocked')).toBe('more');
    expect(barPlace('/sessionsx')).toBe('more');
    expect(barPlace('/todos')).toBe('more');
  });
});

describe("More's sheet", () => {
  const ids = (ctx: ModeContext, on = { master: true, helper: true }): string[] =>
    moreEntries(ctx, on).map((e) => (e.kind === 'action' ? e.id : e.page));
  test('the simple mode: pages first, Search and Settings before the rest, then what it does', () => {
    const groups = moreGroups(SIMPLE, { master: true, helper: true });
    expect(groups.map((g) => g.id)).toEqual(['pages', 'actions']);
    expect(ids(SIMPLE)).toEqual([
      'search',
      'settings',
      'map',
      'usage',
      'blocked',
      'guide',
      'newSession',
      'helper',
      'theme',
      'refresh',
    ]);
  });
  test('nothing the column offered at a phone’s width is lost: the palette, which Search opens, and the theme are in More in every mode', () => {
    for (const ctx of [SIMPLE, SIMPLE_VAULT, ADVANCED]) {
      expect(ids(ctx).filter((id) => id === 'search')).toHaveLength(1);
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
  test('the Guide and what was refused are there in both modes', () => {
    for (const ctx of [SIMPLE, ADVANCED])
      for (const page of ['guide', 'blocked']) expect(ids(ctx)).toContain(page);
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

describe('a phone on its side', () => {
  const side = (width: number, height: number, phone = true) =>
    isPhoneLandscape({ phone, width, height });
  test('wide and no taller than a phone is wide', () => {
    expect(side(844, 390)).toBe(true);
    expect(side(568, 320)).toBe(true);
    expect(side(390, 844)).toBe(false);
    // A keyboard that shortens an upright phone's window does not turn it.
    expect(side(412, 390)).toBe(false);
    // A tablet, and a desk's window.
    expect(side(1180, 820)).toBe(false);
    expect(side(844, 390, false)).toBe(false);
  });
  test('the bar hides while a session is open, and only then', () => {
    expect(sessionOpen('/sessions/h1')).toBe(true);
    expect(sessionOpen('/terminals/h1')).toBe(true);
    for (const path of ['/sessions', '/sessions/', '/s/c1', '/todo', '/']) {
      expect(sessionOpen(path)).toBe(false);
    }
    const s = { keyboard: false, boxFocused: false };
    expect(barHidden({ ...s, landscapeSession: true })).toBe(true);
    expect(barHidden({ ...s, landscapeSession: false })).toBe(false);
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
  test('around the needs-you panel: nothing, on a phone too', () => {
    for (const phone of [false, true]) {
      expect(shellParts(phone, true)).toEqual({
        sidebar: false,
        toggle: false,
        bar: false,
        inset: 'min-w-0 bg-transparent',
      });
    }
    expect(['/panel', '/panel/', '/capture'].every(barePage)).toBe(true);
    expect(['/', '/todo', '/panels', '/s/panel', '/sessions/panel'].some(barePage)).toBe(false);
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
