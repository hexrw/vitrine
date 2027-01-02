import { describe, expect, test } from 'bun:test';
import {
  detailPlace,
  LIST_DETAIL,
  listDetailKey,
  listDetailWidth,
  listDragged,
} from './list-detail';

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

  test('a drag stays in the bounds, and leaves the detail its least', () => {
    expect(listDragged(300.4, 1400)).toBe(300);
    expect(listDragged(120, 1400)).toBe(LIST_DETAIL.min);
    expect(listDragged(900, 1400)).toBe(LIST_DETAIL.max);
    expect(listDragged(900, 860)).toBe(860 - LIST_DETAIL.detail - 1);
  });

  test('the arrow keys, Home and End move the line; no other key does', () => {
    expect(listDetailKey('ArrowLeft', false, 440, 1400)).toBe(424);
    expect(listDetailKey('ArrowRight', true, 440, 1400)).toBe(504);
    expect(listDetailKey('Home', false, 440, 1400)).toBe(LIST_DETAIL.min);
    expect(listDetailKey('End', false, 440, 1400)).toBe(LIST_DETAIL.max);
    expect(listDetailKey('Tab', false, 440, 1400)).toBeNull();
  });
});
