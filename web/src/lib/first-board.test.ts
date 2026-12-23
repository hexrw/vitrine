import { expect, test } from 'bun:test';
import { briefFirst } from './first-board';

test('the brief board first: a phone opening on the Sessions list, once', () => {
  const s = { phone: true, pathname: '/sessions', cached: false };
  expect(briefFirst(s)).toBe(true);
  expect(briefFirst({ ...s, pathname: '/sessions/' })).toBe(true);
  expect(briefFirst({ ...s, phone: false })).toBe(false);
  expect(briefFirst({ ...s, cached: true })).toBe(false);
  for (const pathname of ['/', '/sessions/h1', '/todo', '/inbox', '/everything', '/s/c1']) {
    expect(briefFirst({ ...s, pathname })).toBe(false);
  }
});
