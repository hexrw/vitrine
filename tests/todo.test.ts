// Action items and the To do list: the record kind, its versions, keys, closing by the agent
// and by the owner, expiry and purge on a clock the test sets, what the hooks are told, and
// the API the To do page reads.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { oldItemsNews, ownerNote, staleNote, TODO_NOTE_MAX } from '../src/cli/hook.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  closeRecord,
  createRecord,
  getRecord,
  listRecords,
  listVersions,
  RecordError,
  updateRecord,
} from '../src/core/records.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import {
  closeOlder,
  closeTodo,
  DAY_MS,
  expiringSoon,
  listTodo,
  ownerChanges,
  reopenTodo,
  staleOf,
  sweepTodo,
  upsertAction,
} from '../src/core/todo.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  ActionRecord,
  BoardResponse,
  RecordVersionsResponse,
  TodoCloseResponse,
  TodoReopenResponse,
  TodoResponse,
  WorkRecord,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-todo-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;
/** The test's clock: every write below happens at a time it sets. */
const T0 = Date.UTC(2026, 0, 1);
const at = (day: number) => ({ now: T0 + day * DAY_MS });

beforeAll(() => {
  db = open();
  for (const id of ['one', 'two', 'facts', 'pr-a', 'pr-b', 'api']) store.ensureSession(db, id);
  store.setSession(db, 'pr-a', { ticket: 'SHOP-7' });
  store.setSession(db, 'pr-b', { ticket: 'SHOP-7' });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const action = (r: WorkRecord | null | undefined): ActionRecord => {
  if (r?.kind !== 'action') throw new Error(`not an action: ${r?.kind}`);
  return r;
};
const DRAFT = 'Thanks for the review!\n\n  - fixed the rounding\n  - kept the old endpoint\n';

describe('the action kind', () => {
  test('carries its kind, place, recipient, draft as written, why and key', () => {
    const made = action(
      createRecord(
        db,
        'one',
        {
          kind: 'action',
          text: 'Post the review reply on the pull request',
          actionKind: 'comment',
          where: 'https://github.com/acme/shop/pull/7',
          draft: DRAFT,
          why: 'The reviewer asked',
          key: 'PR7-Reply',
        },
        'agent',
        at(0),
      ),
    );
    expect(made).toMatchObject({
      state: 'open',
      actionKind: 'comment',
      where: 'https://github.com/acme/shop/pull/7',
      to: null,
      why: 'The reviewer asked',
      key: 'pr7-reply',
      position: 1,
      createdBy: 'agent',
      closedAt: null,
      closedBy: null,
    });
    // Kept byte for byte: leading spaces, blank lines and the final newline.
    expect(made.draft).toBe(DRAFT);
    expect(
      action(createRecord(db, 'one', { kind: 'action', text: 'Rotate the key' }, 'agent', at(0))),
    ).toMatchObject({ actionKind: 'manual', where: null, draft: null, position: 2 });
  });

  test('refuses what does not fit', () => {
    const bad = (input: Record<string, unknown>, message: RegExp) =>
      expect(() =>
        createRecord(db, 'one', { kind: 'action', text: 'x', ...input }, 'agent'),
      ).toThrow(message);
    bad({ actionKind: 'phone' }, /actionKind: one of manual, comment, message, review, provide/);
    bad({ key: 'two words' }, /key: a short slug/);
    bad({ draft: 'x'.repeat(20_001) }, /draft: at most 20000/);
    bad({ state: 'expired' }, /set by Vitrine itself/);
    bad({ answer: 'no' }, /not a field of a action record: answer/);
    expect(() => createRecord(db, 'one', { kind: 'goal', text: 'x', key: 'k' }, 'agent')).toThrow(
      RecordError,
    );
  });
});

describe('versions', () => {
  test('every change of text, state or a field is a new version; the old ones stay readable', () => {
    const made = action(
      createRecord(db, 'two', { kind: 'action', text: 'Send the numbers' }, 'agent', at(0)),
    );
    updateRecord(db, made.id, { draft: 'Q3 is 41k.', to: 'Dana' }, 'agent', at(1));
    updateRecord(db, made.id, { evidence: [] }, 'agent', at(2)); // nothing it shows changed
    closeRecord(db, made.id, { state: 'done' }, 'owner', at(3));
    const versions = listVersions(db, made.id)!;
    expect(versions.map((v) => [v.n, v.at, v.by, v.sessionId, v.record.state])).toEqual([
      [1, T0, 'agent', 'two', 'open'],
      [2, T0 + DAY_MS, 'agent', 'two', 'open'],
      [3, T0 + 3 * DAY_MS, 'owner', null, 'done'],
    ]);
    expect(action(versions[0]?.record).draft).toBeNull();
    expect(action(versions[1]?.record)).toMatchObject({ draft: 'Q3 is 41k.', to: 'Dana' });
    expect(action(getRecord(db, made.id))).toMatchObject({
      state: 'done',
      closedBy: 'owner',
      closedAt: T0 + 3 * DAY_MS,
    });
    expect(listVersions(db, 'no-such-record')).toBeNull();
  });

  test('the other kinds keep versions too', () => {
    const goal = createRecord(db, 'facts', { kind: 'goal', text: 'Ship it' }, 'agent')!;
    updateRecord(db, goal.id, { text: 'Ship it today' }, 'owner');
    expect(listVersions(db, goal.id)?.map((v) => [v.by, v.record.text])).toEqual([
      ['agent', 'Ship it'],
      ['owner', 'Ship it today'],
    ]);
  });
});

describe('keys', () => {
  test('a later call with the same key updates the item, never adds a second', () => {
    const first = upsertAction(
      db,
      'pr-a',
      { text: 'Reply to the review', key: 'pr7-reply', actionKind: 'comment' },
      'agent',
      at(0),
    )!;
    expect(first).toMatchObject({ created: true, reopened: null });
    const again = upsertAction(
      db,
      'pr-a',
      { text: 'Reply to the review', key: 'PR7-reply', draft: 'Done, thanks.' },
      'agent',
      at(1),
    )!;
    expect(again).toMatchObject({ created: false, reopened: null });
    expect(again.record.id).toBe(first.record.id);
    expect(again.record.draft).toBe('Done, thanks.');
    expect(listRecords(db, 'pr-a').filter((r) => r.kind === 'action')).toHaveLength(1);
    expect(listVersions(db, first.record.id)).toHaveLength(2);
  });

  test('another session of the same ticket finds it; a closed one opens again', () => {
    const item = upsertAction(db, 'pr-a', { text: 'x', key: 'pr7-reply' }, 'agent', at(2))!.record;
    closeRecord(db, item.id, { state: 'done' }, 'owner', at(3));
    const later = upsertAction(
      db,
      'pr-b',
      { text: 'Reply to the second review', key: 'pr7-reply' },
      'agent',
      at(4),
    )!;
    expect(later).toMatchObject({ created: false, reopened: 'done' });
    expect(later.record).toMatchObject({
      id: item.id,
      sessionId: 'pr-a',
      state: 'open',
      closedAt: null,
      closedBy: null,
    });
    // The version says which session wrote it.
    expect(listVersions(db, item.id)?.at(-1)).toMatchObject({ by: 'agent', sessionId: 'pr-b' });
    expect(listRecords(db, 'pr-b').filter((r) => r.kind === 'action')).toEqual([]);
    // A session of no ticket, or another ticket, gets its own.
    expect(upsertAction(db, 'facts', { text: 'x', key: 'pr7-reply' }, 'agent')?.created).toBe(true);
  });
});

describe('the owner and the agent close it', () => {
  test('bulk close: an action done, a question answered; closed ones and other kinds skipped', () => {
    const a = action(
      createRecord(db, 'two', { kind: 'action', text: 'Approve the plan' }, 'agent'),
    );
    const q = createRecord(db, 'two', { kind: 'question', text: 'Keep it?' }, 'agent')!;
    const g = createRecord(db, 'two', { kind: 'goal', text: 'Not to do' }, 'agent')!;
    expect(closeTodo(db, [a.id, q.id, g.id, 'nope'], 'done', 'owner')).toEqual({
      closed: 2,
      ids: [a.id, q.id],
      sessions: ['two'],
    });
    expect(getRecord(db, a.id)).toMatchObject({ state: 'done', closedBy: 'owner' });
    expect(getRecord(db, q.id)).toMatchObject({ state: 'answered', closedBy: 'owner' });
    expect(getRecord(db, g.id)?.state).toBe('open');
    expect(closeTodo(db, [a.id], 'dropped', 'owner').closed).toBe(0);
  });

  test('reopened together as the owner: open ones, unknown ids and other kinds skipped', () => {
    const a = createRecord(db, 'two', { kind: 'action', text: 'Pick a name' }, 'agent')!;
    const q = createRecord(db, 'facts', { kind: 'question', text: 'Which one?' }, 'agent')!;
    const still = createRecord(db, 'two', { kind: 'action', text: 'Still open' }, 'agent')!;
    const g = createRecord(db, 'two', { kind: 'goal', text: 'Reached' }, 'agent')!;
    closeRecord(db, g.id, { state: 'met' }, 'owner');
    closeTodo(db, [a.id, q.id], 'dropped', 'owner');
    expect(reopenTodo(db, [a.id, still.id, q.id, g.id, 'nope', a.id])).toEqual({
      reopened: 2,
      ids: [a.id, q.id],
      sessions: ['two', 'facts'],
    });
    for (const id of [a.id, q.id]) {
      expect(getRecord(db, id)).toMatchObject({ state: 'open', closedAt: null, closedBy: null });
    }
    expect(listVersions(db, a.id)?.at(-1)).toMatchObject({ by: 'owner' });
    expect(getRecord(db, g.id)?.state).toBe('met');
    expect(reopenTodo(db, [a.id])).toEqual({ reopened: 0, ids: [], sessions: [] });
  });
});

describe('expiry and purge', () => {
  // Long before everything else in this file, so other tests' records are never old enough.
  const E0 = T0 - 1000 * DAY_MS;
  const on = (day: number) => ({ now: E0 + day * DAY_MS });

  test('open items expire after the setting; closed ones go after the trash retention', () => {
    setSettings(db, { todoExpiryDays: 30, trashRetentionDays: 10 });
    const sid = 'expiry';
    store.ensureSession(db, sid);
    const old = action(createRecord(db, sid, { kind: 'action', text: 'Old' }, 'agent', on(0)));
    const fresh = action(createRecord(db, sid, { kind: 'action', text: 'Fresh' }, 'agent', on(20)));
    const question = createRecord(db, sid, { kind: 'question', text: 'Q?' }, 'agent', on(0))!;
    const answered = createRecord(
      db,
      sid,
      { kind: 'question', text: 'Answered?', state: 'answered' },
      'agent',
      on(0),
    )!;
    const done = action(
      createRecord(db, sid, { kind: 'action', text: 'Done', state: 'done' }, 'agent', on(0)),
    );
    // Records of fact, however old, are never touched.
    const facts = [
      createRecord(db, sid, { kind: 'decision', text: 'Server side' }, 'agent', on(0))!,
      createRecord(
        db,
        sid,
        { kind: 'verification', text: 'Ran it', state: 'passed', method: 'test' },
        'agent',
        on(0),
      )!,
      createRecord(
        db,
        sid,
        { kind: 'human', text: 'Approved', category: 'approved', asked: true },
        'agent',
        on(0),
      )!,
      createRecord(
        db,
        sid,
        { kind: 'untracked', text: 'Raised a limit', target: 'server', where: 'web-1' },
        'agent',
        on(0),
      )!,
    ];

    // Day 29: nothing expires yet, and the closed action (closed on day 0, retention 10) goes
    // for good; day 31: the two untouched open ones expire.
    expect(sweepTodo(db, E0 + 29.9 * DAY_MS)).toEqual({ expired: [], purged: 1, sessions: [sid] });
    expect(getRecord(db, done.id)).toBeNull();
    const swept = sweepTodo(db, E0 + 31 * DAY_MS);
    expect(swept.expired.map((r) => r.text).sort()).toEqual(['Old', 'Q?']);
    expect(swept.purged).toBe(0);
    expect(swept.sessions).toEqual([sid]);
    expect(getRecord(db, old.id)).toMatchObject({
      state: 'expired',
      closedBy: 'system',
      closedAt: E0 + 31 * DAY_MS,
    });
    expect(listVersions(db, old.id)?.at(-1)).toMatchObject({ by: 'system', sessionId: null });
    expect(getRecord(db, fresh.id)?.state).toBe('open');
    expect(getRecord(db, question.id)?.state).toBe('expired');

    // Expired ones are in the closed view until the retention, then gone; an answered question stays.
    const closed = listTodo(db, 'closed', E0 + 32 * DAY_MS).items.filter(
      (i) => i.session.id === sid,
    );
    expect(closed.map((i) => [i.ref, i.record.state, i.purgeAt])).toEqual(
      expect.arrayContaining([
        ['a1', 'expired', E0 + 41 * DAY_MS],
        ['q1', 'expired', E0 + 41 * DAY_MS],
      ]),
    );
    expect(sweepTodo(db, E0 + 42 * DAY_MS).purged).toBe(2);
    expect(getRecord(db, old.id)).toBeNull();
    expect(getRecord(db, question.id)).toBeNull();
    expect(getRecord(db, answered.id)?.state).toBe('answered');
    for (const f of facts) expect(getRecord(db, f.id)?.state).toBe(f.state);
    // Fresh was changed on day 20: it expires on day 50.
    expect(sweepTodo(db, E0 + 49 * DAY_MS).expired).toEqual([]);
    expect(sweepTodo(db, E0 + 51 * DAY_MS).expired.map((r) => r.id)).toEqual([fresh.id]);
    setSettings(db, { trashRetentionDays: 30 });
  });

  test('close everything older than N days drops them as the owner', () => {
    const sid = 'older';
    store.ensureSession(db, sid);
    const now = E0 - 500 * DAY_MS;
    const a = createRecord(db, sid, { kind: 'action', text: 'Ancient' }, 'agent', {
      now: now - 9 * DAY_MS,
    })!;
    const b = createRecord(db, sid, { kind: 'action', text: 'Recent' }, 'agent', {
      now: now - DAY_MS,
    })!;
    expect(closeOlder(db, 7, now)).toEqual({ closed: 1, ids: [a.id], sessions: [sid] });
    expect(getRecord(db, a.id)).toMatchObject({ state: 'dropped', closedBy: 'owner' });
    expect(getRecord(db, b.id)?.state).toBe('open');
  });
});

describe('what the hooks tell the session', () => {
  test("the owner's change, the latest one of each item; what expires soon; what is stale", () => {
    const sid = 'hooked';
    store.ensureSession(db, sid);
    setSettings(db, { todoExpiryDays: 30 });
    const now = T0 + 40 * DAY_MS;
    const a = action(createRecord(db, sid, { kind: 'action', text: 'Post it' }, 'agent', at(39)));
    const old = action(
      createRecord(db, sid, { kind: 'action', text: 'Ping Dana' }, 'agent', at(12)),
    );
    closeRecord(db, a.id, { state: 'done' }, 'owner', at(39.5));
    const changes = ownerChanges(db, sid, now);
    expect(changes.map((c) => [c.record.id, c.state, c.n])).toEqual([[a.id, 'done', 2]]);
    expect(ownerNote(changes)).toBe(
      'Vitrine, from the owner: a1 done by the owner: "Post it". Do not ask for these again.',
    );
    expect(expiringSoon(db, sid, now).map((r) => r.id)).toEqual([old.id]);
    expect(staleOf(db, sid, now).map((r) => r.id)).toEqual([old.id]);
    expect(staleNote(staleOf(db, sid, now), now)).toBe(
      'Vitrine: open for the owner and unchanged for a week: a2 "Ping Dana" (28 d). Confirm ' +
        'each with the owner: keep (vitrine action REF open), update, or close (done, dropped).',
    );
  });

  test('a prompt reminds the session of its old open items, at most once a day', () => {
    const sid = 'old-items';
    store.ensureSession(db, sid);
    setSettings(db, { todoExpiryDays: 30 });
    createRecord(db, sid, { kind: 'action', text: 'Rotate the key' }, 'agent', at(0));
    createRecord(db, sid, { kind: 'question', text: 'Keep the flag?' }, 'agent', at(1));
    // Two days on: nothing old enough yet (3 days by default).
    expect(oldItemsNews(db, sid, T0 + 2 * DAY_MS)).toBeNull();
    const day3 = T0 + 3 * DAY_MS;
    const note =
      'Vitrine: 1 of your open items for the owner is unchanged for 3 days or more. List them ' +
      'with vitrine action list, then close what is done or no longer needed (vitrine action REF ' +
      'done or dropped) and update the rest.';
    expect(oldItemsNews(db, sid, day3)).toBe(note);
    expect(note.length).toBeLessThanOrEqual(TODO_NOTE_MAX);
    // Once a day: not again until a day has passed.
    expect(oldItemsNews(db, sid, day3 + 23 * 3_600_000)).toBeNull();
    expect(oldItemsNews(db, sid, day3 + DAY_MS)).toBe(
      note.replace(
        '1 of your open items for the owner is',
        '2 of your open items for the owner are',
      ),
    );
    // Off at 0; quiet when nothing is old.
    setSettings(db, { todoRemindAfterDays: 0 });
    expect(oldItemsNews(db, sid, day3 + 3 * DAY_MS)).toBeNull();
    setSettings(db, { todoRemindAfterDays: 10 });
    expect(oldItemsNews(db, sid, day3 + 5 * DAY_MS)).toBeNull();
    setSettings(db, { todoRemindAfterDays: 3 });
  });

  test('notes stay within their budget, counting what does not fit', () => {
    const sid = 'many';
    store.ensureSession(db, sid);
    const records = Array.from({ length: 12 }, (_, n) =>
      createRecord(
        db,
        sid,
        { kind: 'action', text: `Do the thing number ${n} ${'x'.repeat(60)}` },
        'agent',
        at(0),
      ),
    ).map(action);
    const note = staleNote(records, T0 + 20 * DAY_MS)!;
    expect(note.length).toBeLessThanOrEqual(TODO_NOTE_MAX);
    expect(note).toMatch(/; \d+ more\. Confirm/);
    const owner = ownerNote(records.map((record, n) => ({ record, n, state: 'dropped' })))!;
    expect(owner.length).toBeLessThanOrEqual(TODO_NOTE_MAX);
  });
});

describe('the API', () => {
  let app: ReturnType<typeof createApp>;
  let hub: ChangeHub;
  const changed: (string[] | null)[] = [];
  beforeAll(() => {
    hub = new ChangeHub(1);
    hub.subscribe((_at, sessions) => changed.push(sessions));
    app = createApp({ db, hub, webRoot: join(HOME, 'web') });
  });
  afterAll(() => hub.close());

  const get = async <T>(path: string) => {
    const res = await app.request(path);
    return { status: res.status, body: (await res.json()) as T };
  };
  const post = async <T>(path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as T };
  };

  test('the list, an item’s history, closing in bulk and by age; the board counts them', async () => {
    const sid = 'api';
    const a = action(
      createRecord(
        db,
        sid,
        {
          kind: 'action',
          text: 'Send the date',
          actionKind: 'message',
          to: '#support',
          draft: 'Thursday.',
        },
        'agent',
      ),
    );
    const changed2 = action(updateRecord(db, a.id, { draft: 'Friday.' }, 'agent'));
    const q = createRecord(db, sid, { kind: 'question', text: 'Ship Friday?' }, 'agent')!;

    const open = await get<TodoResponse>('/api/todo');
    expect(open.status).toBe(200);
    const mine = open.body.items.filter((i) => i.session.id === sid);
    expect(mine.map((i) => [i.ref, i.versions, i.record.kind])).toEqual([
      ['q1', 1, 'question'],
      ['a1', 2, 'action'],
    ]);
    expect(mine[1]?.expiresAt).toBe(changed2.updatedAt + 30 * DAY_MS);
    expect(mine[1]?.session).toMatchObject({ id: sid, hostedId: null, ticket: null });
    const board = (await get<BoardResponse>('/api/sessions')).body.sessions.find(
      (s) => s.id === sid,
    );
    expect(board).toMatchObject({ openActions: 1, openQuestions: 1 });

    const history = await get<RecordVersionsResponse>(`/api/records/${a.id}/versions`);
    expect(history.body.versions.map((v) => action(v.record).draft)).toEqual([
      'Thursday.',
      'Friday.',
    ]);
    expect((await get(`/api/records/nope/versions`)).status).toBe(404);

    const before = changed.length;
    const closed = await post<TodoCloseResponse>('/api/todo/close', { ids: [a.id], state: 'done' });
    expect(closed).toEqual({ status: 200, body: { closed: 1, ids: [a.id] } });
    await Bun.sleep(15);
    expect(changed.slice(before)).toContainEqual([sid]);
    expect(getRecord(db, a.id)).toMatchObject({ state: 'done', closedBy: 'owner' });
    const closedView = await get<TodoResponse>('/api/todo?view=closed');
    expect(closedView.body.items.some((i) => i.record.id === a.id)).toBe(true);

    expect((await post('/api/todo/close', { ids: [q.id], state: 'answered' })).status).toBe(400);
    expect((await post('/api/todo/close', { ids: [], state: 'done' })).status).toBe(400);
    expect((await post('/api/todo/close-older', { days: 0 })).status).toBe(400);
    const older = (await post<TodoCloseResponse>('/api/todo/close-older', { days: 1 })).body;
    expect(older.ids).toHaveLength(older.closed);
    expect((await get('/api/todo?view=all')).status).toBe(400);
    // Reopened by the owner through the records API: open again, the expiry clock reset.
    const reopened = await app.request(`/api/records/${a.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'open' }),
    });
    expect(reopened.status).toBe(200);
    expect(getRecord(db, a.id)).toMatchObject({ state: 'open', closedAt: null, closedBy: null });

    // Undo of a close, one or many.
    await post('/api/todo/close', { ids: [a.id, q.id], state: 'dropped' });
    const undo = await post<TodoReopenResponse>('/api/todo/reopen', { ids: [q.id, a.id] });
    expect(undo).toEqual({
      status: 200,
      body: { reopened: 2, ids: [q.id, a.id], sessions: [sid] },
    });
    for (const bad of [{}, { ids: [] }, { ids: [1] }, { ids: [a.id], state: 'open' }]) {
      expect((await post('/api/todo/reopen', bad)).status).toBe(400);
    }
    const many = Array.from({ length: 1001 }, () => a.id);
    expect((await post('/api/todo/reopen', { ids: many })).status).toBe(400);
  });
});
