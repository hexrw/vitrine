import { describe, expect, test } from 'bun:test';
import type { StorageGroup } from '@shared/types';
import { RESTORE_COMMAND, share, topGroups } from './storage';

const group = (key: string, bytes: number, items = 1): StorageGroup => ({
  key,
  label: key.toUpperCase(),
  bytes,
  items,
});

describe('share', () => {
  test('a whole percent, with a floor for a sliver that is not zero', () => {
    expect(share(50, 200)).toBe('25%');
    expect(share(1, 1000)).toBe('<1%');
    expect(share(0, 1000)).toBe('0%');
    expect(share(5, 0)).toBe('0%');
  });
});

describe('topGroups', () => {
  test('keeps the largest and folds the rest into one', () => {
    const groups = [group('a', 50, 2), group('b', 30), group('c', 15), group('d', 5, 4)];
    expect(topGroups(groups, 2)).toEqual([
      group('a', 50, 2),
      group('b', 30),
      { key: 'other', label: '2 more', bytes: 20, items: 5 },
    ]);
    expect(topGroups(groups, 4)).toEqual(groups);
  });

  test('orders by size first', () => {
    expect(topGroups([group('s', 1), group('l', 9)], 5).map((g) => g.key)).toEqual(['l', 's']);
  });
});

describe('RESTORE_COMMAND', () => {
  test('restores the newest backup in Downloads', () => {
    expect(RESTORE_COMMAND).toBe(
      'vitrine restore "$(ls -t ~/Downloads/vitrine-backup-*.tar | head -n 1)"',
    );
  });
});
