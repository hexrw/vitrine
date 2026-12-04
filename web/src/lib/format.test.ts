import { describe, expect, test } from 'bun:test';
import { ago, bytes, clock, clockTime, dimensions, stamp } from './format';

// Local-time constructors keep these tests independent of the machine's time zone.
const now = new Date(2026, 10, 30, 14, 5, 0).getTime();
const seconds = (n: number) => now - n * 1000;

describe('ago', () => {
  test('is empty without a time', () => {
    expect(ago(null, now)).toBe('');
    expect(ago(undefined, now)).toBe('');
    expect(ago(0, now)).toBe('');
  });

  test('says just now for the last minute and a half, and for times in the future', () => {
    expect(ago(seconds(0), now)).toBe('just now');
    expect(ago(seconds(89), now)).toBe('just now');
    expect(ago(now + 60_000, now)).toBe('just now');
  });

  test('counts minutes, hours and days', () => {
    expect(ago(seconds(90), now)).toBe('2 min ago');
    expect(ago(seconds(45 * 60), now)).toBe('45 min ago');
    expect(ago(seconds(3 * 3600), now)).toBe('3 h ago');
    expect(ago(seconds(2 * 86400), now)).toBe('2 d ago');
  });

  test('never says 60 min or 24 h', () => {
    expect(ago(seconds(59 * 60 + 50), now)).toBe('1 h ago');
    expect(ago(seconds(23 * 3600 + 50 * 60), now)).toBe('1 d ago');
  });

  test('falls back to a date after two weeks, with the year when it differs', () => {
    expect(ago(new Date(2026, 9, 3, 9, 0).getTime(), now, 'en-GB')).toBe('3 Oct');
    expect(ago(new Date(2025, 9, 3, 9, 0).getTime(), now, 'en-GB')).toBe('3 Oct 2025');
  });
});

describe('stamp', () => {
  test('is empty without a time', () => {
    expect(stamp(null, now, 'en-GB')).toBe('');
  });

  test('shows only the time today', () => {
    expect(stamp(new Date(2026, 10, 30, 9, 7).getTime(), now, 'en-GB')).toBe('9:07');
  });

  test('adds the day on other days, and the year in other years', () => {
    expect(stamp(new Date(2026, 10, 28, 18, 30).getTime(), now, 'en-GB')).toBe('28 Nov, 18:30');
    expect(stamp(new Date(2025, 0, 2, 8, 0).getTime(), now, 'en-GB')).toBe('2 Jan 2025, 8:00');
  });
});

describe('clockTime', () => {
  test('writes every time of day one way, without a leading zero', () => {
    expect(clockTime(new Date(2026, 10, 30, 13, 20).getTime(), 'en-US')).toBe('1:20 PM');
    expect(clockTime(new Date(2026, 10, 30, 11, 31).getTime(), 'en-US')).toBe('11:31 AM');
    expect(clockTime(new Date(2026, 10, 30, 9, 7).getTime(), 'en-GB')).toBe('9:07');
  });

  test('stamp uses it for the time', () => {
    const at = new Date(2026, 10, 30, 13, 20).getTime();
    expect(stamp(at, now, 'en-US')).toBe(clockTime(at, 'en-US'));
  });
});

describe('clock', () => {
  test('shows minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(5.08)).toBe('0:05');
    expect(clock(65)).toBe('1:05');
    expect(clock(600)).toBe('10:00');
  });

  test('adds hours for long videos', () => {
    expect(clock(3725)).toBe('1:02:05');
  });

  test('treats missing or negative values as zero', () => {
    expect(clock(null)).toBe('0:00');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('bytes', () => {
  test('is empty without a size', () => {
    expect(bytes(null)).toBe('');
    expect(bytes(undefined)).toBe('');
  });

  test('picks a readable unit', () => {
    expect(bytes(0)).toBe('0 B');
    expect(bytes(1023)).toBe('1023 B');
    expect(bytes(1024)).toBe('1.0 KB');
    expect(bytes(5300)).toBe('5.2 KB');
    expect(bytes(10240)).toBe('10 KB');
    expect(bytes(524_288)).toBe('512 KB');
    expect(bytes(1_572_864)).toBe('1.5 MB');
    expect(bytes(3 * 1024 ** 3)).toBe('3.0 GB');
  });
});

describe('dimensions', () => {
  test('joins width and height', () => {
    expect(dimensions(1440, 900)).toBe('1440 × 900');
  });

  test('is empty when either is missing', () => {
    expect(dimensions(null, 900)).toBe('');
    expect(dimensions(1440, null)).toBe('');
  });
});
