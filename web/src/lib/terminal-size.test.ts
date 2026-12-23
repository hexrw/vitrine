import { describe, expect, test } from 'bun:test';
import { holdsInput, mayClaimSize, type SizeAsk, type SizeViewer } from './terminal-size';

const ASKS: SizeAsk[] = ['attach', 'focus', 'pressed', 'box', 'heard', 'phone'];
const viewer = (over: Partial<SizeViewer> = {}): SizeViewer => ({
  hidden: false,
  device: false,
  focused: false,
  told: true,
  ...over,
});
const allowed = (over: Partial<SizeViewer>) =>
  ASKS.filter((ask) => mayClaimSize(viewer(over), ask));

describe('mayClaimSize', () => {
  test('the terminal under the chat never says a size, whoever looks and whatever happens', () => {
    for (const device of [false, true])
      for (const focused of [false, true])
        for (const told of [false, true])
          expect(allowed({ hidden: true, device, focused, told })).toEqual([]);
  });

  const table: [string, Partial<SizeViewer>, SizeAsk[]][] = [
    ['shown, without the keys', {}, ['attach', 'focus', 'pressed']],
    ['shown, with the keys', { focused: true }, ['attach', 'focus', 'pressed', 'box']],
    ['shown, no size told, without the keys', { told: false }, ['attach', 'focus', 'pressed']],
    [
      'shown, no size told, with the keys',
      { told: false, focused: true },
      ['attach', 'focus', 'pressed', 'box', 'heard'],
    ],
    ['a paired device', { device: true, told: false }, ['phone']],
    ['a paired device with the keys', { device: true, told: false, focused: true }, ['phone']],
  ];
  for (const [name, over, asks] of table) {
    test(name, () => expect(allowed(over)).toEqual(asks));
  }
});

describe('holdsInput', () => {
  const desk = { cols: 141, rows: 48 };
  const small = { cols: 49, rows: 44 };

  test('a shown terminal always types', () => {
    expect(holdsInput(false, desk, small)).toBe(false);
    expect(holdsInput(false, null, small)).toBe(false);
  });

  test('a hidden one answers unless that would bring its old size back', () => {
    expect(holdsInput(true, null, small)).toBe(false);
    expect(holdsInput(true, desk, { ...desk })).toBe(false);
    expect(holdsInput(true, desk, small)).toBe(true);
  });
});
