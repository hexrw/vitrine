import { describe, expect, test } from 'bun:test';
import type { KeptDraft, KeptDraftInput } from '@shared/types';
import type { DraftLevel, PreparedPrompt } from './chat-draft';
import { type BoxNow, DraftSync, RETRY_MS, SAVE_MS, type Standing, settleText } from './draft-sync';

const kept = (over: Partial<KeptDraft> = {}): KeptDraft => ({
  text: 'from the phone',
  caret: 3,
  files: [],
  prepared: [],
  textAt: 50,
  page: 'phone-1',
  ...over,
});
const NONE = kept({ text: '', textAt: 0, page: '' });
const prompt = (id: string, text = id): PreparedPrompt => ({ id, text, files: [], at: 1 });
const file = (name: string) => ({ path: `/kept/${name}`, name, original: name, bytes: 1 });

describe('the box’s text against the server’s', () => {
  const box = (over: Partial<Standing> = {}): Standing => ({
    text: 'mine',
    files: [],
    from: 50,
    unsent: false,
    typed: false,
    at: 40,
    opening: false,
    cursor: false,
    page: 'mac-1',
    ...over,
  });

  test('the same text and files are level, whatever else', () => {
    expect(settleText(box({ text: 'from the phone', cursor: true }), kept())).toBe('level');
    const a = box({ text: 'x', files: [file('a.png')] });
    expect(settleText(a, kept({ text: 'x', files: [file('a.png')] }))).toBe('level');
    expect(settleText(a, kept({ text: 'x', files: [file('b.png')] }))).toBe('take');
  });

  test('sessions picked with @ go with the text: others picked are another draft', () => {
    const a = box({ text: 'x', picks: ['kiln'] });
    expect(settleText(a, kept({ text: 'x', picks: ['kiln'] }))).toBe('level');
    expect(settleText(a, kept({ text: 'x' }))).toBe('take');
    expect(settleText({ ...a, cursor: true, from: 20 }, kept({ text: 'x' }))).toBe('ask');
    // No list and an empty one are the same: a session's box has none.
    expect(settleText(box({ text: 'x', picks: [] }), kept({ text: 'x' }))).toBe('level');
    // Picked with nothing written yet, there is no text to lose.
    expect(settleText(box({ text: '', picks: ['kiln'], from: 20, cursor: true }), kept())).toBe(
      'take',
    );
  });

  test('a session opened gets the saved text, the caret in the box or not', () => {
    expect(settleText(box({ opening: true, cursor: true, from: 20 }), kept())).toBe('take');
    expect(settleText(box({ text: '', from: null, opening: true, cursor: true }), kept())).toBe(
      'take',
    );
  });

  test('while it is open, a text under the caret is asked about; one nobody writes in is replaced', () => {
    expect(settleText(box({ from: 20, cursor: true }), kept())).toBe('ask');
    expect(settleText(box({ from: 20, cursor: false }), kept())).toBe('take');
    // An empty box has no text to lose.
    expect(settleText(box({ text: '', from: 20, cursor: true }), kept())).toBe('take');
    // Sent there: the text here goes too, or is asked about.
    expect(settleText(box({ from: 20 }), NONE)).toBe('take');
    expect(settleText(box({ from: 20, cursor: true }), NONE)).toBe('ask');
  });

  test('what is not saved yet goes, unless another device wrote meanwhile', () => {
    expect(settleText(box({ unsent: true }), kept())).toBe('send');
    expect(settleText(box({ unsent: true, from: 20 }), kept())).toBe('ask');
    expect(settleText(box({ unsent: true, from: 20 }), kept({ page: 'mac-1' }))).toBe('send');
    expect(settleText(box({ unsent: true, from: 20 }), NONE)).toBe('send');
    // Emptied here, written anew there.
    expect(settleText(box({ unsent: true, from: 20, text: '' }), kept())).toBe('take');
    // An earlier page of this browser saved it, and its answer never came back.
    const before = kept({ page: 'mac-0' });
    expect(settleText(box({ unsent: true, from: 20, opening: true }), before)).toBe('send');
    expect(settleText(box({ unsent: true, from: 20 }), before)).toBe('ask');
  });

  test('a copy from before the server kept drafts: the later one wins, once', () => {
    const old = { from: null, unsent: true, opening: true };
    expect(settleText(box({ ...old, at: 60 }), kept())).toBe('send');
    expect(settleText(box({ ...old, at: 40 }), kept())).toBe('take');
    expect(settleText(box({ ...old, at: 40 }), NONE)).toBe('send');
    // Written before the first answer came: never over the other’s unasked.
    expect(settleText(box({ ...old, at: 60, typed: true }), kept())).toBe('ask');
  });
});

describe('following a draft', () => {
  type Copy = { from?: number; unsent?: true; at: number } | null;

  /** One box and a server that keeps what it is sent, on a clock of the test's own. */
  function bench({
    text = '',
    prepared = [],
    copy = null,
    server = null,
  }: {
    text?: string;
    prepared?: PreparedPrompt[];
    copy?: Copy;
    server?: KeptDraft | null;
  } = {}) {
    let now = 1000;
    const timers: { at: number; then: () => void }[] = [];
    const state = {
      server,
      box: { text, caret: 0, files: [], prepared } as BoxNow,
      cursor: true,
      away: false,
      offered: null as KeptDraft | null,
      saves: [] as Omit<KeptDraftInput, 'page'>[],
      leaving: [] as boolean[],
      /** A save on a slow line: it reaches the server once this is over. */
      slow: null as Promise<void> | null,
      level: null as DraftLevel | null,
    };
    const sync: DraftSync = new DraftSync({
      page: 'mac-1',
      box: state.box,
      copy,
      now: () => now,
      after: (ms, then) => {
        const timer = { at: now + ms, then };
        timers.push(timer);
        return () => {
          const at = timers.indexOf(timer);
          if (at >= 0) timers.splice(at, 1);
        };
      },
      read: async () => {
        if (state.away) throw new Error('away');
        return state.server;
      },
      save: async (input, leaving) => {
        if (state.away) throw new Error('away');
        state.saves.push(input);
        state.leaving.push(leaving);
        if (state.slow && !leaving) await state.slow;
        const was = state.server ?? NONE;
        const known = new Set(input.known ?? []);
        const next: KeptDraft = {
          ...was,
          ...(input.text === undefined
            ? {}
            : {
                text: input.text,
                caret: input.caret ?? 0,
                files: input.files ?? [],
                picks: input.picks,
                textAt: ++now,
                page: 'mac-1',
              }),
          ...(input.prepared === undefined
            ? {}
            : {
                prepared: [...input.prepared, ...was.prepared.filter((p) => !known.has(p.id))],
              }),
        };
        const empty = next.text === '' && next.files.length === 0 && next.prepared.length === 0;
        state.server = empty ? null : next;
        return state.server;
      },
      cursor: () => state.cursor,
      take: (draft) => {
        state.box = {
          ...state.box,
          text: draft.text,
          caret: draft.caret,
          files: draft.files,
          ...(draft.picks ? { picks: draft.picks } : {}),
        };
        sync.changed(state.box);
      },
      prepare: (list) => {
        state.box = { ...state.box, prepared: list };
        sync.changed(state.box);
      },
      offer: (other) => {
        state.offered = other;
      },
      note: (_text, level) => {
        state.level = level;
      },
    });
    const settled = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    return {
      state,
      sync,
      settled,
      write: (over: Partial<BoxNow>) => {
        state.box = { ...state.box, ...over };
        return sync.changed(state.box);
      },
      pass: async (ms: number) => {
        now += ms;
        for (const timer of timers.filter((t) => t.at <= now)) {
          timers.splice(timers.indexOf(timer), 1);
          timer.then();
        }
        await settled();
      },
      /** Another device saves, and this page hears of it. */
      elsewhere: async (draft: KeptDraft | null) => {
        state.server = draft;
        await sync.look('phone-1');
        await settled();
      },
    };
  }

  test('saved once, a second after the last key; the copy is level then', async () => {
    const { state, sync, write, pass } = bench();
    await sync.look();
    for (const text of ['F', 'Fi', 'Fire']) {
      expect(write({ text })).toEqual({ from: 0, unsent: true });
      await pass(SAVE_MS - 100);
    }
    expect(state.saves).toEqual([]);
    await pass(100);
    expect(state.saves).toEqual([{ text: 'Fire', caret: 0, files: [] }]);
    expect(state.level).toEqual({ from: state.server?.textAt ?? -1, unsent: false });
    await pass(RETRY_MS);
    expect(state.saves).toHaveLength(1);
  });

  test('the Master page’s: the sessions picked are saved with the text, and come with another’s', async () => {
    const { state, sync, write, pass, elsewhere } = bench();
    await sync.look();
    write({ text: 'Ask both', picks: ['kiln', 'glaze'] });
    await pass(SAVE_MS);
    expect(state.saves).toEqual([
      { text: 'Ask both', caret: 0, files: [], picks: ['kiln', 'glaze'] },
    ]);
    state.cursor = false;
    await elsewhere(kept({ text: 'Ask one', picks: ['kiln'], textAt: 9000 }));
    expect([state.box.text, state.box.picks]).toEqual(['Ask one', ['kiln']]);
    // Taken, it is level: nothing goes back.
    await pass(SAVE_MS);
    expect(state.saves).toHaveLength(1);
  });

  test('sent: the emptied box goes at once', async () => {
    const { state, sync, write, pass } = bench({
      text: 'Fire',
      copy: { from: 50, at: 40 },
      server: kept({ text: 'Fire' }),
    });
    await sync.look();
    write({ text: '' });
    await pass(0);
    expect(state.server).toBeNull();
    expect(state.level).toEqual({ from: 0, unsent: false });
  });

  test('sent while a save of the text is still on its way: nothing puts the text back', async () => {
    for (const leaves of [false, true]) {
      const { state, sync, write, pass, settled } = bench();
      await sync.look();
      let arrives = () => {};
      state.slow = new Promise((over) => {
        arrives = over;
      });
      write({ text: 'Fire' });
      await pass(SAVE_MS);
      write({ text: '' });
      // The phone locked at once: the emptied box goes ahead of the text that is still on its way.
      if (leaves) void sync.save(true);
      await pass(0);
      state.slow = null;
      arrives();
      await settled();
      await pass(0);
      expect(state.server).toBeNull();
      await sync.look();
      expect(state.box.text).toBe('');
      expect(state.offered).toBeNull();
      expect(state.level).toEqual({ from: 0, unsent: false });
    }
  });

  test('a session opened shows the saved text; the browser’s own copy goes up once', async () => {
    const opened = bench({ server: kept() });
    await opened.sync.look();
    expect(opened.state.box.text).toBe('from the phone');
    expect(opened.state.saves).toEqual([]);

    const old = bench({ text: 'mine', prepared: [prompt('a')], copy: { at: 60 } });
    old.state.server = kept({ prepared: [prompt('b')] });
    await old.sync.look();
    await old.pass(0);
    expect(old.state.server?.text).toBe('mine');
    expect(old.state.server?.prepared.map((p) => p.id)).toEqual(['a', 'b']);
    expect(old.state.box.prepared.map((p) => p.id)).toEqual(['a', 'b']);
    await old.sync.look();
    await old.pass(RETRY_MS);
    expect(old.state.saves).toHaveLength(1);
  });

  test('changed elsewhere under the caret: offered, not put in; used, it is the box’s', async () => {
    const { state, sync, write, pass, elsewhere } = bench();
    await sync.look();
    write({ text: 'mine' });
    await pass(SAVE_MS);
    await elsewhere(kept({ textAt: 5000 }));
    expect([state.box.text, state.offered?.text]).toEqual(['mine', 'from the phone']);
    sync.takeOther();
    expect([state.box.text, state.offered]).toEqual(['from the phone', null]);
    await pass(SAVE_MS);
    expect(state.saves).toHaveLength(1);
  });

  test('written on, the last save wins, and the other’s text is still offered', async () => {
    const { state, sync, write, pass, elsewhere } = bench();
    await sync.look();
    write({ text: 'mine' });
    await elsewhere(kept({ textAt: 5000 }));
    write({ text: 'mine, more' });
    await pass(SAVE_MS);
    expect(state.server?.text).toBe('mine, more');
    expect(state.offered?.text).toBe('from the phone');
    // Used after all: it goes back to the server, where this box's stood.
    sync.takeOther();
    await pass(0);
    expect(state.server?.text).toBe('from the phone');
    // Sent or cleared: there is nothing to choose between any more.
    await elsewhere(kept({ text: 'again', textAt: 9000 }));
    expect(state.offered?.text).toBe('again');
    write({ text: '' });
    expect(state.offered).toBeNull();
  });

  test('kept: the box’s own text is saved over the other’s', async () => {
    const { state, sync, pass, elsewhere } = bench({
      text: 'mine',
      copy: { from: 50, at: 40 },
      server: kept({ text: 'mine' }),
    });
    await sync.look();
    await elsewhere(kept({ textAt: 5000 }));
    sync.keepOwn();
    await pass(0);
    expect([state.offered, state.server?.text]).toEqual([null, 'mine']);
  });

  test('written while the server was away, and there too: neither goes until chosen', async () => {
    const { state, sync, pass, settled } = bench({
      text: 'offline',
      copy: { from: 20, unsent: true, at: 40 },
      server: kept(),
    });
    await sync.look();
    await pass(RETRY_MS);
    expect([state.box.text, state.offered?.text]).toEqual(['offline', 'from the phone']);
    // The page going away chooses nothing: the next one asks again.
    sync.close();
    await settled();
    expect(state.saves).toEqual([]);
    expect(state.level).toEqual({ from: 20, unsent: true });
  });

  test('its own saves are passed over; a gap in the live updates is looked into', async () => {
    const { state, sync } = bench();
    await sync.look();
    state.cursor = false;
    state.server = kept();
    await sync.look('mac-1');
    expect(state.box.text).toBe('');
    await sync.look(null);
    expect(state.box.text).toBe('from the phone');
  });

  test('a prompt set aside on each device stays on both; one sent on one is gone from the other', async () => {
    const { state, sync, write, pass, elsewhere } = bench();
    await sync.look();
    await elsewhere(kept({ text: '', textAt: 0, prepared: [prompt('b')] }));
    expect(state.box.prepared.map((p) => p.id)).toEqual(['b']);
    write({ prepared: [prompt('b'), prompt('a')] });
    await pass(0);
    // The prepared prompts go alone: what is being typed is not theirs to change.
    expect(state.saves[0]?.text).toBeUndefined();
    await elsewhere(kept({ text: '', textAt: 0, prepared: [prompt('a')] }));
    expect(state.box.prepared.map((p) => p.id)).toEqual(['a']);
    expect(state.saves).toHaveLength(1);
  });

  test('a server that is away is asked again; a page that goes saves what waits', async () => {
    const { state, sync, write, pass, settled } = bench();
    await sync.look();
    state.away = true;
    write({ text: 'on the train' });
    await pass(SAVE_MS);
    expect(state.saves).toEqual([]);
    state.away = false;
    await pass(RETRY_MS);
    expect(state.server?.text).toBe('on the train');
    write({ text: 'on the train home' });
    sync.close();
    await settled();
    expect(state.server?.text).toBe('on the train home');
    expect(state.leaving).toEqual([false, true]);
    expect(state.level?.unsent).toBe(false);
  });
});
