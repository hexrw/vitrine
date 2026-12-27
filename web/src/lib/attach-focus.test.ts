import { describe, expect, test } from 'bun:test';
import { attachTakesFocus } from './attach-focus';

describe('a terminal that attaches', () => {
  test('takes the focus from the page itself, and keeps its own', () => {
    expect(attachTakesFocus({ kind: 'page' })).toBe(true);
    expect(attachTakesFocus({ kind: 'terminal' })).toBe(true);
  });

  test('takes it from what opened it, also when the person came back to that', () => {
    expect(attachTakesFocus({ kind: 'control', opener: true, moved: false })).toBe(true);
    expect(attachTakesFocus({ kind: 'control', opener: true, moved: true })).toBe(true);
  });

  test('takes it from a control a closing dialog gave it back to', () => {
    expect(attachTakesFocus({ kind: 'control', opener: false, moved: false })).toBe(true);
  });

  test('leaves it on a control the person has gone to since', () => {
    expect(attachTakesFocus({ kind: 'control', opener: false, moved: true })).toBe(false);
  });
});
