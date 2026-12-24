import { describe, expect, test } from 'bun:test';
import { LOOKED_MS, Looking } from './looking';

/** A page with a clock and a tab of the test's own. */
function page(visible = true) {
  const at = { now: 1_000_000, visible };
  const looking = new Looking({ now: () => at.now, visible: () => at.visible });
  const marks: number[] = [];
  return { at, looking, marks, mark: () => void marks.push(at.now) };
}

describe('a page counts as looked at', () => {
  test('never on load alone, however long it stands there', () => {
    const { at, looking, marks, mark } = page();
    expect(looking.looks()).toBe(false);
    looking.whenLooked(mark);
    at.now += 60 * 60_000;
    expect(looking.looks()).toBe(false);
    expect(marks).toEqual([]);
  });

  test('for 30 seconds after the person did something', () => {
    const { at, looking } = page();
    looking.acted();
    expect(looking.looks()).toBe(true);
    at.now += LOOKED_MS;
    expect(looking.looks()).toBe(true);
    at.now += 1;
    expect(looking.looks()).toBe(false);
    looking.acted();
    expect(looking.looks()).toBe(true);
  });

  test('only while it is visible; a sign on a hidden page is none', () => {
    const { at, looking } = page();
    looking.acted();
    at.visible = false;
    expect(looking.looks()).toBe(false);
    const hidden = page(false);
    hidden.looking.acted();
    hidden.at.visible = true;
    expect(hidden.looking.looks()).toBe(false);
  });

  test('a pointer at rest is no sign, one that moves is', () => {
    const { looking } = page();
    looking.pointerAt(10, 10);
    looking.pointerAt(10, 10);
    expect(looking.looks()).toBe(false);
    looking.pointerAt(11, 10);
    expect(looking.looks()).toBe(true);
  });
});

describe('what waits for a look', () => {
  test('is marked at once while the page is looked at', () => {
    const { at, looking, marks, mark } = page();
    looking.acted();
    at.now += 5000;
    looking.whenLooked(mark);
    expect(marks).toEqual([1_005_000]);
    // Once: the next sign marks nothing more.
    looking.acted();
    expect(marks).toHaveLength(1);
  });

  test('else at the next sign, by its moment, once', () => {
    const { at, looking, marks, mark } = page();
    looking.whenLooked(mark);
    at.now += 90_000;
    looking.acted();
    looking.acted();
    expect(marks).toEqual([1_090_000]);
  });

  test('a moment after the sign where the page asks for it; not what was left meanwhile', () => {
    const later: (() => void)[] = [];
    const looking = new Looking({
      now: () => 1_000_000,
      visible: () => true,
      soon: (run) => void later.push(run),
    });
    const marks: string[] = [];
    looking.whenLooked(() => void marks.push('stays'));
    const end = looking.whenLooked(() => void marks.push('left'));
    looking.acted();
    // The look itself counts at once: leaving now marks what is left.
    expect(looking.looks()).toBe(true);
    expect(marks).toEqual([]);
    end();
    for (const run of later) run();
    expect(marks).toEqual(['stays']);
  });

  test('not once it is off the screen', () => {
    const { looking, marks, mark } = page();
    const end = looking.whenLooked(mark);
    end();
    looking.acted();
    expect(marks).toEqual([]);
  });
});
