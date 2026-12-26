import { describe, expect, test } from 'bun:test';
import { CARD_KEY_AFTER_MS, pressesCard } from './card-key';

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
