// The system notifications as the server finds and sends them (src/server/notices.ts): what is new
// from one look to the next, its limits, the one way each goes (the desktop app, a page that claims
// it, the server's own), the kinds the owner chose, and what a button pressed in the app answers,
// with each refusal. On a temporary store, a clock of its own and no process.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { raiseNotification } from '../src/core/inbox.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { askSystem, requestById } from '../src/core/system-requests.ts';
import { SystemNotices } from '../src/server/notices.ts';
import type {
  ChatAnswer,
  ChatRequest,
  HostedSession,
  PhoneNoticeOffer,
  SessionStatus,
  SystemNotice,
} from '../src/shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'vn-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db: Db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const START = 1_800_000_000_000;
let now = START;
let hosted: HostedSession[] = [];
let requests: ChatRequest[] = [];
let given: [string, ChatAnswer][] = [];
let app: 'rich' | 'older' | null = null;
let elsewhere = false;
let pages = 0;
let offered: string[] = [];
let sent: SystemNotice[] = [];
let phones: PhoneNoticeOffer[] = [];
let reply: { at: number | null; text: string } | null = null;
let notices: SystemNotices;

const make = () =>
  new SystemNotices({
    db,
    hosted: async () => hosted,
    live: {
      requests: () => requests,
      respond: async (id, answer) => {
        const held = requests.some((r) => r.id === id);
        if (held) given.push([id, answer]);
        requests = requests.filter((r) => r.id !== id);
        return { outcome: held ? 'answered' : 'gone', ended: null };
      },
    },
    lease: { app: () => app, toldElsewhere: () => elsewhere },
    pages: () => pages,
    offer: (id) => void offered.push(id),
    phones: (one) => void phones.push(one),
    send: async (notice) => sent.push(notice) > 0,
    lastReply: () => reply,
    now: () => now,
    claimMs: 20,
  });

/** What a session does now, in the store and in the daemon's list. */
const set = (id: string, status: SessionStatus, over: Partial<HostedSession> = {}) => {
  ensureSession(db, id, { cwd: '/Users/me/shop' });
  db.update(t.sessions)
    .set({ status, statusAt: now, waitingFor: null, name: `Session ${id}` })
    .where(eq(t.sessions.id, id))
    .run();
  const one = {
    id: `h-${id}`,
    title: null,
    cwd: '/Users/me/shop',
    claudeSessionId: id,
    backing: 'terminal',
    state: 'running',
    status,
    waitingFor: null,
    viewers: 0,
    ...over,
  } as HostedSession;
  hosted = [...hosted.filter((h) => h.id !== one.id), one];
};

const permission = (session: string, target = 'bun test', id = `r-${session}`): ChatRequest =>
  ({
    id,
    sessionId: session,
    kind: 'permission',
    tool: 'Bash',
    target,
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
  }) as unknown as ChatRequest;

const question = (session: string): ChatRequest =>
  ({
    ...permission(session),
    kind: 'question',
    questions: [
      {
        question: 'Which one?',
        header: 'Colour',
        multiSelect: false,
        options: [{ label: 'Red' }, { label: 'Blue' }],
      },
    ],
  }) as unknown as ChatRequest;

const later = async (ms: number) => {
  now += ms;
  await notices.look();
  // What is sent without waiting for it.
  await Bun.sleep(0);
};

const shown = () => notices.forApp().show;

beforeEach(async () => {
  db.delete(t.notifications).run();
  db.delete(t.sessions).run();
  resetSettings(db, null);
  now += 24 * 3_600_000;
  hosted = [];
  requests = [];
  given = [];
  app = null;
  elsewhere = false;
  pages = 0;
  offered = [];
  sent = [];
  phones = [];
  reply = null;
  notices = make();
});

describe('what is new', () => {
  test('not what asked before the first look, and what begins to ask after it once', async () => {
    set('a', 'waiting');
    requests = [permission('a')];
    expect(notices.forApp()).toEqual({ show: [], open: null });
    await later(0);
    expect(sent).toEqual([]);
    expect(notices.forApp().open).toHaveLength(1);
    set('b', 'waiting');
    requests = [...requests, permission('b')];
    await later(5000);
    await later(5000);
    expect(sent.map((n) => [n.title, n.kind, n.body, n.to])).toEqual([
      ['Session b', 'permission', 'Bash: bun test', '/sessions/h-b'],
    ]);
  });

  test('a session that waits with no request held is told at the look after', async () => {
    await later(0);
    set('a', 'waiting');
    await later(5000);
    expect(sent).toEqual([]);
    await later(5000);
    expect(sent.map((n) => [n.kind, n.actions])).toEqual([['permission', []]]);
  });

  test('the request held says what is asked, whatever word the session waits with', async () => {
    await later(0);
    for (const [id, kind] of [
      ['q', 'question'],
      ['p', 'plan'],
    ] as const) {
      set(id, 'waiting');
      db.update(t.sessions)
        .set({ waitingFor: 'permission prompt' })
        .where(eq(t.sessions.id, id))
        .run();
      requests = [{ ...question(id), kind }];
      await later(1000);
    }
    expect(sent.map((n) => [n.kind, n.subtitle.split(' · ')[0]])).toEqual([
      ['question', 'Asks a question'],
      ['waiting', 'Has a plan for you'],
    ]);
  });

  test('a turn that ended after working a while, with its last words; not a short one', async () => {
    await later(0);
    set('a', 'busy');
    set('b', 'busy');
    await later(1000);
    now += 30_000;
    set('b', 'idle');
    await later(0);
    now += 60_000;
    reply = { at: now, text: 'Looked at it.\nResult: the cart adds up.' };
    set('a', 'idle');
    await later(0);
    await later(5000);
    expect(sent.map((n) => [n.title, n.kind, n.subtitle, n.body])).toEqual([
      ['Session a', 'finished', 'Finished after 2 min · shop', 'the cart adds up.'],
    ]);
  });

  test('one a session in 30 seconds: a question held back comes at a later look', async () => {
    await later(0);
    set('a', 'waiting');
    requests = [permission('a')];
    await later(1000);
    set('a', 'busy');
    requests = [];
    await later(1000);
    now += 1000;
    set('a', 'waiting');
    requests = [permission('a', 'bun run build', 'r2')];
    await later(1000);
    expect(sent).toHaveLength(1);
    await later(30_000);
    expect(sent.map((n) => n.body)).toEqual(['Bash: bun test', 'Bash: bun run build']);
    expect(sent[0]?.replaces).toBe(sent[1]?.replaces);
  });

  test('six a minute in all, the others after that', async () => {
    await later(0);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      set(id, 'waiting');
      requests = [...requests, permission(id)];
    }
    await later(1000);
    expect(sent).toHaveLength(6);
    await later(60_000);
    expect(sent).toHaveLength(8);
  });
});

describe('one way each', () => {
  beforeEach(async () => {
    await later(0);
    set('a', 'waiting');
    requests = [permission('a')];
  });

  test('the desktop app while it notifies, and nowhere else', async () => {
    app = 'rich';
    pages = 2;
    await later(1000);
    expect(shown().map((n) => n.title)).toEqual(['Session a']);
    expect([offered, sent]).toEqual([[], []]);
    // Answered elsewhere: no longer open, so the app takes it back.
    const [id] = notices.forApp().open ?? [];
    expect(shown()[0]?.id).toBe(id ?? '');
    set('a', 'busy');
    requests = [];
    await later(1000);
    expect(notices.forApp()).toEqual({ show: [], open: [] });
  });

  test('a page: the first that claims it, and the server says nothing', async () => {
    pages = 2;
    await later(1000);
    expect(offered).toHaveLength(1);
    const id = offered[0] ?? '';
    expect(notices.claim(id)?.title).toBe('Session a');
    expect(notices.claim(id)).toBeNull();
    expect(notices.claim('another')).toBeNull();
    await Bun.sleep(40);
    expect(sent).toEqual([]);
  });

  test('no page that claims it: the server’s own, and a claim after that is too late', async () => {
    pages = 1;
    await later(1000);
    expect(sent).toEqual([]);
    await Bun.sleep(40);
    expect(sent).toHaveLength(1);
    expect(notices.claim(offered[0] ?? '')).toBeNull();
  });

  test('an older app says by itself what a session asks; the rest goes another way', async () => {
    app = 'older';
    await later(1000);
    expect([shown(), sent]).toEqual([[], []]);
    await notices.tell({ kind: 'again', session: null, title: 'Two questions', text: 'x' });
    expect(sent.map((n) => n.title)).toEqual(['Two questions']);
  });

  test('a linked computer tells it: not here, but for what waits on that one', async () => {
    elsewhere = true;
    await later(1000);
    expect(sent).toEqual([]);
    await notices.tell({ kind: 'computer', session: null, title: 'Paint it', computer: 'Studio' });
    expect(sent.map((n) => n.title)).toEqual(['Paint it']);
  });

  test('somebody typing in the terminal a moment ago is not told', async () => {
    set('a', 'waiting', { inputAt: now });
    await later(1000);
    expect(sent).toEqual([]);
  });

  test('off, or this kind off: nobody', async () => {
    setSettings(db, { notifyKinds: ['finished'] });
    await later(1000);
    setSettings(db, { systemNotifications: false });
    expect(await notices.tell({ kind: 'test', session: null, title: 'Test' })).toBe('none');
    expect(sent).toEqual([]);
  });
});

describe('the phones with the iPhone app open', () => {
  beforeEach(async () => {
    await later(0);
    set('a', 'waiting');
    requests = [permission('a')];
    app = 'rich';
    pages = 1;
  });

  test('are told beside the way it goes here, and each may read it', async () => {
    await later(1000);
    expect(shown()).toHaveLength(1);
    const [told] = phones;
    expect(phones).toEqual([{ id: shown()[0]?.id ?? '' }]);
    expect(notices.forPhone(told?.id ?? '')?.title).toBe('Session a');
    expect(notices.forPhone(told?.id ?? '')?.title).toBe('Session a');
    expect(notices.forPhone('another')).toBeNull();
  });

  test('hear when it is answered, and read it no more', async () => {
    await later(1000);
    const id = phones[0]?.id ?? '';
    set('a', 'busy');
    requests = [];
    expect(notices.forPhone(id)?.id).toBe(id);
    await later(1000);
    expect(phones).toEqual([{ id }, { id, over: true }]);
    expect(notices.forPhone(id)).toBeNull();
    await later(1000);
    expect(phones).toHaveLength(2);
  });

  test('a finished turn can be read for two minutes, and nobody is told that it is over', async () => {
    await notices.tell({ kind: 'finished', session: null, title: 'Done' });
    const id = phones.at(-1)?.id ?? '';
    expect(notices.forPhone(id)?.title).toBe('Done');
    await later(121_000);
    expect(notices.forPhone(id)).toBeNull();
    expect(phones.filter((one) => one.over)).toEqual([]);
  });

  test('also when an older app or a linked computer tells it here', async () => {
    app = 'older';
    await later(1000);
    expect([shown(), sent]).toEqual([[], []]);
    expect(phones).toHaveLength(1);
    elsewhere = true;
    await notices.tell({ kind: 'again', session: null, title: 'Two questions', text: 'x' });
    expect(sent).toEqual([]);
    expect(phones).toHaveLength(2);
  });

  test('not with no page open, while somebody types there, of a test here, or with the kind off', async () => {
    pages = 0;
    set('a', 'waiting', { inputAt: now });
    await later(1000);
    await notices.tell({ kind: 'computer', session: null, title: 'Paint it' });
    pages = 1;
    set('b', 'waiting', { inputAt: now + 1000 });
    requests = [permission('a'), permission('b')];
    await later(1000);
    await notices.tell({ kind: 'test', session: null, title: 'Test' });
    setSettings(db, { notifyKinds: ['finished'] });
    await notices.tell({ kind: 'computer', session: null, title: 'Paint it' });
    expect(phones).toEqual([]);
  });

  test('a test is described as the others are, and sent nowhere', () => {
    const made = notices.describe({ kind: 'test', session: null, title: 'Vitrine' });
    expect([made.title, made.kind, phones, offered]).toEqual(['Vitrine', 'test', [], []]);
  });
});

describe('what comes into the Inbox', () => {
  const limit = (key: string) =>
    raiseNotification(
      db,
      { kind: 'plan-limit', title: 'Most of the week is used', body: '90%', key },
      { now },
    );

  test('is told only of the kinds the owner turned on, each once', async () => {
    await later(0);
    now += 1000;
    limit('one');
    await later(1000);
    expect(sent).toEqual([]);
    setSettings(db, { notifyKinds: ['limits'] });
    now += 1000;
    limit('two');
    await later(1000);
    await later(5000);
    expect(sent.map((n) => [n.title, n.subtitle, n.body, n.urgent, n.picture])).toEqual([
      ['Most of the week is used', 'Limits and heavy use', '90%', false, null],
    ]);
  });

  test('a blocker, which is on until the owner says otherwise, as one that holds a session up', async () => {
    await later(0);
    now += 1000;
    raiseNotification(db, { kind: 'blocked', title: 'Blocked: merging', body: 'Say yes' }, { now });
    await later(1000);
    expect(sent.map((n) => [n.subtitle, n.title, n.body, n.urgent])).toEqual([
      ['Blocked', 'Blocked: merging', 'Say yes', true],
    ]);
  });

  test('what a session sends is told as its own, also about another session', async () => {
    setSettings(db, { notifyKinds: ['messages'] });
    await later(0);
    set('a', 'idle');
    set('b', 'idle');
    now += 1000;
    raiseNotification(
      db,
      { kind: 'note', title: 'Look at this', about: { type: 'session', id: 'b' } },
      { now, from: { by: 'session', sessionId: 'a' } },
    );
    await later(1000);
    expect(sent.map((n) => [n.title, n.group, n.body, n.to])).toEqual([
      ['Session a', 'session:a', 'Look at this', '/s/b'],
    ]);
  });

  test('not when the owner keeps the kind quiet', async () => {
    setSettings(db, { notifyKinds: ['teams'], inboxQuiet: ['team-made'] });
    await later(0);
    now += 1000;
    raiseNotification(db, { kind: 'team-made', title: 'A team was made' }, { now });
    await later(1000);
    expect(sent).toEqual([]);
  });
});

describe('a button pressed in the app', () => {
  let id = '';
  beforeEach(async () => {
    await later(0);
    app = 'rich';
    set('a', 'waiting');
    requests = [permission('a')];
    await later(1000);
    id = shown()[0]?.id ?? '';
  });

  test('answers by the way the card’s answer takes, once', async () => {
    expect(shown()[0]?.actions.map((a) => a.id)).toEqual(['allow', 'deny']);
    expect(await notices.press(id, 'allow', null)).toBe('done');
    expect(given).toEqual([['r-a', { kind: 'allow' }]]);
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    expect(given).toHaveLength(1);
  });

  test('told again later, it has the same buttons and answers the same; not once that is over', async () => {
    const facts = { kind: 'again', session: null, title: 'Session a', text: 'x' } as const;
    await notices.tell(facts, { asks: 'a' });
    const again = shown().find((n) => n.kind === 'again');
    expect([again?.body, again?.actions.length]).toEqual(['Bash: bun test', 2]);
    expect(await notices.press(again?.id ?? '', 'deny', null)).toBe('done');
    expect(given).toEqual([['r-a', { kind: 'deny' }]]);
    expect(await notices.press(again?.id ?? '', 'deny', null)).toBe('gone');
  });

  test('nothing for a notification that is not known, or a button it did not have', async () => {
    expect(await notices.press('ask:b:1', 'allow', null)).toBe('gone');
    expect(await notices.press(id, 'reply', 'yes')).toBe('gone');
    expect(await notices.press(id, 'choice:0', null)).toBe('gone');
    expect(given).toEqual([]);
  });

  test('nothing for a card already answered, nor for the one that came after it', async () => {
    requests = [];
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    requests = [permission('a', 'rm -rf build', 'r2')];
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    expect(given).toEqual([]);
  });

  test('of two sessions that ask, each answers its own, with its own buttons', async () => {
    set('b', 'waiting');
    requests = [...requests, question('b')];
    await later(1000);
    const other = shown().find((n) => n.group === 'session:b')?.id ?? '';
    expect(await notices.press(id, 'choice:1', null)).toBe('gone');
    expect(await notices.press(other, 'allow', null)).toBe('gone');
    expect(given).toEqual([]);
    expect(await notices.press(other, 'choice:1', null)).toBe('done');
    expect(given).toEqual([['r-b', { kind: 'answers', answers: { 'Which one?': 'Blue' } }]]);
    expect(requests.map((r) => r.id)).toEqual(['r-a']);
  });

  test('what a session asks the app to open is allowed for this once, and only while it waits', async () => {
    set('c', 'busy');
    const wants = {
      action: 'open-url',
      target: 'https://shop.example/cart',
      why: 'ready',
    } as const;
    const asked = askSystem(db, { sessionId: 'c', projectId: null, root: dir }, wants, {
      word: 'here',
      installed: true,
      own: { port: 4747, names: [] },
      folder: dir,
      now: Date.now(),
    });
    if (!asked || typeof asked === 'string') throw new Error(`not asked: ${asked}`);
    await later(1000);
    await later(5000);
    const one = shown().find((n) => n.group === 'session:c');
    expect(one?.actions.map((a) => a.id)).toEqual(['allow', 'deny']);
    expect(await notices.press(one?.id ?? '', 'reply', 'yes')).toBe('gone');
    expect(await notices.press(one?.id ?? '', 'allow', null)).toBe('done');
    expect(requestById(db, asked.id)).toMatchObject({ state: 'allowed', reach: 'once' });
    expect(await notices.press(one?.id ?? '', 'deny', null)).toBe('gone');
    expect(given).toEqual([]);
  });

  test('each of several requests in one wait has a notification of its own, and none comes back', async () => {
    const first = shown()[0];
    requests = [permission('a', 'bun run build', 'r2')];
    await later(1000);
    requests = [permission('a', 'bun run lint', 'r3')];
    await later(1000);
    expect(shown()).toEqual([]);
    expect(notices.forApp().open).not.toContain(id);
    await later(31_000);
    const [now] = shown();
    expect(now?.body).toBe('Bash: bun run lint');
    expect(now?.id).not.toBe(id);
    // To an app each is another, whichever it shows at this moment.
    expect(now?.replaces).not.toBe(first?.replaces);
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    expect(given).toEqual([]);
    expect(await notices.press(now?.id ?? '', 'allow', null, now?.shows)).toBe('done');
    expect(given).toEqual([['r3', { kind: 'allow' }]]);
  });

  test('told again later, it answers the request it told of and no later one', async () => {
    const facts = { kind: 'again', session: null, title: 'Session a', text: 'x' } as const;
    await notices.tell(facts, { asks: 'a' });
    const again = shown().find((n) => n.kind === 'again');
    expect(again?.actions).toHaveLength(2);
    requests = [permission('a', 'bun run lint', 'r2')];
    await later(31_000);
    expect(await notices.press(again?.id ?? '', 'allow', null)).toBe('gone');
    expect(await notices.press(again?.id ?? '', 'deny', null)).toBe('gone');
    expect(given).toEqual([]);
    expect(notices.forApp().open).not.toContain(again?.id);
    expect(shown().map((n) => n.body)).toEqual(['Bash: bun run lint']);
  });

  test('an app that says what the pressed one showed is answered for that alone', async () => {
    const shows = shown()[0]?.shows;
    expect(shows).toBeString();
    for (const other of ['', null, `${shows}0`]) {
      expect([other, await notices.press(id, 'allow', null, other)]).toEqual([other, 'gone']);
    }
    expect(given).toEqual([]);
    expect(await notices.press(id, 'allow', null, shows)).toBe('done');
  });

  test('a long address a session asks to have opened stands in it whole', async () => {
    set('c', 'busy');
    const target = `https://shop.example/${'a'.repeat(79)}`;
    const wants = { action: 'open-url', target, why: 'ready' } as const;
    askSystem(db, { sessionId: 'c', projectId: null, root: dir }, wants, {
      word: 'here',
      installed: true,
      own: { port: 4747, names: [] },
      folder: dir,
      now: Date.now(),
    });
    await later(1000);
    await later(5000);
    const one = shown().find((n) => n.group === 'session:c');
    expect(one?.actions).toHaveLength(2);
    expect(one?.body).toBe(`Open an address: ${target}`);
  });

  test('nothing when the request asks for something else than it showed', async () => {
    requests = [permission('a', 'rm -rf build')];
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    expect(given).toEqual([]);
  });

  test('nothing once the owner turned the buttons off or hid what is said', async () => {
    setSettings(db, { notificationAnswers: false });
    expect(await notices.press(id, 'allow', null)).toBe('gone');
    setSettings(db, { notificationAnswers: true, notificationsHide: true });
    expect(await notices.press(id, 'deny', null)).toBe('gone');
    expect(given).toEqual([]);
  });
});
