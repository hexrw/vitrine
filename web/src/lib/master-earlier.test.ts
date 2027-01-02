// The list of the master's earlier conversations: what its lines say and when each is deleted.
import { describe, expect, test } from 'bun:test';
import { SETTINGS } from '@shared/settings-registry';
import type { MasterEarlier } from '@shared/types';
import { EARLIER_TEXT } from './glossary-master';
import {
  continueNote,
  daysLeft,
  deletedIn,
  earlierLine,
  earlierMenu,
  earlierTitle,
} from './master-earlier';
import { parseMasterEarlierSearch } from './route-search';

const DAY = 86_400_000;
const HOUR = DAY / 24;
const NOW = new Date(2027, 0, 2, 12).getTime();
const one = (over: Partial<MasterEarlier> = {}): MasterEarlier => ({
  id: 'c1',
  title: 'Which sessions wait on me?',
  startedAt: NOW - 5 * DAY,
  lastAt: NOW - 4 * DAY,
  messages: 12,
  deleteAt: NOW + 3 * DAY,
  ...over,
});

describe('when it is deleted', () => {
  test('whole days, a day begun counting as one; due is today', () => {
    expect(daysLeft(NOW + 7 * DAY, NOW)).toBe(7);
    expect(daysLeft(NOW + 2 * DAY + HOUR, NOW)).toBe(3);
    expect(daysLeft(NOW + HOUR, NOW)).toBe(1);
    expect(daysLeft(NOW, NOW)).toBe(0);
    // Due, and the next sweep has not come by yet.
    expect(daysLeft(NOW - DAY, NOW)).toBe(0);
  });

  test('left a moment ago it has its seven days, also where the page’s clock is behind', () => {
    expect(daysLeft(NOW + 7 * DAY + 59_000, NOW)).toBe(7);
  });

  test('in words', () => {
    expect(deletedIn(NOW + 3 * DAY, NOW)).toBe('Deleted in 3 days');
    expect(deletedIn(NOW + DAY, NOW)).toBe('Deleted in 1 day');
    expect(deletedIn(NOW - 1, NOW)).toBe('Deleted today');
  });
});

describe('a line', () => {
  test('its first words, its length and its day', () => {
    expect(earlierTitle(one())).toBe('Which sessions wait on me?');
    expect(earlierLine(one(), NOW)).toBe('12 messages · Deleted in 3 days');
    expect(earlierLine(one({ messages: 1 }), NOW)).toStartWith('1 message ·');
  });

  test('one the owner wrote nothing in still has a name', () => {
    expect(earlierTitle(one({ title: '' }))).toBe('Notes and check-ins');
  });

  test('its menu: open, continue, and delete last', () => {
    expect(earlierMenu().map((e) => [e.id, e.group])).toEqual([
      ['open', 'open'],
      ['continue', 'open'],
      ['delete', 'danger'],
    ]);
  });
});

test('over Continue: where the master’s own side is gone it says so', () => {
  expect(continueNote({ resumes: true })).toBe(EARLIER_TEXT.continues);
  expect(continueNote({ resumes: false })).toContain('starts fresh');
});

test('how long they are kept, in the empty list and at its foot, and the setting it leads to', () => {
  expect(EARLIER_TEXT.empty(7)).toBe(
    'No earlier conversations. Start a new one and this one is kept here for 7 days.',
  );
  expect(EARLIER_TEXT.kept(7)).toBe('Kept for 7 days without use, then deleted.');
  expect(EARLIER_TEXT.kept(1)).toBe('Kept for 1 day without use, then deleted.');
  const label = SETTINGS.find((s) => s.key === 'masterKeepDays')?.label;
  expect(label).toStartWith(EARLIER_TEXT.setting);
});

test('the address: one conversation, or the list', () => {
  expect(parseMasterEarlierSearch({ id: 'c1' })).toEqual({ id: 'c1' });
  expect(parseMasterEarlierSearch({ id: '' })).toEqual({});
  expect(parseMasterEarlierSearch({ id: 7 })).toEqual({});
});
