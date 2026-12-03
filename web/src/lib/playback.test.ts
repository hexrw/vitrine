import { describe, expect, test } from 'bun:test';
import {
  chapterAt,
  DEFAULT_FPS,
  estimateFps,
  frameStep,
  markers,
  nextSpeed,
  numberKeyTime,
  playerClock,
  readSpeed,
  seekBy,
  speedLabel,
  timeAt,
} from './playback';

const chapters = [
  { t: 0.3, label: 'The board' },
  { t: 2.4, label: 'Filter' },
  { t: 4.97, label: 'List layout' },
];

describe('playerClock', () => {
  test('shows whole seconds without rounding up', () => {
    expect(playerClock(0)).toBe('0:00');
    expect(playerClock(4.97)).toBe('0:04');
    expect(playerClock(65.2)).toBe('1:05');
  });

  test('shows hours once the video is that long', () => {
    expect(playerClock(65, 3700)).toBe('0:01:05');
    expect(playerClock(3725)).toBe('1:02:05');
  });

  test('shows hundredths when asked, for stepping frames', () => {
    expect(playerClock(5.24, null, true)).toBe('0:05.24');
    expect(playerClock(0.04, null, true)).toBe('0:00.04');
  });

  test('treats a missing or broken time as zero', () => {
    expect(playerClock(Number.NaN)).toBe('0:00');
    expect(playerClock(-3)).toBe('0:00');
  });
});

describe('chapterAt', () => {
  test('is the last chapter started, -1 before the first', () => {
    expect(chapterAt(chapters, 0)).toBe(-1);
    expect(chapterAt(chapters, 0.3)).toBe(0);
    expect(chapterAt(chapters, 3)).toBe(1);
    expect(chapterAt(chapters, 99)).toBe(2);
  });

  test('counts a chapter as started a moment early, as a seek lands', () => {
    expect(chapterAt(chapters, 2.37)).toBe(1);
  });
});

describe('frameStep', () => {
  test('moves to the middle of the next or previous frame', () => {
    // At 25 fps frame 50 spans 2.00 to 2.04.
    expect(frameStep(2.02, 25, 1, 10)).toBeCloseTo(2.06, 6);
    expect(frameStep(2.02, 25, -1, 10)).toBeCloseTo(1.98, 6);
  });

  test('steps exactly one frame each time once on the grid', () => {
    const once = frameStep(1.2345, 25, 1, 10);
    expect(frameStep(once, 25, 1, 10) - once).toBeCloseTo(0.04, 6);
  });

  test('stays inside the video', () => {
    expect(frameStep(0.01, 25, -1, 10)).toBeCloseTo(0.02, 6);
    expect(frameStep(9.99, 25, 1, 10)).toBeCloseTo(9.98, 6);
  });

  test('works without a known duration', () => {
    expect(frameStep(0, 30, 1, null)).toBeCloseTo(1.5 / 30, 6);
  });
});

describe('estimateFps', () => {
  test('reads the rate from the gaps between frames, snapped to a common rate', () => {
    expect(estimateFps([0.04, 0.04, 0.0401, 0.0399, 0.08, 0.04])).toBe(25);
    expect(estimateFps(Array.from({ length: 8 }, () => 1 / 29.97))).toBe(29.97);
    expect(estimateFps(Array.from({ length: 8 }, () => 1 / 60))).toBe(60);
  });

  test('needs a few gaps, and ignores nonsense', () => {
    expect(estimateFps([0.04, 0.04])).toBeNull();
    expect(estimateFps([0, -1, 5, 0, 0, 0])).toBeNull();
  });

  test('defaults to the rate recordings are made at', () => {
    expect(DEFAULT_FPS).toBe(25);
  });
});

describe('speed', () => {
  test('steps through the rates from half speed to three times', () => {
    expect(nextSpeed(1, 1)).toBe(1.25);
    expect(nextSpeed(1, -1)).toBe(0.75);
    expect(nextSpeed(3, 1)).toBe(3);
    expect(nextSpeed(0.5, -1)).toBe(0.5);
    expect(nextSpeed(1.1, 1)).toBe(1.25);
  });

  test('reads a remembered rate, falling back to normal speed', () => {
    expect(readSpeed('1.5')).toBe(1.5);
    expect(readSpeed(null)).toBe(1);
    expect(readSpeed('7')).toBe(1);
    expect(readSpeed('fast')).toBe(1);
  });

  test('labels a rate', () => {
    expect(speedLabel(1)).toBe('1×');
    expect(speedLabel(0.5)).toBe('0.5×');
    expect(speedLabel(1.25)).toBe('1.25×');
  });
});

describe('seeking', () => {
  test('seekBy stays inside the video', () => {
    expect(seekBy(3, -5, 10)).toBe(0);
    expect(seekBy(8, 5, 10)).toBe(10);
    expect(seekBy(8, 5, null)).toBe(13);
  });

  test('timeAt turns a place on the scrubber into a time', () => {
    expect(timeAt(0.5, 10)).toBe(5);
    expect(timeAt(-0.2, 10)).toBe(0);
    expect(timeAt(1.3, 10)).toBe(10);
  });

  test('a number key jumps to its chapter, or to tenths without chapters', () => {
    expect(numberKeyTime(2, chapters, 10)).toBe(2.4);
    expect(numberKeyTime(0, chapters, 10)).toBe(0);
    expect(numberKeyTime(5, chapters, 10)).toBeNull();
    expect(numberKeyTime(3, [], 40)).toBe(12);
    expect(numberKeyTime(3, [], null)).toBeNull();
  });
});

describe('markers', () => {
  test('places chapter starts along the scrubber, leaving out the very start', () => {
    expect(markers([{ t: 0, label: 'a' }, ...chapters], 10)).toEqual([
      { index: 1, at: 0.03 },
      { index: 2, at: 0.24 },
      { index: 3, at: 0.497 },
    ]);
    expect(markers(chapters, null)).toEqual([]);
  });
});
