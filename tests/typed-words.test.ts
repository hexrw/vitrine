// What is typed into a terminal for a session is text and never a key (src/shared/typed-words.ts).
import { expect, test } from 'bun:test';
import { typedWords } from '../src/shared/typed-words.ts';

test('words stay as they are, accents, emoji and line breaks included', () => {
  for (const text of ['Fix the cart', 'Žluťoučký kůň 👩‍💻', 'one\n\n  two\n']) {
    expect(typedWords(text)).toBe(text);
  }
});

test('control characters go, and every kind of line break is one', () => {
  expect(typedWords('a\u001b[201~b\u0015c\u007fd\u009be\u0000')).toBe('a[201~bcde');
  expect(typedWords('one\r\ntwo\rthree')).toBe('one\ntwo\nthree');
});

test('a tab stays among several lines and is a space in a single one', () => {
  expect(typedWords('all:\n\tmake')).toBe('all:\n\tmake');
  expect(typedWords('a\tb')).toBe('a b');
});
