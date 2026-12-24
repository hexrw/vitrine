import { describe, expect, test } from 'bun:test';
import { composing, enterMeans, escapes, modEnter } from './composing';

describe('keys while text is being composed or dictated', () => {
  test('Enter sends, Shift+Enter or Alt+Enter is a new line, another key is nothing', () => {
    expect(enterMeans({ key: 'Enter' })).toBe('send');
    expect(enterMeans({ key: 'Enter', keyCode: 13 })).toBe('send');
    expect(enterMeans({ key: 'Enter', shiftKey: true })).toBe('newline');
    expect(enterMeans({ key: 'Enter', altKey: true })).toBe('newline');
    expect(enterMeans({ key: 'a' })).toBeNull();
  });

  test('Enter never sends while composing, nor as Safari confirms one after its end', () => {
    expect(enterMeans({ key: 'Enter', isComposing: true })).toBeNull();
    expect(enterMeans({ key: 'Enter', isComposing: false, keyCode: 229 })).toBeNull();
    expect(composing({ key: 'Enter', keyCode: 229 })).toBe(true);
    expect(composing({ key: 'Enter', keyCode: 13, isComposing: false })).toBe(false);
  });

  test('⌘Enter or Ctrl+Enter where Enter alone is a new line, never while composing', () => {
    expect(modEnter({ key: 'Enter', metaKey: true })).toBe(true);
    expect(modEnter({ key: 'Enter', ctrlKey: true })).toBe(true);
    expect(modEnter({ key: 'Enter' })).toBe(false);
    expect(modEnter({ key: 'Enter', metaKey: true, isComposing: true })).toBe(false);
    expect(modEnter({ key: 'Enter', metaKey: true, keyCode: 229 })).toBe(false);
  });

  test('Esc that ends a composition is not the page’s', () => {
    expect(escapes({ key: 'Escape' })).toBe(true);
    expect(escapes({ key: 'Escape', isComposing: true })).toBe(false);
    expect(escapes({ key: 'Escape', keyCode: 229 })).toBe(false);
    expect(escapes({ key: 'Enter' })).toBe(false);
  });
});
