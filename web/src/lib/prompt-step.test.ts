import { describe, expect, test } from 'bun:test';
import { promptStep } from './prompt-step';

describe('[ and ] between prompts', () => {
  test('by row: from a row between two, and from a prompt itself', () => {
    const prompts = [0, 12, 30].map((at) => ({ key: `p${at}`, at }));
    expect(promptStep(prompts, 14, -1)).toBe('p12');
    expect(promptStep(prompts, 12, -1)).toBe('p0');
    expect(promptStep(prompts, 12, 1)).toBe('p30');
    expect(promptStep(prompts, 0, -1)).toBeNull();
    expect(promptStep(prompts, 30, 1)).toBeNull();
    expect(promptStep(prompts, 40, -1)).toBe('p30');
    expect(promptStep([], 3, -1)).toBeNull();
  });

  test('by place in the view: rows not drawn are above it, the nearest of them the last', () => {
    const above = Number.NEGATIVE_INFINITY;
    const prompts = [
      { key: 'a', at: above },
      { key: 'b', at: above },
      { key: 'c', at: 400 },
    ];
    expect(promptStep(prompts, 0, -1)).toBe('b');
    expect(promptStep(prompts, 0, 1)).toBe('c');
  });
});
