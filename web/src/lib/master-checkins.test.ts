// The Master page's check-ins as plain data (lib/master-checkins.ts): the status line's wording
// off and on, the last outcome in each of its words, the clock settings, and an entry's mark.
import { afterEach, describe, expect, test } from 'bun:test';
import type { MasterCheckIn, MasterCheckIns, MasterMessage } from '@shared/types';
import { setTimePrefs } from './format';
import { checkInLine, checkInMark, lastCheckInText } from './master-checkins';

const at = (h: number, m = 0) => new Date(2026, 11, 17, h, m).getTime();
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const last = (fields: Partial<MasterCheckIn>): MasterCheckIn => ({
  slot: at(9),
  at: at(9),
  by: 'schedule',
  outcome: 'sent',
  ...fields,
});

const status = (fields: Partial<MasterCheckIns>): MasterCheckIns => ({
  on: true,
  times: ['09:00', '17:30'],
  nextAt: at(17, 30),
  last: null,
  ...fields,
});

afterEach(() => setTimePrefs({}));

describe('the status line', () => {
  test('off: how to turn them on', () => {
    expect(checkInLine(status({ on: false, nextAt: null }))).toBe(
      'Check-ins are off: turn them on in Settings, Master, Check-ins.',
    );
  });

  test('on: the next time, then the last outcome', () => {
    setTimePrefs({ timeFormat: '24h' });
    expect(checkInLine(status({}))).toBe('Check-ins: next at 17:30');
    expect(checkInLine(status({ last: last({ outcome: 'nothing' }) }))).toBe(
      'Check-ins: next at 17:30 · Nothing new at 09:00',
    );
    expect(checkInLine(status({ last: last({}) }))).toBe(
      'Check-ins: next at 17:30 · the last, at 09:00, was sent',
    );
  });

  test('off with a Check in now that found nothing new still says so', () => {
    setTimePrefs({ timeFormat: '24h' });
    const line = checkInLine(
      status({ on: false, nextAt: null, last: last({ by: 'owner', outcome: 'nothing' }) }),
    );
    expect(line).toBe(
      'Check-ins are off: turn them on in Settings, Master, Check-ins. · Nothing new at 09:00',
    );
  });

  test('no time set, and a server that does not know check-ins', () => {
    expect(checkInLine(status({ times: [], nextAt: null }))).toBe(
      'Check-ins: no time set (Settings, Master, Check-in times)',
    );
    expect(checkInLine(undefined)).toBeNull();
    expect(checkInLine(null)).toBeNull();
  });

  test('times follow the clock setting', () => {
    setTimePrefs({ timeFormat: '12h' });
    expect(checkInLine(status({}))).toBe('Check-ins: next at 5:30 PM');
  });
});

describe('the last outcome', () => {
  test('each outcome in its words, a hold with its reason', () => {
    expect(lastCheckInText(null, clock)).toBeNull();
    expect(lastCheckInText(last({ outcome: 'sent' }), clock)).toBe('the last, at 09:00, was sent');
    expect(lastCheckInText(last({ outcome: 'nothing' }), clock)).toBe('Nothing new at 09:00');
    expect(
      lastCheckInText(
        last({ outcome: 'held', hold: 'acts-off', why: 'Master acts is off.' }),
        clock,
      ),
    ).toBe('held at 09:00: Master acts is off.');
    expect(lastCheckInText(last({ outcome: 'held', why: null }), clock)).toBe('held at 09:00');
    expect(lastCheckInText(last({ outcome: 'stopped' }), clock)).toBe('stopped at 09:00');
    expect(lastCheckInText(last({ outcome: 'failed' }), clock)).toBe('failed at 09:00');
  });

  test('the slot it was for, not when it was decided', () => {
    expect(lastCheckInText(last({ slot: at(9), at: at(10, 40), outcome: 'nothing' }), clock)).toBe(
      'Nothing new at 09:00',
    );
  });
});

describe('an entry’s mark', () => {
  const message = (fields: Partial<MasterMessage>): MasterMessage => ({
    id: 'm1',
    role: 'master',
    text: 'Two sessions wait on you.',
    state: 'done',
    at: at(9),
    startedBy: 'schedule',
    picks: [],
    steps: [],
    rows: [],
    links: [],
    cards: [],
    ...fields,
  });

  test('a scheduled check-in and one the owner asked for, with the time', () => {
    setTimePrefs({ timeFormat: '24h' });
    expect(checkInMark(message({ checkIn: { at: at(9), by: 'schedule' } }))).toBe(
      'Check-in · 09:00',
    );
    expect(checkInMark(message({ checkIn: { at: at(14, 5), by: 'owner' } }))).toBe(
      'Check-in you asked for · 14:05',
    );
  });

  test('any other message has none', () => {
    expect(checkInMark(message({}))).toBeNull();
    expect(checkInMark(message({ startedBy: 'owner', checkIn: null }))).toBeNull();
  });
});
