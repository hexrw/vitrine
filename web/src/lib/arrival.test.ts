import { describe, expect, test } from 'bun:test';
import { type Arrival, openedFromOutside } from './arrival';

const load = (over: Partial<Arrival> = {}): Arrival => ({
  path: '/sessions/h1',
  origin: 'http://localhost:4747',
  referrer: '',
  navigation: 'navigate',
  shownBefore: false,
  ...over,
});

describe('a tab opened on a session from outside Vitrine', () => {
  test('a command or another app’s link: the session its address names', () => {
    expect(openedFromOutside(load())).toBe('h1');
    expect(openedFromOutside(load({ referrer: 'https://chat.example.net/room' }))).toBe('h1');
    // Another port of this Mac, such as a page a session serves, is outside too.
    expect(openedFromOutside(load({ referrer: 'http://localhost:47470/' }))).toBe('h1');
    expect(openedFromOutside(load({ path: '/sessions/a%20b/' }))).toBe('a b');
  });

  test('the old address, and one in other letters: they open the same session, so the same rule', () => {
    expect(openedFromOutside(load({ path: '/terminals/h1' }))).toBe('h1');
    expect(openedFromOutside(load({ path: '/Sessions/h1' }))).toBe('h1');
    expect(openedFromOutside(load({ path: '/terminals/h1', shownBefore: true }))).toBeNull();
    expect(openedFromOutside(load({ path: '/terminals' }))).toBeNull();
  });

  test('Vitrine’s own link in a new tab, and a tab that has shown Vitrine: not from outside', () => {
    expect(openedFromOutside(load({ referrer: 'http://localhost:4747/todo' }))).toBeNull();
    expect(openedFromOutside(load({ shownBefore: true }))).toBeNull();
  });

  test('a reload, back or forward, and a tab put back: not from outside, whatever led there first', () => {
    for (const navigation of ['reload', 'back_forward']) {
      expect(openedFromOutside(load({ navigation }))).toBeNull();
      expect(
        openedFromOutside(load({ navigation, referrer: 'https://chat.example.net/room' })),
      ).toBeNull();
    }
  });

  test('an address that names no session: nothing to leave asleep', () => {
    for (const path of ['/', '/sessions', '/sessions/', '/s/h1', '/sessions/h1/more']) {
      expect(openedFromOutside(load({ path }))).toBeNull();
    }
  });
});
