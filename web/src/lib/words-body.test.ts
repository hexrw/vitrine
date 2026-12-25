import { expect, test } from 'bun:test';
import { LASTING_MAX, wordsBody } from './words-body';

test('words outlive their page up to what a browser allows, counted in bytes', () => {
  expect(wordsBody({ text: 'Fix the cart' })).toEqual({
    body: '{"text":"Fix the cart"}',
    keepalive: true,
  });
  const quotes = 2;
  expect(wordsBody('a'.repeat(LASTING_MAX - quotes)).keepalive).toBe(true);
  expect(wordsBody('a'.repeat(LASTING_MAX - quotes + 1)).keepalive).toBe(false);
  // Two bytes each.
  expect(wordsBody('ř'.repeat(LASTING_MAX / 2)).keepalive).toBe(false);
});
