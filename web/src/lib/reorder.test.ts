import { describe, expect, test } from 'bun:test';
import { moveId, stepId } from './reorder';

describe('moveId', () => {
  test('puts the moved id where the one it was dropped on was', () => {
    expect(moveId([1, 2, 3, 4], 1, 3)).toEqual([2, 3, 1, 4]);
    expect(moveId([1, 2, 3, 4], 4, 2)).toEqual([1, 4, 2, 3]);
  });

  test('changes nothing for a drop on itself or an unknown id', () => {
    expect(moveId([1, 2, 3], 2, 2)).toEqual([1, 2, 3]);
    expect(moveId([1, 2, 3], 9, 2)).toEqual([1, 2, 3]);
  });
});

describe('stepId', () => {
  // The page's order, and the run of items shown together that the step stays inside.
  const all = [10, 11, 12, 13, 14];
  const run = [11, 13, 14];

  test('swaps an item with its neighbour in the run shown', () => {
    expect(stepId(all, run, 13, -1)).toEqual([10, 13, 11, 12, 14]);
    expect(stepId(all, run, 13, 1)).toEqual([10, 11, 12, 14, 13]);
  });

  test('is null at either end of the run', () => {
    expect(stepId(all, run, 11, -1)).toBe(null);
    expect(stepId(all, run, 14, 1)).toBe(null);
  });
});
