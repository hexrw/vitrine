import { describe, expect, test } from 'bun:test';
import { type ComputerRow, computerGroups, computerState } from './computer-rows';

const row = (key: string, computer: string, over: Partial<ComputerRow> = {}): ComputerRow => ({
  key,
  title: key,
  state: 'idle',
  needsYou: false,
  computer,
  href: `https://${computer}.example.net/sessions/${key}`,
  ...over,
});

describe('sessions of another computer in the list', () => {
  test('a heading per computer, by name, each with its own rows', () => {
    const groups = computerGroups([row('a', 'studio'), row('b', 'Laptop'), row('c', 'studio')]);
    expect(groups.map((g) => [g.key, g.computer, g.rows.map((r) => r.key)])).toEqual([
      ['c:Laptop', 'Laptop', ['b']],
      ['c:studio', 'studio', ['a', 'c']],
    ]);
    expect(computerGroups([])).toEqual([]);
  });

  test('what needs the owner comes first and is counted; the rest keep their order', () => {
    const [group] = computerGroups([
      row('a', 'studio', { state: 'working' }),
      row('b', 'studio'),
      row('c', 'studio', { state: 'needs' }),
      row('d', 'studio', { needsYou: true, state: 'sleeping' }),
    ]);
    expect(group?.rows.map((r) => r.key)).toEqual(['c', 'd', 'a', 'b']);
    expect(group?.needs).toBe(2);
  });

  test('a fold is kept by the group’s key, as the list keeps its own', () => {
    const rows = [row('a', 'studio'), row('b', 'laptop')];
    expect(computerGroups(rows, ['c:studio', 'p:1']).map((g) => g.collapsed)).toEqual([
      false,
      true,
    ]);
  });

  test('a state this version does not know reads as idle', () => {
    expect(computerState({ state: 'dreaming', needsYou: false })).toBe('idle');
    expect(computerState({ state: 'working', needsYou: false })).toBe('working');
    expect(computerState({ state: 'dreaming', needsYou: true })).toBe('needs');
  });
});
