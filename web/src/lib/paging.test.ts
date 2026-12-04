import { describe, expect, test } from 'bun:test';
import { clampPage, pageCount, pageRange } from './paging';

describe('pageCount', () => {
  test('counts whole pages, and one page when there is nothing', () => {
    expect(pageCount(9832, 50)).toBe(197);
    expect(pageCount(100, 50)).toBe(2);
    expect(pageCount(101, 50)).toBe(3);
    expect(pageCount(0, 50)).toBe(1);
  });
});

describe('clampPage', () => {
  test('keeps a page that exists', () => {
    expect(clampPage(0, 1284, 50)).toBe(0);
    expect(clampPage(2, 1284, 50)).toBe(2);
    expect(clampPage(25, 1284, 50)).toBe(25);
  });

  test('a page past the end is the last page (0-based)', () => {
    expect(clampPage(9999, 9832, 50)).toBe(196);
    expect(clampPage(26, 1284, 50)).toBe(25);
  });

  test('with no rows, or a page below zero, it is the first page', () => {
    expect(clampPage(5, 0, 50)).toBe(0);
    expect(clampPage(-3, 100, 50)).toBe(0);
  });
});

describe('pageRange', () => {
  test('names the rows on screen and the total', () => {
    expect(pageRange(0, 50, 1284)).toBe('1–50 of 1,284');
    expect(pageRange(1250, 50, 1284)).toBe('1,251–1,284 of 1,284');
    expect(pageRange(0, 50, 0)).toBe('No rows');
  });

  test('never starts past the total', () => {
    expect(pageRange(499_950, 0, 9832)).toBe('9,832–9,832 of 9,832');
  });
});
