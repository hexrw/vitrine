import { describe, expect, test } from 'bun:test';
import { BOX, CHAT, PREPARED, SAVED } from './glossary-chat';
import { MASTER_TEXT } from './glossary-master';
import { LIFECYCLE } from './glossary-terminal';
import {
  deskPlusEntries,
  goesTall,
  lineRoom,
  PHONE_PLACEHOLDER_MAX,
  phonePlaceholder,
  phoneStateLine,
  plusEntries,
  rightControl,
  stopOnLine,
  waitsNote,
} from './phone-box';
import { masterBox, sessionBox } from './prompt-box';
import { kindOffer } from './session-kind';

describe('what is written goes past one line', () => {
  const room = lineRoom(369, true);
  const m = { text: 'Lay out the cart', height: 42, width: 120, room };

  test('the room beside the buttons, on a phone 393 px wide', () => {
    expect(room).toBe(207);
    expect(lineRoom(369, false)).toBe(259);
  });

  test('one line stays beside them; the second puts them under it', () => {
    expect(goesTall(false, m)).toBe(false);
    expect(goesTall(false, { ...m, height: 66, width: 210 })).toBe(true);
  });

  test('under it, one line at the full width is not one beside them: nothing turns to and fro', () => {
    const wide = { ...m, height: 42, width: 210 };
    expect(goesTall(true, wide)).toBe(true);
    expect(goesTall(true, { ...wide, width: room - 4 })).toBe(true);
    expect(goesTall(true, { ...wide, width: room - 9 })).toBe(false);
    expect(goesTall(true, { ...m, text: 'a\nb', width: 20 })).toBe(true);
  });

  test('sent or cleared, the row is as it was', () => {
    expect(goesTall(true, { ...m, text: '', height: 164, width: 0 })).toBe(false);
  });
});

describe('the right-hand control and where Interrupt is', () => {
  test('working with an empty box: the right button is Interrupt, and the line has none', () => {
    expect(rightControl({ busy: true, empty: true })).toBe('stop');
    expect(stopOnLine({ busy: true, empty: true })).toBe(false);
  });
  test('working with something written: Send at the right, Interrupt on the state line', () => {
    expect(rightControl({ busy: true, empty: false })).toBe('send');
    expect(stopOnLine({ busy: true, empty: false })).toBe(true);
  });
  test('not working: Send, and no Interrupt anywhere', () => {
    for (const empty of [true, false]) {
      expect(rightControl({ busy: false, empty })).toBe('send');
      expect(stopOnLine({ busy: false, empty })).toBe(false);
    }
  });
});

describe('waitsNote', () => {
  test('the desk’s busy sentence, only while working with something written where it waits', () => {
    expect(waitsNote({ busy: true, empty: false, queues: true })).toBe(BOX.placeholderBusy);
    expect(waitsNote({ busy: true, empty: true, queues: true })).toBeNull();
    expect(waitsNote({ busy: false, empty: false, queues: true })).toBeNull();
    expect(waitsNote({ busy: true, empty: false, queues: false })).toBeNull();
  });
});

describe('phonePlaceholder', () => {
  test('one per state, the page’s own first', () => {
    expect(phonePlaceholder({ held: false, state: 'ready' })).toBe(BOX.placeholder);
    expect(phonePlaceholder({ held: false, state: 'busy' })).toBe(BOX.phone.placeholderBusy);
    expect(phonePlaceholder({ held: false, state: 'asleep' })).toBe(BOX.placeholderAsleep);
    expect(phonePlaceholder({ held: false, state: 'trust' })).toBe(BOX.placeholderTrust);
    expect(phonePlaceholder({ held: true, state: 'busy' })).toBe(BOX.phone.placeholderHeld);
    expect(phonePlaceholder({ held: false, state: 'busy', page: 'Ask the master…' })).toBe(
      'Ask the master…',
    );
  });
  test('every placeholder a phone shows holds at most 28 characters', () => {
    const all = [
      BOX.placeholder,
      BOX.phone.placeholderBusy,
      BOX.phone.placeholderHeld,
      BOX.placeholderAsleep,
      MASTER_TEXT.placeholderShort,
      LIFECYCLE.archivedSendShort,
    ];
    for (const words of all) expect(words.length).toBeLessThanOrEqual(PHONE_PLACEHOLDER_MAX);
    // The desk's long ones are what a phone replaced.
    expect(BOX.placeholderBusy.length).toBeGreaterThan(PHONE_PLACEHOLDER_MAX);
  });
});

describe('phoneStateLine', () => {
  const agents = { kind: 'subagents' as const, count: 2, labels: ['Explore the shop', 'Tests'] };
  test('the state, then the subagents’ count and the first one’s task, on one line', () => {
    expect(phoneStateLine({ working: true, doing: 'Edit cart.ts', subagents: agents })).toBe(
      `${CHAT.workingOn('Edit cart.ts')} · 2 subagents: Explore the shop`,
    );
    expect(phoneStateLine({ working: true, doing: null, subagents: null })).toBe(CHAT.working);
  });
  test('subagents alone while Claude does not work; nothing when neither', () => {
    expect(phoneStateLine({ working: false, doing: null, subagents: agents })).toBe(
      '2 subagents: Explore the shop',
    );
    expect(
      phoneStateLine({
        working: false,
        doing: null,
        subagents: { kind: 'subagents', count: 1, labels: ['Review'] },
      }),
    ).toBe('1 subagent: Review');
    expect(phoneStateLine({ working: false, doing: 'Edit cart.ts', subagents: null })).toBeNull();
  });
});

describe('plusEntries', () => {
  test('a session’s chat: Attach, Saved prompts, Set aside, and Prepared prompts with a count', () => {
    const entries = plusEntries(sessionBox('h1'), { empty: false, prepared: 3, pick: null });
    expect(entries.map((e) => e.id)).toEqual(['attach', 'saved', 'setAside', 'prepared']);
    expect(entries.map((e) => e.label)).toEqual([
      BOX.attach.action,
      SAVED.picker,
      PREPARED.setAsideThis,
      PREPARED.list,
    ]);
    expect(entries.find((e) => e.id === 'prepared')?.note).toBe(PREPARED.count(3));
    expect(entries.every((e) => !e.disabled)).toBe(true);
  });
  test('nothing written: Set aside shows, disabled, saying why; no Prepared prompts without any', () => {
    const entries = plusEntries(sessionBox('h1'), { empty: true, prepared: 0, pick: null });
    expect(entries.map((e) => e.id)).toEqual(['attach', 'saved', 'setAside']);
    expect(entries.find((e) => e.id === 'setAside')?.disabled).toBe(PREPARED.refused.empty);
  });
  test('through the Agent SDK: Attach an image before Attach a file, each saying what it takes', () => {
    const box = sessionBox('h1', kindOffer({ backing: 'chat' }));
    const entries = plusEntries(box, { empty: false, prepared: 0, pick: null });
    expect(entries.map((e) => e.id)).toEqual(['attachImage', 'attach', 'saved', 'setAside']);
    expect(entries.slice(0, 2).map((e) => [e.label, e.note])).toEqual([
      [BOX.attach.addImage, BOX.attach.imageHint],
      [BOX.attach.action, BOX.attach.fileHint],
    ]);
  });
  test('Send now, first, while a turn of an Agent SDK session runs', () => {
    const now = plusEntries(sessionBox('h1'), {
      empty: false,
      prepared: 0,
      pick: null,
      now: 'ready',
    });
    expect(now.map((e) => e.id)).toEqual(['sendNow', 'attach', 'saved', 'setAside']);
    expect(now[0]).toMatchObject({ label: BOX.sendNow, disabled: null });
    const empty = plusEntries(sessionBox('h1'), {
      empty: true,
      prepared: 0,
      pick: null,
      now: 'empty',
    });
    expect(empty[0]?.disabled).toBe(BOX.sendNowEmpty);
  });
  test('the Master page: only its Pick a session', () => {
    const entries = plusEntries(masterBox(), {
      empty: true,
      prepared: 0,
      pick: MASTER_TEXT.pick,
    });
    expect(entries.map((e) => [e.id, e.label])).toEqual([['pick', MASTER_TEXT.pick]]);
  });
});

describe('deskPlusEntries', () => {
  test('a window’s picture stands under Attach, in the desktop app alone', () => {
    const ids = (capture?: boolean) =>
      deskPlusEntries(sessionBox('h1'), { empty: false, prepared: 0, capture }).map((e) => e.id);
    expect(ids(true)).toEqual(['attach', 'window', 'saved', 'setAside']);
    expect(ids()).toEqual(['attach', 'saved', 'setAside']);
  });

  test('Attach, Saved prompts and Set aside with their keys, and the prepared ones when there are', () => {
    const entries = deskPlusEntries(sessionBox('h1'), { empty: false, prepared: 2 });
    expect(entries.map((e) => e.id)).toEqual(['attach', 'saved', 'setAside', 'prepared']);
    expect(entries.map((e) => e.shortcut)).toEqual([
      undefined,
      'terminals.savedPrompts',
      'terminals.setAside',
      undefined,
    ]);
    const empty = deskPlusEntries(sessionBox('h1'), { empty: true, prepared: 0 });
    expect(empty.find((e) => e.id === 'setAside')?.disabled).toBeTruthy();
  });

  test('where images go as images, Attach a file takes them too and says so', () => {
    const [attach, ...rest] = deskPlusEntries(
      { ...sessionBox('h1'), images: true },
      { empty: true, prepared: 0 },
    );
    expect(attach?.note).toContain('Images up to');
    expect(rest.some((e) => e.id === 'attachImage')).toBe(false);
  });
});
