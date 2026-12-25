import { describe, expect, test } from 'bun:test';
import type { TerminalSize } from './terminal-protocol';
import { holdsInput, mayClaimSize, type SizeAsk, type SizeViewer } from './terminal-size';

const ASKS: SizeAsk[] = ['attach', 'again', 'focus', 'pressed', 'box', 'heard', 'phone'];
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
    ['shown, with the keys', { focused: true }, ['attach', 'again', 'focus', 'pressed', 'box']],
    ['shown, no size told, without the keys', { told: false }, ['attach', 'focus', 'pressed']],
    [
      'shown, no size told, with the keys',
      { told: false, focused: true },
      ['attach', 'again', 'focus', 'pressed', 'box', 'heard'],
    ],
    ['a paired device', { device: true, told: false }, ['phone']],
    ['a paired device with the keys', { device: true, told: false, focused: true }, ['phone']],
  ];
  for (const [name, over, asks] of table) {
    test(name, () => expect(allowed(over)).toEqual(asks));
  }

  test('after a restart of the server only the view with the keys sizes the terminal, in any order', () => {
    const wide = { size: { cols: 67, rows: 55 }, focused: true };
    const narrow = { size: { cols: 63, rows: 55 }, focused: false };
    const after = (views: { size: TerminalSize; focused: boolean }[]) =>
      views.reduce(
        (now, v) => (mayClaimSize(viewer({ focused: v.focused }), 'again') ? v.size : now),
        wide.size,
      );
    expect(after([wide, narrow])).toEqual(wide.size);
    expect(after([narrow, wide])).toEqual(wide.size);
    // Nobody types: every view leaves the terminal at the size it had.
    expect(after([{ ...wide, focused: false }, narrow])).toEqual(wide.size);
    // The narrow one then takes the keys: its size, which it told no more since the restart.
    expect(mayClaimSize(viewer({ focused: true, told: false }), 'focus')).toBe(true);
  });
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
