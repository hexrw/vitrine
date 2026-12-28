import { describe, expect, test } from 'bun:test';
import { attachTakesFocus, terminalTakesFocus } from './attach-focus';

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

describe('a terminal asked for', () => {
  const page = { kind: 'page' } as const;
  const button = { kind: 'control', opener: true, moved: false } as const;
  const elsewhere = { kind: 'control', opener: false, moved: true } as const;

  test('takes the focus: what showed it has gone with it, or still has the focus', () => {
    // Show the terminal in the chat's note, which goes with the chat; the views' switch.
    expect(terminalTakesFocus({ asked: true, opens: false, held: page })).toBe(true);
    expect(terminalTakesFocus({ asked: true, opens: false, held: button })).toBe(true);
  });

  test('leaves it on a control the person has gone to since asking', () => {
    expect(terminalTakesFocus({ asked: true, opens: false, held: elsewhere })).toBe(false);
  });

  test('not asked for, takes it only as what the page opened on', () => {
    expect(terminalTakesFocus({ asked: false, opens: false, held: page })).toBe(false);
    expect(terminalTakesFocus({ asked: false, opens: false, held: button })).toBe(false);
    expect(terminalTakesFocus({ asked: false, opens: true, held: page })).toBe(true);
    expect(terminalTakesFocus({ asked: false, opens: true, held: elsewhere })).toBe(false);
  });
});
