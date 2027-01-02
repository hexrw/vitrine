import { describe, expect, test } from 'bun:test';
import { FROM_HINTS } from '@shared/sent-hint';
import { pageHints } from './sent-from';

describe('what the page says of where it is shown', () => {
  test('nothing at a desk in a browser, and each sign by its own word', () => {
    expect(pageHints({ desktop: false, width: 1280, touches: 0 })).toBe('');
    expect(pageHints({ desktop: true, width: 1280, touches: 0 })).toBe('desktop');
    expect(pageHints({ desktop: false, width: 393, touches: 5 })).toBe('narrow,touch');
    expect(pageHints({ desktop: false, width: 1024, touches: 5 })).toBe('touch');
  });

  test('a narrow window is narrow, and one of no width yet says nothing', () => {
    expect(pageHints({ desktop: true, width: 420, touches: 0 })).toBe('desktop,narrow');
    expect(pageHints({ desktop: false, width: 0, touches: 0 })).toBe('');
  });

  test('only words the server knows', () => {
    const all = pageHints({ desktop: true, width: 393, touches: 5 }).split(',');
    expect(all).toEqual([...FROM_HINTS]);
  });
});
