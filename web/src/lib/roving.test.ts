import { describe, expect, test } from 'bun:test';
import { listStep } from './roving';

describe('moving inside a list that is one Tab stop', () => {
  test('the arrows step and stop at the ends; Home and End jump; nothing else moves', () => {
    expect(listStep(3, 0, 'ArrowDown')).toBe(1);
    expect(listStep(3, 2, 'ArrowDown')).toBe(2);
    expect(listStep(3, 1, 'ArrowUp')).toBe(0);
    expect(listStep(3, 0, 'ArrowUp')).toBe(0);
    expect(listStep(3, 1, 'Home')).toBe(0);
    expect(listStep(3, 0, 'End')).toBe(2);
    // From outside the items (a heading's "+", a row's handle): the first.
    expect(listStep(3, -1, 'ArrowDown')).toBe(0);
    expect(listStep(3, 1, 'ArrowLeft')).toBeNull();
    expect(listStep(0, 0, 'ArrowDown')).toBeNull();
  });
});
