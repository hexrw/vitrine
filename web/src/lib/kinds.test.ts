import { describe, expect, test } from 'bun:test';
import { countItems, countLabel, groupCounts, groupOf, isItemKind, totalCount } from './kinds';

describe('groupOf', () => {
  test('puts pages, PDFs, text and other files together', () => {
    expect(groupOf('pdf')).toBe('file');
    expect(groupOf('html')).toBe('file');
    expect(groupOf('text')).toBe('file');
    expect(groupOf('file')).toBe('file');
    expect(groupOf('image')).toBe('image');
  });
});

describe('groupCounts', () => {
  test('sums kinds per group and leaves empty groups out', () => {
    const groups = groupCounts({ image: 3, pdf: 1, text: 2, link: 1 });
    expect(groups.map((g) => [g.key, g.n])).toEqual([
      ['image', 3],
      ['file', 3],
      ['link', 1],
    ]);
  });
});

describe('countLabel', () => {
  test('says one or many', () => {
    const [image] = groupCounts({ image: 1 });
    if (!image) throw new Error('expected a group');
    expect(countLabel(image, 1)).toBe('1 screenshot');
    expect(countLabel(image, 4)).toBe('4 screenshots');
  });
});

describe('countItems and totalCount', () => {
  test('count items by kind and in all', () => {
    const counts = countItems([{ kind: 'image' }, { kind: 'image' }, { kind: 'note' }]);
    expect(counts).toEqual({ image: 2, note: 1 });
    expect(totalCount(counts)).toBe(3);
    expect(totalCount({})).toBe(0);
  });
});

describe('isItemKind', () => {
  test('knows the item kinds and nothing else', () => {
    expect(isItemKind('image')).toBe(true);
    expect(isItemKind('note')).toBe(true);
    expect(isItemKind('toString')).toBe(false);
    expect(isItemKind('other')).toBe(false);
  });
});
