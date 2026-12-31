// What the page says of this machine's load: when its mark shows, and the last hour in a line.
import { describe, expect, test } from 'bun:test';
import type { LoadLevel, LoadPoint, MachineLoad } from '@shared/types';
import { LOAD } from './glossary-load';
import { hourWords, markLevel } from './machine-load';

const T0 = 1_800_000_000_000;
const clock = (at: number) => `+${(at - T0) / 60_000}`;
/** Four readings a minute at each level in turn. */
const hour = (...parts: [LoadLevel, number, number][]): LoadPoint[] => {
  let at = T0;
  return parts.flatMap(([level, minutes, load1]) =>
    Array.from({ length: minutes * 4 }, () => {
      const point = { at, load1, level };
      at += 15_000;
      return point;
    }),
  );
};

describe('the mark', () => {
  const at = (level: MachineLoad['level']) => markLevel({ level } as MachineLoad);
  test('shows only while the machine is not fine', () => {
    expect([at('fine'), at(null), markLevel(undefined)]).toEqual([null, null, null]);
    expect([at('strained'), at('critical')]).toEqual(['strained', 'critical']);
  });
});

describe('the last hour', () => {
  test('a quiet one says its highest load', () => {
    expect(hourWords(hour(['fine', 5, 2.04]), clock)).toBe('fine; highest load 2 at +0');
  });

  test('else how long it was at each level, the worst first', () => {
    expect(hourWords(hour(['fine', 5, 2], ['strained', 12, 9], ['critical', 4, 31]), clock)).toBe(
      `critical for 4 min, strained for 12 min, highest load 31 at +17`,
    );
  });

  test('a time asleep counts for no level', () => {
    const points = hour(['critical', 1, 20]);
    const woken = { at: T0 + 3000_000, load1: 1, level: 'fine' as const };
    expect(hourWords([...points, woken], clock)).toStartWith('critical for 2 min');
  });

  test('nothing read yet says so', () => {
    expect(hourWords([], clock)).toBe(LOAD.hourEmpty);
  });
});
