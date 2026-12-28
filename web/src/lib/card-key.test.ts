import { describe, expect, test } from 'bun:test';
import { CARD_KEY_AFTER_MS, pressesCard, spotOf, takesClick } from './card-key';

const press = (over: Partial<Parameters<typeof pressesCard>[0]> = {}) => ({
  key: 'Enter',
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});
const at = {
  focus: 'page',
  written: false,
  covered: false,
  since: 1000,
  now: 1000 + CARD_KEY_AFTER_MS,
} as const;

describe('the key that presses a card’s main button', () => {
  test('⌘Enter, or Ctrl+Enter', () => {
    expect(pressesCard(press(), at)).toBe(true);
    expect(pressesCard(press({ metaKey: false, ctrlKey: true }), at)).toBe(true);
  });

  test('no other key, and not one held down or part of a word being composed', () => {
    for (const over of [
      { metaKey: false },
      { key: 'a' },
      { shiftKey: true },
      { altKey: true },
      { repeat: true },
      { isComposing: true },
    ]) {
      expect(pressesCard(press(over), at)).toBe(false);
    }
  });

  test('from the message box only with nothing in it', () => {
    expect(pressesCard(press(), { ...at, focus: 'message' })).toBe(true);
    expect(pressesCard(press(), { ...at, focus: 'message', written: true })).toBe(false);
    // Text left in the box stops no key pressed elsewhere on the page.
    expect(pressesCard(press(), { ...at, written: true })).toBe(true);
  });

  test('never from another field, or with something open over the card', () => {
    for (const written of [false, true]) {
      expect(pressesCard(press(), { ...at, focus: 'field', written })).toBe(false);
    }
    for (const focus of ['page', 'message'] as const) {
      expect(pressesCard(press(), { ...at, focus, covered: true })).toBe(false);
    }
  });

  test('not in the card’s first half second, and not without a card to answer', () => {
    for (const focus of ['page', 'message'] as const) {
      expect(pressesCard(press(), { ...at, focus, now: at.now - 1 })).toBe(false);
      expect(pressesCard(press(), { ...at, focus, since: null })).toBe(false);
    }
  });
});

describe('a click on a button that comes or moves under the pointer', () => {
  const first = spotOf(undefined, { x: 20, y: 216 }, 1000);

  test('one that has just come takes none for as long as the key waits', () => {
    expect(takesClick(first, 1000)).toBe(false);
    expect(takesClick(first, 1000 + CARD_KEY_AFTER_MS - 1)).toBe(false);
    expect(takesClick(first, 1000 + CARD_KEY_AFTER_MS)).toBe(true);
  });

  test('seen again where it stood, it keeps its time', () => {
    expect(spotOf(first, { x: 20, y: 216.5 }, 5000)).toBe(first);
  });

  test('moved, it waits again: a line gone from over it put another button in its place', () => {
    const moved = spotOf(first, { x: 20, y: 188 }, 5000);
    expect(takesClick(moved, 5000 + CARD_KEY_AFTER_MS - 1)).toBe(false);
    expect(takesClick(moved, 5000 + CARD_KEY_AFTER_MS)).toBe(true);
  });

  test('scrolled by the person, it takes the click at once, unless it is new', () => {
    const scrolled = spotOf(first, { x: 20, y: 100 }, 5000, true);
    expect(scrolled).toEqual({ x: 20, y: 100, since: 1000 });
    expect(takesClick(scrolled, 5000)).toBe(true);
    expect(takesClick(spotOf(undefined, { x: 20, y: 100 }, 5000, true), 5000)).toBe(false);
  });
});
