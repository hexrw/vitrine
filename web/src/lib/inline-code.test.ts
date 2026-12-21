import { describe, expect, test } from 'bun:test';
import { codeParts } from './inline-code';

describe('inline code in words', () => {
  test('a refusal’s “what to do”: the backticked command is code, the rest plain', () => {
    expect(codeParts('See what with `tailscale serve status`; remove it yourself.')).toEqual([
      { text: 'See what with ', code: false },
      { text: 'tailscale serve status', code: true },
      { text: '; remove it yourself.', code: false },
    ]);
  });

  test('two commands, one at the end', () => {
    expect(codeParts('Try again; run `x off` and look with `x status`')).toEqual([
      { text: 'Try again; run ', code: false },
      { text: 'x off', code: true },
      { text: ' and look with ', code: false },
      { text: 'x status', code: true },
    ]);
  });

  test('no backticks, a lone one, an empty pair: all plain, as typed', () => {
    expect(codeParts('Open the app, then try again.')).toEqual([
      { text: 'Open the app, then try again.', code: false },
    ]);
    expect(codeParts('It’s a `half quote')).toEqual([{ text: 'It’s a `half quote', code: false }]);
    expect(codeParts('An empty `` pair')).toEqual([{ text: 'An empty `` pair', code: false }]);
    expect(codeParts('')).toEqual([]);
  });
});
