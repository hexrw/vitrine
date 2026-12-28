import { describe, expect, test } from 'bun:test';
import { archivedLine, archivedNote, archivedWhyWords } from './archived';

const NOW = new Date(2026, 11, 10, 15, 0).getTime();
const AT = new Date(2026, 11, 3, 13, 20).getTime();

describe('why and when a session was archived', () => {
  test('by the owner, after days untouched, its temporary folder gone; with the date', () => {
    const at = (why: 'owner' | 'untouched' | 'gone' | 'self' | 'routine') => ({
      archived: true,
      archivedAt: AT,
      archivedWhy: why,
    });
    expect(archivedNote(at('owner'), 30, NOW, 'en-GB')).toBe('Archived by you, 3 Dec, 13:20');
    expect(archivedNote(at('untouched'), 14, NOW, 'en-GB')).toBe(
      'Archived after 14 days untouched, 3 Dec, 13:20',
    );
    expect(archivedNote(at('gone'), 30, NOW, 'en-GB')).toBe(
      'Archived: its temporary folder is gone, 3 Dec, 13:20',
    );
    expect(archivedNote(at('self'), 30, NOW, 'en-GB')).toBe('Archived itself, 3 Dec, 13:20');
    expect(archivedNote(at('routine'), 30, NOW, 'en-GB')).toBe(
      'Archived: older than the runs its routine keeps, 3 Dec, 13:20',
    );
  });

  test('by another session’s command: that session, by its title where one is known', () => {
    const by = (title: string | null) => ({
      archived: true,
      archivedAt: AT,
      archivedWhy: 'owner' as const,
      archivedFrom: { by: 'session' as const, sessionId: 's-cart', title },
    });
    expect(archivedNote(by('Fix the cart'), 30, NOW, 'en-GB')).toBe(
      'Archived by the session “Fix the cart”, 3 Dec, 13:20',
    );
    expect(archivedWhyWords(by(null), 30)).toBe('Archived by another session');
  });

  test('archived before the reason was kept: by the owner, no date; not archived: nothing', () => {
    expect(archivedWhyWords({ archivedWhy: null }, 30)).toBe('Archived by you');
    expect(archivedNote({ archived: true, archivedAt: null, archivedWhy: null }, 30, NOW)).toBe(
      'Archived by you',
    );
    expect(archivedNote({ archived: false, archivedAt: null, archivedWhy: null }, 30, NOW)).toBe(
      null,
    );
  });
});

describe('the session page’s archived line', () => {
  test('archived: why and when, with Bring back as its one action', () => {
    const line = archivedLine(
      { archived: true, archivedAt: AT, archivedWhy: 'owner' },
      30,
      NOW,
      'en-GB',
    );
    expect(line).toEqual({ text: 'Archived by you, 3 Dec, 13:20', action: 'Bring back' });
    expect(archivedLine({ archived: true, archivedAt: null, archivedWhy: null }, 30, NOW)).toEqual({
      text: 'Archived by you',
      action: 'Bring back',
    });
  });

  test('not archived: no line, so nothing on the page offers to bring it back', () => {
    expect(archivedLine({ archived: false, archivedAt: AT, archivedWhy: 'owner' }, 30, NOW)).toBe(
      null,
    );
  });
});
