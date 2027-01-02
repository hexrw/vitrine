// The master's earlier conversations (docs/master.md, "Earlier conversations"): the list, its order
// and when each is deleted; one read, continued and deleted now, with its undo; what the sweep
// leaves alone; the closing pass over a conversation continued; the default of seven days; and who
// is refused. The Agent SDK is a fake that writes a transcript as Claude Code does. The store and
// Claude Code's folder are temporary ones.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import { MASTER_FOLDER } from '../src/core/sessions.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import { relayAnswer } from '../src/server/computer-may.ts';
import { routeAnswer } from '../src/server/mac-only.ts';
import type { MasterActs } from '../src/server/master/acts.ts';
import { FRESH_NOTE, FRESH_TOLD } from '../src/server/master/prompt.ts';
import { masterRoutes } from '../src/server/master/routes.ts';
import { Master, type MasterOptions } from '../src/server/master/service.ts';
import { addMessage, getConversation, spentSince } from '../src/server/master/store.ts';
import { sessionRefusal } from '../src/server/owner-table.ts';
import type { MasterEarlierList, MasterState } from '../src/shared/types.ts';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-master-history-')));
process.env.VITRINE_HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');
process.env.HOME = join(home, 'home');
mkdirSync(process.env.HOME, { recursive: true });
const db: Db = open();
const FOLDER = join(home, MASTER_FOLDER);
const TRANSCRIPTS = join(home, 'claude', 'projects', encodeCwd(FOLDER));
mkdirSync(TRANSCRIPTS, { recursive: true });

const made: Master[] = [];
afterAll(async () => {
  for (const master of made) await master.close();
  db.sqlite.close();
  rmSync(home, { recursive: true, force: true });
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Noon of a day, so a few hours on are the same day. */
const NOON = new Date(2026, 11, 20, 12).getTime();
let clock = NOON;

// ------------------------------------------------------------ the fake SDK

interface Run {
  prompt: string;
  resume: string | null;
  /** The closing pass's turn, not an answer in the chat. */
  pass: boolean;
}
let runs: Run[] = [];
/** What a session's answers cost so far: Claude Code reports the running total. */
const totals = new Map<string, number>();
const ANSWER_USD = 0.01;
/** More than an answer, so a pass counted with them shows. */
const PASS_USD = 0.015;

const transcript = (session: string) => join(TRANSCRIPTS, `${session}.jsonl`);

const fakeSdk = {
  tool: (name: string) => ({ name }),
  createSdkMcpServer: (o: { name: string; tools: unknown[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({
    prompt,
    options,
  }: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: { resume?: string; systemPrompt?: string };
  }) {
    const pass = String(options.systemPrompt ?? '').includes('at most three short notes');
    const session = options.resume ?? crypto.randomUUID();
    async function* go() {
      const input = prompt[Symbol.asyncIterator]();
      const words = (await input.next()).value?.message.content ?? '';
      runs.push({ prompt: words, resume: options.resume ?? null, pass });
      writeFileSync(transcript(session), '{}\n');
      const total = (totals.get(session) ?? 0) + (pass ? PASS_USD : ANSWER_USD);
      totals.set(session, total);
      yield { type: 'system', subtype: 'init', session_id: session };
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: pass ? 'NONE' : 'Here it is.',
        total_cost_usd: total,
        num_turns: 1,
        usage: { input_tokens: 100, output_tokens: 20 },
        errors: [],
      };
      await input.next();
    }
    return Object.assign(go(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;

const masterWith = (options: Partial<MasterOptions> = {}): Master => {
  const master = new Master({
    db,
    notify: () => {},
    hosted: async () => [],
    acts: {} as MasterActs,
    sdk: async () => fakeSdk,
    claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
    now: () => clock,
    folder: FOLDER,
    watchEveryMs: 60_000,
    eventsEveryMs: 0,
    ...options,
  });
  made.push(master);
  return master;
};

async function ask(master: Master, words: string): Promise<MasterState> {
  clock += 60_000;
  await master.send(words);
  await master.settled();
  return master.state();
}

/** A conversation with the owner's words in it, left for a new one; its id. */
async function left(master: Master, words: string): Promise<string> {
  const state = await ask(master, words);
  clock += 60_000;
  master.newConversation();
  await master.settled();
  return state.conversation?.id ?? '';
}

const titles = (list: MasterEarlierList) => list.conversations.map((c) => c.title);
const lastRun = () => runs.filter((r) => !r.pass).at(-1);
const passes = () => runs.filter((r) => r.pass).length;

beforeEach(() => {
  clock = NOON;
  runs = [];
  totals.clear();
  resetSettings(db, null);
  for (const table of [t.masterCards, t.masterMessages, t.masterConversations]) {
    db.delete(table).run();
  }
});

// ------------------------------------------------------------------ the list

describe('the list', () => {
  test('the one left last first, with its first words, its last use, its messages and its day', async () => {
    const master = masterWith();
    expect(master.earlier()).toEqual({ keepDays: 7, conversations: [] });
    const first = await left(master, 'Which sessions wait on me?\nAnd which are done?');
    const second = await left(master, `Plan ${'the release '.repeat(20)}`);
    await ask(master, 'The current one');

    const list = master.earlier();
    expect(list.conversations.map((c) => c.id)).toEqual([second, first]);
    expect(list.conversations[1]).toMatchObject({
      title: 'Which sessions wait on me? And which are done?',
      messages: 2,
      // Written at one minute past, left at two: seven days from when it was left.
      deleteAt: NOON + 2 * 60_000 + 7 * DAY,
    });
    expect(list.conversations[1]?.lastAt).toBeLessThan(NOON + 2 * 60_000);
    expect(list.conversations[0]?.title.length).toBeLessThanOrEqual(80);
  });

  test('one left empty is not listed', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    // The new one holds nothing yet; going back to the first leaves it empty.
    master.continueEarlier(first);
    expect(master.earlier().conversations).toEqual([]);
  });

  test('the days follow the setting', async () => {
    const master = masterWith();
    await left(master, 'Hello');
    const at = master.earlier().conversations[0]?.deleteAt ?? 0;
    setSettings(db, { masterKeepDays: 30 });
    expect(master.earlier().keepDays).toBe(30);
    expect(master.earlier().conversations[0]?.deleteAt).toBe(at + 23 * DAY);
  });
});

// ------------------------------------------------------------ read, continue

describe('continue', () => {
  test('reading one shows its messages and changes nothing', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const current = (await ask(master, 'The current one')).conversation?.id;
    const read = master.readEarlier(first);
    expect(read.messages.map((m) => [m.role, m.text])).toEqual([
      ['owner', 'Hello'],
      ['master', 'Here it is.'],
    ]);
    expect(read).toMatchObject({ id: first, title: 'Hello', resumes: true });
    expect(master.state().conversation?.id).toBe(current ?? '');
  });

  test('swaps the current one and the earlier one, and the next message resumes its Claude session', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const session = getConversation(db, first)?.claudeSessionId ?? '';
    const second = (await ask(master, 'The other one')).conversation?.id ?? '';

    expect(master.continueEarlier(first).conversation?.id).toBe(first);
    expect(master.earlier().conversations.map((c) => c.id)).toEqual([second]);
    const state = await ask(master, 'Where were we?');
    expect(state.conversation?.id).toBe(first);
    expect(state.conversation?.messages.map((m) => m.text)).toEqual([
      'Hello',
      'Here it is.',
      'Where were we?',
      'Here it is.',
    ]);
    expect(lastRun()?.resume).toBe(session);
  });

  test('a clock that stands still does not bring the other one back', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    await ask(master, 'The other one');
    master.continueEarlier(first);
    await master.send('In the same millisecond');
    await master.settled();
    expect(master.state().conversation?.id).toBe(first);
  });

  test('without its transcript it starts fresh, and the chat and the master are told so', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const session = getConversation(db, first)?.claudeSessionId ?? '';
    await ask(master, 'The other one');
    rmSync(transcript(session));
    expect(master.readEarlier(first).resumes).toBe(false);

    const state = master.continueEarlier(first);
    expect(state.conversation?.messages.at(-1)).toMatchObject({ role: 'event', text: FRESH_NOTE });
    await ask(master, 'Where were we?');
    expect(lastRun()?.resume).toBeNull();
    expect(lastRun()?.prompt).toContain(FRESH_TOLD);
    // Once: from here it resumes the new Claude session.
    await ask(master, 'And then?');
    expect(lastRun()?.resume).not.toBeNull();
    expect(lastRun()?.prompt).not.toContain(FRESH_TOLD);
  });

  test('the closing pass reads the one left, and the continued one again only once more is said', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    expect(passes()).toBe(1);
    const second = (await ask(master, 'The other one')).conversation?.id ?? '';
    master.continueEarlier(first);
    await master.settled();
    expect(passes()).toBe(2);
    expect(getConversation(db, second)?.state).toBe('noted');
    // Left again with nothing new said: read already.
    master.continueEarlier(second);
    master.sweep();
    await master.settled();
    expect(passes()).toBe(2);
    // Something said since: read again when it is left.
    await ask(master, 'One thing more');
    master.newConversation();
    await master.settled();
    expect(passes()).toBe(3);
    expect(runs.at(-1)?.prompt).toContain('One thing more');
  });

  test('an answer in a continued one costs what it costs, not what the closing pass added', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    master.continueEarlier(first);
    const state = await ask(master, 'Where were we?');
    expect(state.conversation?.messages.at(-1)?.costUsd).toBeCloseTo(ANSWER_USD, 6);
  });

  test('refused while an answer is written, for the current one, and for one that is not there', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const current = (await ask(master, 'The current one')).conversation?.id ?? '';
    expect(() => master.continueEarlier(current)).toThrow('That is the current conversation');
    expect(() => master.readEarlier('nothing')).toThrow('No such conversation');
    await master.send('A question');
    expect(() => master.continueEarlier(first)).toThrow('The master is answering');
    await master.settled();
    expect(master.state().conversation?.id).toBe(current);
  });
});

// ------------------------------------------------------------ delete, the sweep

describe('delete', () => {
  test('Delete now: gone at once, back with Undo, for good when its time has passed', async () => {
    const master = masterWith({ undoMs: 30 });
    const first = await left(master, 'Hello');
    const session = getConversation(db, first)?.claudeSessionId ?? '';
    await ask(master, 'The current one');

    expect(titles(master.deleteEarlier(first))).toEqual([]);
    expect(() => master.readEarlier(first)).toThrow('No such conversation');
    expect(titles(master.keepEarlier(first))).toEqual(['Hello']);

    master.deleteEarlier(first);
    await Bun.sleep(80);
    expect(() => master.keepEarlier(first)).toThrow('It is deleted already.');
    expect(getConversation(db, first)).toBeNull();
    expect(existsSync(transcript(session))).toBe(false);
  });

  test('what it cost today stays counted, and nothing of it shows in the current one', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const current = await ask(master, 'The current one');
    const day = new Date(clock).setHours(0, 0, 0, 0);
    const before = spentSince(db, day).costUsd;
    master.deleteEarlier(first);
    // A server that stops does not wait for the undo's time.
    await master.close();
    expect(getConversation(db, first)).toBeNull();
    expect(spentSince(db, day).costUsd).toBeCloseTo(before, 6);
    const after = masterWith().state().conversation;
    expect(after?.messages.map((m) => m.text)).toEqual(
      current.conversation?.messages.map((m) => m.text) ?? [],
    );
  });

  test('the current one is never deleted', async () => {
    const master = masterWith();
    const current = (await ask(master, 'The current one')).conversation?.id ?? '';
    expect(() => master.deleteEarlier(current)).toThrow('That is the current conversation');
  });
});

describe('the sweep', () => {
  test('deletes an earlier one after seven days without use, never the current one', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const current = (await ask(master, 'The current one')).conversation?.id ?? '';
    const day = getConversation(db, first)?.activeAt ?? 0;
    clock = day + 7 * DAY;
    expect(master.sweep().conversations).toBe(0);
    clock += 1;
    expect(master.sweep().conversations).toBe(1);
    expect(getConversation(db, first)).toBeNull();
    clock += 60 * DAY;
    master.sweep();
    expect(master.state().conversation?.id).toBe(current);
  });

  test('leaves a continued one alone, and counts the other one from the day it was left', async () => {
    const master = masterWith();
    const first = await left(master, 'Hello');
    const second = (await ask(master, 'The other one')).conversation?.id ?? '';
    clock += 6 * DAY;
    master.continueEarlier(first);
    clock += 2 * DAY;
    expect(master.sweep().conversations).toBe(0);
    expect(master.state().conversation?.id).toBe(first);
    expect(master.earlier().conversations.map((c) => c.id)).toEqual([second]);
  });

  test('one left today is kept seven days, with its transcript, however old its last message is', async () => {
    const master = masterWith();
    const first = (await ask(master, 'Hello')).conversation?.id ?? '';
    const session = getConversation(db, first)?.claudeSessionId ?? '';
    const old = clock / 1000;
    utimesSync(transcript(session), old, old);
    clock += 20 * DAY;
    master.newConversation();
    await ask(master, 'The current one');
    master.sweep();
    expect(titles(master.earlier())).toEqual(['Hello']);
    expect(existsSync(transcript(session))).toBe(true);
    clock += 8 * DAY;
    master.sweep();
    expect(titles(master.earlier())).toEqual([]);
    expect(existsSync(transcript(session))).toBe(false);
  });
});

describe('the first start with the list', () => {
  /** A store from before the list: a conversation last used 20 days ago, and the current one. */
  function before(): string {
    const old = NOON - 20 * DAY;
    db.delete(t.settings).run();
    db.insert(t.masterConversations)
      .values([
        { id: 'c-old', claudeSessionId: 's-old', startedAt: old, lastOwnerAt: old, activeAt: old },
        { id: 'c-now', startedAt: NOON - DAY, activeAt: NOON - DAY },
      ])
      .run();
    addMessage(db, {
      conversationId: 'c-old',
      role: 'owner',
      text: 'Old',
      state: 'done',
      now: old,
    });
    writeFileSync(transcript('s-old'), '{}\n');
    utimesSync(transcript('s-old'), old / 1000, old / 1000);
    return 'c-old';
  }

  test('one 20 days old stays for seven days from then, with its transcript, and goes after', () => {
    const old = before();
    const master = masterWith();
    expect(master.sweep().conversations).toBe(0);
    expect(existsSync(transcript('s-old'))).toBe(true);
    expect(master.earlier().conversations).toMatchObject([
      { id: old, lastAt: NOON - 20 * DAY, deleteAt: NOON + 7 * DAY },
    ]);
    expect(master.readEarlier(old).deleteAt).toBe(NOON + 7 * DAY);
    clock = NOON + 7 * DAY;
    expect(master.sweep().conversations).toBe(0);
    clock += 1;
    expect(master.sweep().conversations).toBe(1);
    expect(existsSync(transcript('s-old'))).toBe(false);
  });

  test('that moment is kept once: a later start and settings put back do not move it', () => {
    before();
    masterWith();
    clock = NOON + 3 * DAY;
    resetSettings(db, null);
    expect(masterWith().earlier().conversations[0]?.deleteAt).toBe(NOON + 7 * DAY);
  });

  test('the sweep deletes each one right after the moment its line names, whatever the setting', async () => {
    before();
    setSettings(db, { masterKeepDays: 3 });
    const master = masterWith();
    clock = NOON + 2 * DAY;
    await ask(master, 'Said after the update');
    master.newConversation();
    await ask(master, 'The current one');
    const due = master.earlier().conversations.map((c) => [c.id, c.deleteAt] as const);
    expect(due).toHaveLength(2);
    for (const [id, deleteAt] of due.toReversed()) {
      clock = deleteAt;
      master.sweep();
      expect(getConversation(db, id)).not.toBeNull();
      clock = deleteAt + 1;
      master.sweep();
      expect(getConversation(db, id)).toBeNull();
    }
  });

  test('a fresh install: seven days from the last use, as ever', async () => {
    db.delete(t.settings).run();
    const master = masterWith();
    clock = NOON + 10 * DAY;
    const first = await left(master, 'Hello');
    const used = getConversation(db, first)?.activeAt ?? 0;
    expect(master.earlier().conversations[0]?.deleteAt).toBe(used + 7 * DAY);
  });
});

// -------------------------------------------------------------- the setting

describe('masterKeepDays', () => {
  test('seven where nobody set it; a store that set it keeps its own, thirty included', () => {
    expect(getSettings(db).masterKeepDays).toBe(7);
    setSettings(db, { masterKeepDays: 30 });
    expect(getSettings(db).masterKeepDays).toBe(30);
    // Another setting saved writes none of it.
    resetSettings(db, null);
    setSettings(db, { masterDailyBudgetUsd: 2 });
    expect(
      db
        .select()
        .from(t.settings)
        .all()
        .map((r) => r.key),
    ).not.toContain('masterKeepDays');
  });
});

// ---------------------------------------------------------- the routes, who may

describe('the routes', () => {
  const app = new Hono();
  const master = masterWith();
  masterRoutes(app, master, async (req) => (await req.json()) as Record<string, unknown>);
  const call = async (method: string, path: string) => {
    const res = await app.request(`/api/master/conversations${path}`, { method });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  test('list, read, continue, delete and keep', async () => {
    const first = await left(master, 'Hello');
    await ask(master, 'The current one');
    expect(await call('GET', '')).toMatchObject({
      status: 200,
      body: { keepDays: 7, conversations: [{ id: first }] },
    });
    expect((await call('GET', `/${first}`)).body).toMatchObject({ id: first, resumes: true });
    expect((await call('GET', '/nothing')).status).toBe(404);
    expect((await call('DELETE', `/${first}`)).body).toMatchObject({ conversations: [] });
    expect((await call('POST', `/${first}/continue`)).status).toBe(404);
    expect((await call('POST', `/${first}/keep`)).body).toMatchObject({
      conversations: [{ id: first }],
    });
    expect((await call('POST', `/${first}/continue`)).body).toMatchObject({
      conversation: { id: first },
    });
    expect((await call('DELETE', `/${first}`)).status).toBe(409);
    setSettings(db, { master: false });
    expect((await call('GET', '')).status).toBe(403);
  });

  const ROUTES = [
    ['GET', '/api/master/conversations'],
    ['GET', '/api/master/conversations/c1'],
    ['POST', '/api/master/conversations/c1/continue'],
    ['POST', '/api/master/conversations/c1/keep'],
    ['DELETE', '/api/master/conversations/c1'],
  ] as const;

  for (const [method, path] of ROUTES) {
    test(`${method} ${path}: a session and a linked computer are refused, a paired device is not`, () => {
      expect(sessionRefusal(method, path)).toEqual(expect.any(String));
      expect(relayAnswer(method, path)).toBe('never');
      expect(routeAnswer(method, path)).toBe('device');
    });
  }
});

// A note of a watch alone is a conversation too: it says so by having no words of the owner's.
test('a conversation the owner wrote nothing in has no title', async () => {
  const master = masterWith();
  const first = await left(master, 'Hello');
  db.delete(t.masterMessages).run();
  addMessage(db, { conversationId: first, role: 'event', text: 'x', state: 'done', now: clock });
  expect(master.earlier().conversations).toMatchObject([{ id: first, title: '', messages: 1 }]);
});
