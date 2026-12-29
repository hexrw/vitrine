import { describe, expect, test } from 'bun:test';
import { detailPlace, LIST_DETAIL, listDetailWidth } from './list-detail';

describe('a list and its detail', () => {
  const frame = { width: 1080, from: LIST_DETAIL.from, under: false, phone: false };

  test('side by side from 860 px of the frame, not of the window', () => {
    expect(detailPlace(frame)).toBe('beside');
    expect(detailPlace({ ...frame, width: 860 })).toBe('beside');
    expect(detailPlace({ ...frame, width: 859 })).toBe('page');
  });

  test('narrower, under its line where the list draws it there; on a phone always a page', () => {
    expect(detailPlace({ ...frame, width: 664, under: true })).toBe('under');
    for (const width of [390, 900]) {
      expect(detailPlace({ ...frame, width, under: true, phone: true })).toBe('page');
    }
  });

  test('both fit at the narrowest frame that shows both', () => {
    expect(LIST_DETAIL.width + LIST_DETAIL.detail).toBeLessThan(LIST_DETAIL.from);
  });

  test('the width it was dragged to, in bounds; else its own', () => {
    expect(listDetailWidth('500')).toBe(500);
    expect(listDetailWidth('900')).toBe(LIST_DETAIL.max);
    expect(listDetailWidth('100')).toBe(LIST_DETAIL.min);
    for (const none of [null, '', 'nonsense', '0']) expect(listDetailWidth(none)).toBe(440);
  });
});
