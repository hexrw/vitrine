import { describe, expect, test } from 'bun:test';
import {
  allowShortcut,
  EMPTY_SEQUENCE,
  feedKey,
  isTyping,
  type KeyPress,
  keyName,
  rovingStep,
  SEQUENCE_MS,
} from './keys';

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe('isTyping', () => {
  test('is true in text fields, text areas, selects and editable content', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTyping({ tagName: 'input', type: 'text' })).toBe(true);
    expect(isTyping({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTyping({ tagName: 'SELECT' })).toBe(true);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  test('is false on buttons, checkboxes and the page', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTyping({ tagName: 'BUTTON', type: 'button' })).toBe(false);
    expect(isTyping({ tagName: 'A' })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('keyName', () => {
  test('names letters in lower case, whatever Shift or Caps Lock say', () => {
    expect(keyName(press('j'))).toBe('j');
    expect(keyName(press('J', { shiftKey: true }))).toBe('j');
  });

  test('keeps characters typed with Shift, and names the space bar', () => {
    expect(keyName(press('?', { shiftKey: true }))).toBe('?');
    expect(keyName(press('<', { shiftKey: true }))).toBe('<');
    expect(keyName(press(' '))).toBe('Space');
    expect(keyName(press('ArrowDown'))).toBe('ArrowDown');
  });
});

describe('allowShortcut', () => {
  const page = { tagName: 'BODY' };

  test('lets a plain key through on the page', () => {
    expect(allowShortcut(press('j'), page, false)).toBe(true);
    expect(allowShortcut(press('?', { shiftKey: true }), page, false)).toBe(true);
  });

  test('never fires while typing, with a dialog open, or with a modifier held', () => {
    expect(allowShortcut(press('j'), { tagName: 'INPUT', type: 'search' }, false)).toBe(false);
    expect(allowShortcut(press('j'), page, true)).toBe(false);
    expect(allowShortcut(press('k', { metaKey: true }), page, false)).toBe(false);
    expect(allowShortcut(press('b', { ctrlKey: true }), page, false)).toBe(false);
    expect(allowShortcut(press('h', { altKey: true }), page, false)).toBe(false);
  });

  test('ignores keys pressed while composing text', () => {
    expect(allowShortcut({ ...press('j'), isComposing: true }, page, false)).toBe(false);
  });
});

describe('feedKey', () => {
  const bindings = ['j', 'k', '?', 'g b', 'g t'];

  test('matches a single key at once', () => {
    expect(feedKey(EMPTY_SEQUENCE, 'j', 0, bindings).match).toBe('j');
  });

  test('waits after the first key of a sequence, then matches the whole', () => {
    const first = feedKey(EMPTY_SEQUENCE, 'g', 0, bindings);
    expect(first.match).toBeNull();
    expect(first.pending).toBe(true);
    const second = feedKey(first.state, 't', 500, bindings);
    expect(second.match).toBe('g t');
    expect(second.state).toEqual(EMPTY_SEQUENCE);
  });

  test('forgets a sequence left too long', () => {
    const first = feedKey(EMPTY_SEQUENCE, 'g', 0, bindings);
    const late = feedKey(first.state, 'b', SEQUENCE_MS + 1, bindings);
    expect(late.match).toBeNull();
    expect(late.pending).toBe(false);
  });

  test('a key that does not continue the sequence counts on its own', () => {
    const first = feedKey(EMPTY_SEQUENCE, 'g', 0, bindings);
    expect(feedKey(first.state, 'j', 100, bindings).match).toBe('j');
  });

  test('an unbound key matches nothing', () => {
    const result = feedKey(EMPTY_SEQUENCE, 'x', 0, bindings);
    expect(result.match).toBeNull();
    expect(result.pending).toBe(false);
  });
});

describe('a row of toggles', () => {
  test('the arrows step through it and loop, Home and End go to its ends', () => {
    expect(rovingStep(press('ArrowRight'), 0, 2)).toBe(1);
    expect(rovingStep(press('ArrowDown'), 1, 2)).toBe(0);
    expect(rovingStep(press('ArrowLeft'), 0, 2)).toBe(1);
    expect(rovingStep(press('ArrowUp'), 2, 3)).toBe(1);
    expect(rovingStep(press('Home'), 2, 3)).toBe(0);
    expect(rovingStep(press('End'), 0, 3)).toBe(2);
    // Other keys, a modifier, or nowhere to go: left to the toggle and the page.
    expect(rovingStep(press(' '), 0, 2)).toBeNull();
    expect(rovingStep(press('ArrowRight', { shiftKey: true }), 0, 2)).toBeNull();
    expect(rovingStep(press('ArrowRight'), 0, 1)).toBeNull();
    expect(rovingStep(press('ArrowRight'), -1, 2)).toBeNull();
  });
});
