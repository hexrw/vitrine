import { describe, expect, test } from 'bun:test';
import { crossFades } from './cross-fade';

describe('which moves cross-fade', () => {
  test('from one page to another only; never within one page', () => {
    expect(crossFades('/', '/sessions/abc')).toBe(true);
    expect(crossFades('/sessions/abc', '/todo')).toBe(true);
    expect(crossFades('/sessions/abc', '/session/abc')).toBe(true);
    expect(crossFades(null, '/sessions')).toBe(true);
    // Another session on the Sessions page: its box must never show the one left behind.
    expect(crossFades('/sessions/abc', '/sessions/def')).toBe(false);
    expect(crossFades('/sessions', '/sessions/def')).toBe(false);
    expect(crossFades('/skills/one', '/skills/two')).toBe(false);
    expect(crossFades('/todo', '/todo')).toBe(false);
  });
});
