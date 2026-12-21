import { describe, expect, test } from 'bun:test';
import { parseSidebarVariant } from './sidebar-variant';

describe('the sidebar variant flag', () => {
  test('only a, b and c', () => {
    expect(parseSidebarVariant('?sidebar=a')).toBe('a');
    expect(parseSidebarVariant('?sidebar=b')).toBe('b');
    expect(parseSidebarVariant('?pane=chat&sidebar=c')).toBe('c');
  });

  test('anything else is none', () => {
    for (const search of [
      '',
      '?',
      '?sidebar=',
      '?sidebar=d',
      '?sidebar=A',
      '?sidebar=ab',
      '?xsidebar=a',
      '?sidebar=a%20',
    ]) {
      expect(parseSidebarVariant(search)).toBeNull();
    }
  });
});
