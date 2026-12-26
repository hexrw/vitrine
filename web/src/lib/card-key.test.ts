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
const at = { typing: false, covered: false, since: 1000, now: 1000 + CARD_KEY_AFTER_MS };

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

  test('never while the person types, or with something open over the card', () => {
    expect(pressesCard(press(), { ...at, typing: true })).toBe(false);
    expect(pressesCard(press(), { ...at, covered: true })).toBe(false);
  });

  test('not in the card’s first half second, and not without a button to press', () => {
    expect(pressesCard(press(), { ...at, now: at.now - 1 })).toBe(false);
    expect(pressesCard(press(), { ...at, since: null })).toBe(false);
  });
});
