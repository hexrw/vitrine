import { describe, expect, test } from 'bun:test';
import { currentSection, sectionAnchors, slugify } from './anchors';

describe('slugify', () => {
  test('lowercases and joins words with dashes', () => {
    expect(slugify('Assignments tab (1440 px)')).toBe('assignments-tab-1440-px');
  });

  test('drops accents, ampersands and punctuation', () => {
    expect(slugify('Deposits & Payments, cap reached')).toBe('deposits-payments-cap-reached');
    expect(slugify('Café: après')).toBe('cafe-apres');
  });

  test('falls back to "section" when nothing is left', () => {
    expect(slugify('***')).toBe('section');
    expect(slugify('')).toBe('section');
  });

  test('keeps anchors short', () => {
    expect(slugify('a'.repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe('sectionAnchors', () => {
  test('gives each section its own anchor, numbering repeats', () => {
    expect(sectionAnchors(['Before', 'After', 'before!'])).toEqual(['before', 'after', 'before-2']);
  });

  test('names the group without a section', () => {
    expect(sectionAnchors([null, 'Pricing'])).toEqual(['not-in-a-section', 'pricing']);
  });

  test('never collides with an anchor it already gave', () => {
    expect(sectionAnchors(['a', 'a', 'a-2'])).toEqual(['a', 'a-2', 'a-2-2']);
  });
});

describe('currentSection', () => {
  test('is the last section whose top has passed the line', () => {
    expect(currentSection([0, 400, 900], 100, false)).toBe(0);
    expect(currentSection([0, 400, 900], 400, false)).toBe(1);
    expect(currentSection([0, 400, 900], 899, false)).toBe(1);
  });

  test('is -1 while every section is still below the line', () => {
    expect(currentSection([300, 700], 100, false)).toBe(-1);
  });

  test('is the last section at the end of the page, however short it is', () => {
    expect(currentSection([0, 400, 900], 500, true)).toBe(2);
  });

  test('is -1 without sections', () => {
    expect(currentSection([], 0, true)).toBe(-1);
  });
});
