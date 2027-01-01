// One notification, on the computer the person is at (src/server/link/notices.ts): which of two
// computers tells them, what counts as new, and what it says.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import { saveComputer } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { letDaemonNotify, setSettings } from '../src/core/settings.ts';
import type { NoticeFacts } from '../src/core/notices.ts';
import { readMine } from '../src/server/link/heard-mine.ts';
import {
  LinkNotices,
  newAsks,
  noticeOf,
  notifiesOn,
  type Presence,
  readWord,
} from '../src/server/link/notices.ts';
import type { LinkMine, MachineKind, PresenceWord } from '../src/shared/types.ts';

const OTHER = '22222222-2222-4222-8222-222222222222';

describe('which computer tells the person', () => {
  const at = (word: PresenceWord, kind: MachineKind = 'own'): Presence => ({ word, kind });
  const server = at('nobody', 'server');

  // What waits on the first; the second is the other one.
  const TABLE: readonly [Presence | null, Presence | null, 'home' | 'other'][] = [
    // A server, and the person's own computer beside it.
    [server, at('here'), 'other'],
    [server, at('near'), 'other'],
    [server, at('unknown'), 'other'],
    // Away from both: the person's own.
    [server, at('away'), 'other'],
    [at('away'), server, 'home'],
    [at('here'), server, 'home'],
    // Two of the person's own: the one they are at.
    [at('away'), at('here'), 'other'],
    [at('away'), at('near'), 'other'],
    [at('near'), at('here'), 'other'],
    [at('here'), at('near'), 'home'],
    [at('near'), at('away'), 'home'],
    [at('unknown'), at('here'), 'other'],
    [at('unknown'), at('away'), 'home'],
    // Alike: the one it waits on.
    [at('here'), at('here'), 'home'],
    [at('away'), at('away'), 'home'],
    [server, server, 'home'],
    // The two do not reach each other: each its own, as ever.
    [at('away'), null, 'home'],
    [null, at('here'), 'home'],
    [null, null, 'home'],
  ];

  test('the one they are nearer to, by a table', () => {
    for (const [home, other, who] of TABLE) {
      expect([home?.word, other?.word, notifiesOn(home, other)]).toEqual([
        home?.word,
        other?.word,
        who,
      ]);
    }
  });

  test('both computers come to one answer: exactly one tells', () => {
    const words: PresenceWord[] = ['here', 'near', 'unknown', 'away'];
    const all = [server, ...words.map((word) => at(word))];
    for (const home of all) {
      for (const other of all) {
        const there = notifiesOn(home, other) === 'home';
        const here = notifiesOn(home, other) === 'other';
        expect(Number(there) + Number(here)).toBe(1);
      }
    }
  });

  test('a word is one of five, or none', () => {
    expect(readWord({ word: 'here', idleSeconds: 3 })).toBe('here');
    for (const wrong of [{ word: 'toString' }, { word: 7 }, {}, null, 'here']) {
      expect(readWord(wrong)).toBeNull();
    }
  });
});

/** What a computer says, through the reader every answer goes through. */
const said = (
  dialogs: string[],
  questions: string[] = [],
  { looks = false, actions = [] as string[] } = {},
): LinkMine => {
  const session = (id: string) => ({ id: `c-${id}`, name: `Session ${id}`, status: 'waiting' });
  const item = (kind: string) => (id: string) => ({
    record: { id: `${kind}-${id}`, sessionId: `c-${id}`, kind, text: `What of ${id}?` },
    session: session(id),
  });
  const mine = readMine({
    computer: { id: OTHER, name: 'Second' },
    counts: { asking: dialogs.length, questions: questions.length, actions: actions.length },
    todo: looks
      ? null
      : {
          items: [...questions.map(item('question')), ...actions.map(item('action'))],
          dialogs: dialogs.map((id) => ({
            session: session(id),
            kind: 'permission',
            waitingFor: 'permission prompt',
            tool: 'Bash',
          })),
        },
  });
  if (!mine) throw new Error('not read');
  return mine;
};

describe('what is new', () => {
  test('a dialog or a question that was not there; an action item stands nobody still', () => {
    const names = (before: LinkMine | null, after: LinkMine) =>
      newAsks(before, after).asks.map((ask) => ask.session);
    expect(names(said(['a']), said(['a', 'b'], ['c']))).toEqual(['c-b', 'c-c']);
    expect(names(said(['a', 'b']), said(['b']))).toEqual([]);
    expect(names(said([]), said([], [], { actions: ['a'] }))).toEqual([]);
    // Heard for the first time, it is what waits, not news.
    expect(newAsks(null, said(['a']))).toEqual({ asks: [], count: 0 });
  });

  test('told the numbers alone, how many more', () => {
    const numbers = (n: number) => said(Array.from({ length: n }, String), [], { looks: true });
    expect(newAsks(numbers(1), numbers(3))).toEqual({ asks: [], count: 2 });
    expect(newAsks(numbers(3), numbers(1))).toEqual({ asks: [], count: 0 });
    // It may do more there now: what waited before is no news.
    expect(newAsks(numbers(1), said(['0']))).toEqual({ asks: [], count: 0 });
  });

  test('one notification for all of it', () => {
    const computer = { id: OTHER, name: 'Second' };
    const of = (after: LinkMine) => noticeOf(computer, newAsks(said([]), after));
    const facts = { kind: 'computer', session: null, computer: 'Second', to: '/todo' } as const;
    expect(of(said(['a']))).toEqual({
      ...facts,
      title: 'Session a',
      text: 'permission prompt',
      group: `computer:${OTHER}:c-a`,
    });
    expect(of(said([], ['a'])).text).toBe('What of a?');
    expect(of(said(['a', 'b']))).toEqual({
      ...facts,
      title: '2 things need you',
      text: 'Session a, Session b',
      group: `computer:${OTHER}`,
    });
    expect(noticeOf(computer, { asks: [], count: 1 })).toEqual({
      ...facts,
      title: 'A session on Second needs you',
      text: '',
      group: `computer:${OTHER}`,
    });
    // A title goes to a program as an argument: never as an option.
    const sly = said(['a']);
    const [dialog] = sly.todo?.dialogs ?? [];
    if (dialog) dialog.session.name = '--urgency=critical';
    expect(noticeOf(computer, newAsks(said([]), sly)).title).toBe('urgency=critical');
  });
});

describe('told here', () => {
  const HOME = mkdtempSync(join(tmpdir(), 'vitrine-link-notices-'));
  const kept = process.env.VITRINE_HOME;
  let db: Db;
  let here: Presence = { word: 'here', kind: 'own' };
  let there: PresenceWord | null = 'nobody';
  let asked = 0;
  let sent: Omit<NoticeFacts, 'id' | 'at'>[] = [];
  let notices: LinkNotices;

  beforeAll(() => {
    process.env.VITRINE_HOME = HOME;
    db = open();
    saveComputer(db, {
      computer: { id: OTHER, name: 'Second', kind: 'server', url: 'https://second.example.net' },
      selfId: computerId(),
      key: null,
    });
    notices = new LinkNotices({
      db,
      self: { presence: async () => here },
      client: {
        mayWorkOn: () => false,
        mine: () => {
          throw new Error('not asked here');
        },
        request: async (_, what) => {
          asked++;
          expect(what).toBe('presence');
          return there === null ? null : Response.json({ word: there });
        },
      },
      tell: (facts) => sent.push(facts),
    });
  });

  afterAll(() => {
    db.sqlite.close();
    if (kept === undefined) delete process.env.VITRINE_HOME;
    else process.env.VITRINE_HOME = kept;
    rmSync(HOME, { recursive: true, force: true });
  });

  const heard = async (before: LinkMine | null, after: LinkMine) => {
    asked = 0;
    sent = [];
    await notices.heard(OTHER, before, after);
    return [asked, sent.length];
  };

  test('when the person is here; how near they are there is asked only for something new', async () => {
    expect(await heard(said(['a']), said(['a', 'b']))).toEqual([1, 1]);
    expect(sent[0]).toMatchObject({ kind: 'computer', title: 'Session b', to: '/todo' });
    expect(await heard(said(['a']), said(['a']))).toEqual([0, 0]);
    expect(await heard(null, said(['a']))).toEqual([0, 0]);
  });

  test('not when they are nearer to that one, nor when it does not say', async () => {
    here = { word: 'near', kind: 'own' };
    there = 'here';
    expect(await heard(said([]), said(['a']))).toEqual([1, 0]);
    there = null;
    expect(await heard(said([]), said(['a']))).toEqual([1, 0]);
    there = 'nobody';
    expect(await heard(said([]), said(['a']))).toEqual([1, 1]);
  });

  test('never at a server, nor with System notifications off, and nothing is asked for it', async () => {
    here = { word: 'nobody', kind: 'server' };
    expect(await heard(said([]), said(['a']))).toEqual([0, 0]);
    here = { word: 'here', kind: 'own' };
    setSettings(db, { systemNotifications: false });
    expect(await heard(said([]), said(['a']))).toEqual([0, 0]);
  });

  test('while the desktop app sends this computer’s own, too: it knows none of another’s', async () => {
    setSettings(db, { systemNotifications: true });
    letDaemonNotify(db, false);
    there = 'away';
    expect(await heard(said([]), said(['a']))).toEqual([1, 1]);
  });
});
