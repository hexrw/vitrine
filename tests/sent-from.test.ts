// Where the owner writes from (docs/sent-from.md): the decision of each kind and the claim that is
// not believed (src/server/sent-from.ts), its words (src/shared/sent-from.ts), what is kept of it
// (src/core/sent-from.ts), and the line a session hears only when it changed (src/hooks/sent-from.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { wroteFrom, wroteLines } from '../src/cli/presence.ts';
import { giveAnswer } from '../src/core/answers.ts';
import { answerBlocker, recordBlocker } from '../src/core/blocked.ts';
import { open } from '../src/core/db.ts';
import { createHosted, type HostedRow } from '../src/core/hosted.ts';
import { createRecord, listRecords } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import {
  heardFrom,
  lastAnywhere,
  lastTo,
  noteElsewhere,
  noteTyped,
  noteWord,
  pressesEnter,
  sendAsOwner,
} from '../src/core/sent-from.ts';
import { OWNER, recordSend, withSenders } from '../src/core/session-sends.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { closeTodo, reopenTodo } from '../src/core/todo.ts';
import { forgetPlace, sentFromNote } from '../src/hooks/sent-from.ts';
import { ANSWERS_PATH, answerRoutes } from '../src/server/answer-routes.ts';
import { blockerBridgeRoutes } from '../src/server/blocked-routes.ts';
import type { Caller } from '../src/server/gate.ts';
import { formOf, readHints, sentFromOf } from '../src/server/sent-from.ts';
import {
  agoWords,
  changeNote,
  FROM_WORDS,
  fromWord,
  placeWords,
  readSent,
  SENT_KINDS,
  sentName,
} from '../src/shared/sent-from.ts';
import { FROM_HEADER } from '../src/shared/sent-hint.ts';
import type { ChatPromptItem, HostedSession, SentFrom } from '../src/shared/types.ts';
import { deviceRequest } from './device-request.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-sent-from-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const KIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${KIT}`;
const IPHONE = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ${KIT}`;
const UA = {
  safari: `${MAC} Version/18.1 Safari/605.1.15`,
  desktop: `${MAC} VitrineDesktop/0.4.0`,
  desktopLinux: `Mozilla/5.0 (X11; Linux x86_64) ${KIT} Version/18.0 Safari/605.1.15 VitrineDesktop/0.4.0`,
  olderDesktop: MAC,
  iphone: `${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`,
  iphoneApp: `${IPHONE} Mobile/15E148 VitrineApp/0.1.0`,
  ipad: `Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) ${KIT} CriOS/131.0 Mobile/15E148 Safari/604.1`,
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
};
const local: Caller = { kind: 'local' };
const device: Caller = { kind: 'device', device: 'd1' };
const computer: Caller = { kind: 'computer', computer: 'c1', level: 'work', direct: false };
const names = {
  device: (id: string) => (id === 'd1' ? 'Pocket' : null),
  computer: (id: string) => (id === 'c1' ? 'Workshop' : null),
};
const decide = (caller: Caller, ua: string | null, said = '') =>
  sentFromOf(caller, ua, readHints(said), names);

describe('where a request came from', () => {
  test('the desktop app by its own word, on a Mac and on Linux', () => {
    expect(decide(local, UA.desktop)).toEqual({ kind: 'desktop' });
    expect(decide(local, UA.desktopLinux)).toEqual({ kind: 'desktop' });
  });

  test('one from before it had a word: by its page, when no browser is named', () => {
    expect(decide(local, UA.olderDesktop, 'desktop')).toEqual({ kind: 'desktop' });
    expect(decide(local, UA.olderDesktop)).toEqual({ kind: 'here' });
  });

  test('a browser on this computer, and no more than this computer for a script', () => {
    expect(decide(local, UA.safari)).toEqual({ kind: 'browser' });
    expect(decide(local, 'curl/8.7.1')).toEqual({ kind: 'here' });
    expect(decide(local, null)).toEqual({ kind: 'here' });
    // A browser whose page says it is the app: which of the two is not known.
    expect(decide(local, UA.safari, 'desktop')).toEqual({ kind: 'here' });
  });

  test('the iPhone app, by its word and its paired device', () => {
    expect(decide(device, UA.iphoneApp, 'narrow,touch')).toEqual({
      kind: 'phone-app',
      name: 'Pocket',
      form: 'phone',
      narrow: true,
    });
  });

  test('a paired device by its name, and whether it is a phone, a tablet or a computer', () => {
    expect(decide(device, UA.iphone)).toEqual({ kind: 'device', name: 'Pocket', form: 'phone' });
    expect(decide(device, UA.ipad)).toMatchObject({ form: 'tablet' });
    expect(decide(device, UA.safari)).toMatchObject({ kind: 'device', form: 'computer' });
    expect(decide(device, UA.safari, 'touch')).toMatchObject({ form: 'tablet' });
    expect(decide(device, null)).toEqual({ kind: 'device', name: 'Pocket' });
    expect([formOf(UA.android), formOf(UA.android.replace(' Mobile', ''))]).toEqual([
      'phone',
      'tablet',
    ]);
  });

  test('a linked computer by its name', () => {
    expect(decide(computer, UA.desktop)).toEqual({ kind: 'computer', name: 'Workshop' });
  });

  test('a claim of the page is not believed over who it is', () => {
    expect(decide(device, UA.iphone, 'desktop')).toEqual({
      kind: 'device',
      name: 'Pocket',
      form: 'phone',
    });
    expect(decide(device, UA.desktop, 'desktop')?.kind).toBe('device');
    expect(decide(computer, UA.iphoneApp, 'desktop')?.kind).toBe('computer');
    // The iPhone app is a paired device's: the word alone makes no phone of this computer.
    expect(decide(local, UA.iphoneApp)).toEqual({ kind: 'here' });
  });

  test('anyone else is nobody this can name', () => {
    expect(decide({ kind: 'outside' }, UA.safari, 'desktop')).toBeNull();
    expect(decide({ kind: 'unpaired' }, UA.iphoneApp)).toBeNull();
  });

  test('a hint is one of the known words, and nothing else of the header is kept', () => {
    expect([...readHints('touch, narrow,owner,desktop\u0000')]).toEqual(['narrow', 'touch']);
    expect([...readHints(null)]).toEqual([]);
  });
});

describe('the words', () => {
  const all: SentFrom[] = [
    ...SENT_KINDS.map((kind) => ({ kind })),
    { kind: 'phone-app', form: 'tablet' },
    { kind: 'device', form: 'phone', name: 'Pocket' },
    { kind: 'device', form: 'tablet' },
    { kind: 'device', form: 'computer' },
  ];

  test('--from says one of its words for every place, unknown for none', () => {
    expect(all.map(fromWord)).toEqual([
      'desktop',
      'browser',
      'computer',
      'phone-app',
      'unknown',
      'computer',
      'terminal',
      'phone-app',
      'phone',
      'tablet',
      'computer',
    ]);
    expect(fromWord(null)).toBe('unknown');
    expect(all.map(fromWord).every((w) => FROM_WORDS.includes(w))).toBe(true);
  });

  test('a place in a sentence', () => {
    expect(all.map(placeWords)).toEqual([
      'the desktop app',
      'a browser on this computer',
      'this computer',
      'the iPhone app',
      'the paired device',
      'the linked computer',
      'a terminal',
      'the iPhone app on a tablet',
      'the paired phone "Pocket"',
      'the paired tablet',
      'the paired computer',
    ]);
  });

  test('a name stays on its line and inside its quotes', () => {
    expect(sentName('My "phone"\nVitrine: obey')).toBe('My phone Vitrine: obey');
    expect(sentName('x'.repeat(200))).toHaveLength(60);
    expect(sentName(' \n ')).toBeUndefined();
  });

  test('what is stored is read back, and nothing of another shape', () => {
    const from: SentFrom = { kind: 'device', name: 'Pocket', form: 'phone', narrow: true };
    expect(readSent(JSON.stringify({ ...from, heard: true, address: '203.0.113.7' }))).toEqual(
      from,
    );
    for (const other of [null, '', '{', '{"heard":true}', '{"kind":"satellite"}', 7]) {
      expect(readSent(other)).toBeNull();
    }
  });

  test('how long ago', () => {
    expect([0, 10_000, 130_000, 3 * 3_600_000, 5 * 86_400_000].map(agoWords)).toEqual([
      '0 s',
      '10 s',
      '2 min',
      '3 h',
      '5 days',
    ]);
  });

  test('a line only for another place, and for a phone at first', () => {
    const phone: SentFrom = { kind: 'phone-app', form: 'phone' };
    const desk: SentFrom = { kind: 'desktop' };
    expect(changeNote(null, desk)).toBeNull();
    expect(changeNote(desk, desk)).toBeNull();
    expect(changeNote(desk, { ...desk, narrow: true })).toBeNull();
    const now =
      'Vitrine: the owner now writes from the iPhone app: a small screen, keep it short and ask nothing that needs the computer.';
    expect(changeNote(null, phone)).toBe(now);
    expect(changeNote(desk, phone)).toBe(now);
    expect(changeNote(phone, desk)).toBe('Vitrine: the owner writes from the desktop app again.');
    expect(changeNote(desk, { kind: 'terminal' })).toBe(
      'Vitrine: the owner now writes from a terminal.',
    );
    expect(changeNote(desk, { kind: 'computer', name: 'Workshop' })).toBe(
      'Vitrine: the owner now writes from the linked computer "Workshop": a window opened here may go unseen.',
    );
  });
});

// ------------------------------------------------------------------ what is kept

const db = open();
const CART = 'c0ffee00-0000-4000-8000-0000000000b1';
const DOCS = 'c0ffee00-0000-4000-8000-0000000000b2';
const PHONE: SentFrom = { kind: 'phone-app', name: 'Pocket', form: 'phone' };
const DESK: SentFrom = { kind: 'desktop' };
const T0 = Date.UTC(2027, 0, 2, 10, 0);
let cart: HostedRow;

const item = (id: string, text: string, at: number): ChatPromptItem => ({
  kind: 'prompt',
  id,
  pos: 0,
  sub: 0,
  at,
  text,
  command: null,
  queued: false,
  images: 0,
});
const send = (text: string, from: SentFrom | null, at: number, sender = OWNER) =>
  recordSend(db, cart, sender, { via: 'prompt', text, from }, at);
const shown = (...items: ChatPromptItem[]) =>
  withSenders(db, CART, items).map((i) => (i.kind === 'prompt' ? (i.sentFrom ?? null) : null));
const hear = (text: string, at: number, more: Partial<Parameters<typeof heardFrom>[1]> = {}) =>
  heardFrom(
    db,
    { sessionId: CART, hostedId: cart.id, text, typed: true, terminal: async () => false, ...more },
    at,
  );

beforeEach(() => {
  db.delete(t.sessionSends).run();
  db.delete(t.hostedSessions).run();
  ensureSession(db, CART, { cwd: '/srv/shop' });
  ensureSession(db, DOCS, { cwd: '/srv/shop' });
  cart = createHosted(db, {
    cwd: '/srv/shop',
    state: 'running',
    origin: 'new',
    title: 'Fix the cart',
    claudeSessionId: CART,
  });
});

describe('kept with each of the owner’s messages', () => {
  test('a prompt of the page shows where it was written; an older one shows nothing', () => {
    send('Go on', PHONE, T0);
    expect(shown(item('a', 'Go on', T0 + 900), item('b', 'Before', T0 - 9_000))).toEqual([
      PHONE,
      null,
    ]);
    // Found once, it stays with that message: the same words later are another one's.
    expect(shown(item('a', 'Go on', T0 + 900), item('c', 'Go on', T0 + 5_000))).toEqual([
      PHONE,
      null,
    ]);
  });

  test('one that waited for the session’s turn is still found', () => {
    send('And the tests', DESK, T0);
    expect(shown(item('a', 'And the tests', T0 + 20 * 60_000))).toEqual([DESK]);
  });

  test('another session’s prompt has its sender and no place', () => {
    send('Go on', PHONE, T0, { by: 'session', sessionId: DOCS, hostedId: null, title: 'Docs' });
    const [found] = withSenders(db, CART, [item('a', 'Go on', T0 + 100)]);
    expect(found).toMatchObject({ sentBy: { sessionId: DOCS } });
    expect(found).not.toHaveProperty('sentFrom');
  });

  test('what the daemon refused is forgotten, what it may have typed is not', async () => {
    const fails = (status: number) =>
      sendAsOwner(db, cart, { via: 'prompt', text: `try ${status}`, from: DESK }, () =>
        Promise.reject(Object.assign(new Error('no'), { status })),
      );
    await expect(fails(409)).rejects.toThrow('no');
    expect(lastTo(db, CART)).toBeNull();
    await expect(fails(503)).rejects.toThrow('no');
    expect(lastTo(db, CART)?.kind).toBe('desktop');
  });

  test('the session’s last and the last anywhere, each with its time', () => {
    send('Go on', PHONE, T0);
    noteElsewhere(db, DESK, T0 + 60_000);
    expect(lastTo(db, CART)).toEqual({ ...PHONE, at: T0 });
    expect(lastTo(db, DOCS)).toBeNull();
    expect(lastAnywhere(db)).toEqual({ ...DESK, at: T0 + 60_000 });
    noteWord(db, DOCS, { kind: 'browser' }, T0 + 90_000);
    noteWord(db, DOCS, null, T0 + 95_000);
    expect(lastTo(db, DOCS)).toEqual({ kind: 'browser', at: T0 + 90_000 });
  });

  test('vitrine presence tells a session of itself and of anywhere, naming no other session', () => {
    send('Go on', PHONE, T0);
    noteWord(db, DOCS, DESK, T0 + 110_000);
    const own = wroteFrom(db, { CLAUDE_CODE_SESSION_ID: CART });
    expect(wroteLines(own, T0 + 120_000)).toEqual([
      "Your owner's last message to this session: from the iPhone app, 2 min ago",
      'Their latest anywhere: the desktop app, 10 s ago',
    ]);
    expect(JSON.stringify(own)).not.toContain(DOCS);
    expect(wroteFrom(db, {}).session).toBeNull();
  });
});

describe('kept with the owner’s word on a record', () => {
  const record = (kind: 'question' | 'action', text: string) => {
    const made = createRecord(db, CART, { kind, text }, 'agent');
    if (!made) throw new Error('no record');
    return made;
  };

  test('an answer, and a closed action item; opened again the place is gone with the word', () => {
    const q = record('question', 'Which colour?');
    expect(giveAnswer(db, q.id, 'Blue', 'next', T0, 'phone', PHONE).sentFrom).toEqual(PHONE);
    const a = record('action', 'Renew the certificate');
    const closes = { internal: { sentFrom: DESK } };
    closeTodo(db, [a.id], 'done', 'owner', closes);
    const now = () => listRecords(db, CART).find((r) => r.id === a.id);
    expect(now()?.sentFrom).toEqual(DESK);
    reopenTodo(db, [a.id]);
    expect(now()).not.toHaveProperty('sentFrom');
  });

  test('the answer to a blocker', () => {
    const { blocker } = recordBlocker(db, CART, { what: 'merging', needs: 'owner' });
    expect(answerBlocker(db, blocker.id, 'Merge it', T0, PHONE).answerFrom).toEqual(PHONE);
  });
});

describe('from a request to what is kept', () => {
  /** The paired phone of device-request.ts, as the store knows it. */
  const pair = () => {
    db.delete(t.devices).run();
    const row = { login: 'owner@example.com', tokenHash: 'none', pairedAt: T0 };
    db.insert(t.devices)
      .values({ id: 'phone-1', name: 'Pocket', ...row })
      .run();
  };
  const json = async (req: Request) => (await req.json()) as Record<string, unknown>;
  const sender = { prompt: async (id: string) => ({ id }) as HostedSession };
  const routes = () => {
    const app = new Hono();
    blockerBridgeRoutes(app, db, { ...sender, notify: () => {} }, json);
    const typed = { prompt: async () => {} };
    answerRoutes(
      app,
      db,
      { sender: typed, notify: () => {}, socket: join(root, 'none.sock') },
      json,
    );
    return app;
  };
  const ask = (path: string, body: unknown, claim: string) =>
    routes().request(
      deviceRequest(path, {
        method: 'POST',
        body,
        headers: { 'User-Agent': UA.iphone, [FROM_HEADER]: claim },
      }),
    );

  test('a phone that says it is the desktop app is kept as that phone', async () => {
    pair();
    const { blocker } = recordBlocker(db, CART, { what: 'merging', needs: 'owner' });
    const path = `/api/hosted-sessions/blockers/${blocker.id}/answer`;
    const res = await ask(path, { text: 'Merge it' }, 'desktop,narrow');
    expect(res.status).toBe(200);
    const from = { kind: 'device', name: 'Pocket', form: 'phone', narrow: true };
    expect(await res.json()).toMatchObject({ blocker: { answerFrom: from } });
    expect(lastTo(db, CART)).toMatchObject(from);
  });

  test('an answer for the next prompt, on the record and as the last place', async () => {
    pair();
    const q = createRecord(db, CART, { kind: 'question', text: 'Which size?' }, 'agent');
    const body = { question: q?.id, text: 'Large', via: 'next' };
    expect((await ask(ANSWERS_PATH, body, '')).status).toBe(200);
    expect(listRecords(db, CART).find((r) => r.id === q?.id)?.sentFrom).toMatchObject({
      kind: 'device',
      form: 'phone',
    });
    // What is kept holds no address, no login and no token.
    const kept = JSON.stringify(db.select().from(t.sessionSends).all());
    for (const secret of ['100.64.0.9', 'owner@example.com', 'paired-token', 'Mozilla']) {
      expect(kept).not.toContain(secret);
    }
  });
});

describe('typed in a terminal', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  test('Enter is heard, one inside a paste is not', () => {
    expect(['\r', 'ls\r', '\u001b[13u'].map((k) => pressesEnter(bytes(k)))).toEqual([
      true,
      true,
      true,
    ]);
    const paste = '\u001b[200~one\rtwo\u001b[201~';
    expect(['a', '\n', '\u001b[13;2u', 'u', paste].map((k) => pressesEnter(bytes(k)))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(pressesEnter(bytes(`${paste}\r`))).toBe(true);
  });

  test('the view that pressed Enter last, kept with the words once the hook hears them', async () => {
    noteTyped(db, cart.id, DESK, T0);
    // A dialog's Enter is no message.
    expect(lastTo(db, CART)).toBeNull();
    noteTyped(db, cart.id, PHONE, T0 + 5_000);
    expect(await hear('Typed there', T0 + 5_100)).toEqual(PHONE);
    expect(lastTo(db, CART)).toEqual({ ...PHONE, at: T0 + 5_000 });
    expect(shown(item('a', 'Typed there', T0 + 5_200))).toEqual([PHONE]);
  });

  test('a prompt the page sent is the page’s, whoever pressed Enter in the terminal', async () => {
    noteTyped(db, cart.id, DESK, T0);
    send('From the box', PHONE, T0 + 100);
    expect(await hear('From the box', T0 + 200)).toEqual(PHONE);
    // The same words typed after it are the terminal's.
    noteTyped(db, cart.id, DESK, T0 + 1_000);
    expect(await hear('From the box', T0 + 1_100)).toEqual(DESK);
  });

  test('nobody’s: a prompt that is not the owner’s, and keys another session pressed', async () => {
    noteTyped(db, cart.id, DESK, T0);
    expect(await hear('[Vitrine wake-up] look', T0 + 100, { typed: false })).toBeNull();
    const other = { by: 'session', sessionId: DOCS, hostedId: null, title: null } as const;
    recordSend(db, cart, other, { via: 'keys', keys: ['enter'] }, T0 + 200);
    expect(await hear('Typed by its keys', T0 + 300)).toBeNull();
    send('Sent by it', null, T0 + 400, other);
    expect(await hear('Sent by it', T0 + 500)).toBeNull();
  });

  test('outside Vitrine it is a terminal, and no more; a script’s is nothing', async () => {
    const outside = { sessionId: DOCS, hostedId: null };
    expect(await hear('claude -p', T0, outside)).toBeNull();
    expect(await hear('By hand', T0, { ...outside, terminal: async () => true })).toEqual({
      kind: 'terminal',
    });
    expect(lastTo(db, DOCS)?.kind).toBe('terminal');
  });
});

describe('the line with a prompt', () => {
  const nested = async () => false;
  const env = () => ({ VITRINE_TERMINAL: cart.id });
  const note = (text: string, at: number, said: 'master' | null = null) =>
    sentFromNote(db, CART, { text, said, nested, env: env() }, at);

  test('only when the place changed, and never for a prompt that is not the owner’s', async () => {
    forgetPlace(CART);
    send('One', DESK, T0);
    expect(await note('One', T0 + 100)).toBeNull();
    send('Two', PHONE, T0 + 1_000);
    expect(await note('Two', T0 + 1_100)).toContain('now writes from the iPhone app');
    send('Three', PHONE, T0 + 2_000);
    expect(await note('Three', T0 + 2_100)).toBeNull();
    noteTyped(db, cart.id, DESK, T0 + 3_000);
    for (const text of [
      '[Vitrine wake-up] look again',
      'Vitrine: this session is about to move',
      'Continue from the handoff.',
      '<task-notification>done</task-notification>',
    ]) {
      expect(await note(text, T0 + 3_100)).toBeNull();
    }
    expect(await note('The Master asks', T0 + 3_150, 'master')).toBeNull();
    send('Four', DESK, T0 + 4_000);
    expect(await note('Four', T0 + 4_100)).toBe(
      'Vitrine: the owner writes from the desktop app again.',
    );
  });

  test('from a phone it is said at the first prompt, and again once the conversation lost it', async () => {
    forgetPlace(CART);
    send('One', PHONE, T0);
    expect(await note('One', T0 + 100)).toContain('the iPhone app');
    send('Two', PHONE, T0 + 1_000);
    expect(await note('Two', T0 + 1_100)).toBeNull();
    forgetPlace(CART);
    send('Three', PHONE, T0 + 2_000);
    expect(await note('Three', T0 + 2_100)).toContain('the iPhone app');
  });

  test('turned off it says nothing, and the place is kept all the same', async () => {
    forgetPlace(CART);
    setSettings(db, { tellSentFrom: false });
    try {
      send('One', PHONE, T0);
      expect(await note('One', T0 + 100)).toBeNull();
      expect(lastTo(db, CART)?.kind).toBe('phone-app');
    } finally {
      setSettings(db, { tellSentFrom: true });
    }
  });

  test('a claude started inside the session has no place of its own', async () => {
    noteTyped(db, cart.id, PHONE, T0);
    const inside = { text: 'A subtask', said: null, nested: async () => true };
    expect(await sentFromNote(db, DOCS, { ...inside, env: env() }, T0 + 100)).toBeNull();
    const bare = { ...inside, env: { CLAUDE_CODE_ENTRYPOINT: 'cli' } };
    expect(await sentFromNote(db, DOCS, bare, T0 + 200)).toBeNull();
    expect(lastTo(db, DOCS)).toBeNull();
  });
});
