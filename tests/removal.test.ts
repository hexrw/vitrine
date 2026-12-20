// Removing for good (src/core/removal.ts, src/core/removed.ts; the routes in
// src/server/lifecycle.ts): every column that holds a session's id is named; what goes, what stays
// and what loses its link only; the refused ones keep everything; usage totals do not change;
// Vitrine's own files go and nothing outside its data folder; sync, the history import and the
// backfill do not bring a removed session back, and a transcript written again does; placeholder
// work items go with their last session; a removed work item stays gone on a mention and comes
// back on an explicit pick; the preview equals the removal; the routes are Mac-only.

import type { SQLQueryBindings } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { parsePullRequestUrl, parseWorkItemUrl } from '../src/core/forge.ts';
import { createHosted } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { archive } from '../src/core/lifecycle.ts';
import { createRecord } from '../src/core/records.ts';
import {
  previewRemoval,
  removeSessions,
  removeWorkItem,
  SESSION_COLUMNS,
} from '../src/core/removal.ts';
import { sessionRemovedAt, workItemRemoved } from '../src/core/removed.ts';
import * as schema from '../src/core/schema.ts';
import { importHistory, syncLive } from '../src/core/sessions.ts';
import * as store from '../src/core/store.ts';
import { newSessionPrompt } from '../src/core/ticket-start.ts';
import {
  backfillWork,
  linkRefs,
  linkSessionWorkItem,
  linkWorkItemPullRequest,
  upsertPullRequest,
  upsertWorkItem,
} from '../src/core/work.ts';
import { writeState } from '../src/hooks/state.ts';
import { lifecycleRoutes } from '../src/server/lifecycle.ts';
import { macOnlyRoute, routeAnswer } from '../src/server/mac-only.ts';
import type { SessionRemovalResponse } from '../src/shared/types.ts';
import { sandbox } from './sessions-env.ts';

const box = sandbox('vitrine-removal-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
const HOUR = 3_600_000;

afterAll(() => {
  db.sqlite.close();
  box.cleanup();
});

// ------------------------------------------------------------------ fixtures

const NAMED = /(session_id|hosted_id)$|^created_by_ref$/;

/** Every `table.column` of schema.ts named like one that holds a session's or hosted record's id. */
function sessionColumns(): string[] {
  const found: string[] = [];
  for (const value of Object.values(schema)) {
    if (!is(value, SQLiteTable)) continue;
    const config = getTableConfig(value);
    for (const c of config.columns) if (NAMED.test(c.name)) found.push(`${config.name}.${c.name}`);
  }
  return found;
}

let serial = 0;

/** Inserts a row with these values, every other required column filled; answers its rowid. */
function plant(table: string, values: Record<string, SQLQueryBindings>): number {
  const columns = db.sqlite.query(`PRAGMA table_info(${table})`).all() as {
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }[];
  const row: Record<string, SQLQueryBindings> = {};
  for (const c of columns) {
    if (c.name in values) row[c.name] = values[c.name] ?? null;
    else if (c.pk === 1 && /^INTEGER$/i.test(c.type)) continue;
    else if ((c.notnull === 1 || c.pk > 0) && c.dflt_value === null) {
      row[c.name] = /INT/i.test(c.type) ? 1 : /REAL/i.test(c.type) ? 1.5 : `fx-${++serial}`;
    }
  }
  const names = Object.keys(row);
  const done = db.sqlite
    .query(
      `INSERT OR IGNORE INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    )
    .run(...names.map((n) => row[n] ?? null));
  if (done.changes > 0) return Number(done.lastInsertRowid);
  const [first] = Object.entries(values);
  if (!first) throw new Error(`nothing planted in ${table}`);
  return (
    db.sqlite.query(`SELECT rowid AS r FROM ${table} WHERE ${first[0]} = ?`).get(first[1]) as {
      r: number;
    }
  ).r;
}

/** A transcript in Claude Code's folder, written an hour ago. */
function transcript(id: string, cwd: string): string {
  const dir = join(box.claudeDir, 'projects', encodeCwd(cwd));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  writeFileSync(
    path,
    `${JSON.stringify({ type: 'user', cwd, sessionId: id, timestamp: '2026-01-10T10:00:00Z', message: { role: 'user', content: 'Fix the footer' } })}\n`,
  );
  const then = new Date(Date.now() - HOUR);
  utimesSync(path, then, then);
  return path;
}

/** A board session that has ended (the live mirror finds it nowhere) and, by default, archived. */
function endedSession(id: string, { archived = true, cwd = join(box.work, 'shop') } = {}) {
  store.ensureSession(db, id, { cwd, name: `Session ${id}` });
  syncLive(db);
  if (archived) archive(db, [id], 'owner');
  return { id, cwd };
}

const rowsOf = (key: string, ids: readonly string[]): number => {
  const [table, column] = key.split('.');
  return (
    db.sqlite
      .query(
        `SELECT count(*) AS n FROM ${table} WHERE ${column} IN (${ids.map(() => '?').join(', ')})`,
      )
      .get(...ids) as { n: number }
  ).n;
};

/** Rows holding each id, per column: what must not change for a refused one. */
const footprint = (ids: readonly string[]) =>
  Object.fromEntries(sessionColumns().map((key) => [key, rowsOf(key, ids)]));

const usageTotals = () => ({
  history: db.sqlite.query('SELECT sum(input) AS i, sum(output) AS o FROM usage_history').get(),
  daily: db.sqlite.query('SELECT sum(input) AS i, sum(output) AS o FROM usage_daily').get(),
});

// ------------------------------------------------------------------ the columns

describe('every column that holds a session’s id', () => {
  test('is named, with what removal does to it, and nothing named is gone from the schema', () => {
    const columns = sessionColumns();
    expect(columns.filter((key) => !(key in SESSION_COLUMNS))).toEqual([]);
    expect(Object.keys(SESSION_COLUMNS).filter((key) => !columns.includes(key))).toEqual([]);
  });
});

// ------------------------------------------------------------------ one session, all of it

describe('removing a session for good', () => {
  const sid = 'a1b2c3d4-0000-4000-8000-000000000001';
  const running = 'a1b2c3d4-0000-4000-8000-000000000002';
  const notArchived = 'a1b2c3d4-0000-4000-8000-000000000003';
  const unknown = 'a1b2c3d4-0000-4000-8000-00000000dead';
  const planted = new Map<string, number>();
  let hosted = '';
  let path = '';
  let before: Record<string, Record<string, number>> = {};
  let usage: ReturnType<typeof usageTotals>;
  let answer: SessionRemovalResponse;

  test('fixture: a session with a row in every table keyed by it, its files, and others', async () => {
    const { cwd } = endedSession(sid, { archived: false });
    path = transcript(sid, cwd);
    hosted = createHosted(db, { cwd, claudeSessionId: sid, state: 'exited', origin: 'new' }).id;
    archive(db, [sid], 'owner');
    // Through the real functions: a page item with its file, a record.
    const src = join(box.root, 'notes.txt');
    writeFileSync(src, 'what the session published\n');
    const item = await store.addItem(db, sid, { kind: 'file', title: 'Notes', src });
    const record = createRecord(db, sid, { kind: 'question', text: 'Which footer?' }, 'agent');
    if (!record) throw new Error('no record');
    writeState(sid, 'seen', '1');
    for (const dir of [
      join(box.data, 'attachments', hosted),
      join(box.data, 'terminals', 'screens'),
    ]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(join(box.data, 'attachments', hosted, 'shot.png'), 'png');
    writeFileSync(join(box.data, 'terminals', 'screens', `${hosted}.screen`), 'screen');
    // Outside Vitrine's data folder, under the same name: never touched.
    mkdirSync(join(box.work, sid), { recursive: true });
    writeFileSync(join(box.work, sid, 'keep.txt'), 'mine\n');

    // A row in every other table keyed by it, each column holding its id.
    db.sqlite.exec('PRAGMA foreign_keys = OFF');
    const tables = new Map<string, Record<string, SQLQueryBindings>>();
    for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
      const [table = '', column = ''] = key.split('.');
      if (rule.how === 'other' || table === 'hosted_sessions') continue;
      const values = tables.get(table) ?? {};
      values[column] = /hosted_id$/.test(column) ? hosted : sid;
      tables.set(table, values);
    }
    tables.set('usage_history', { ...tables.get('usage_history'), input: 1234, output: 56 });
    for (const [table, values] of tables) planted.set(table, plant(table, values));
    plant('usage_daily', { day: '2026-01-10', model: 'fx-model', input: 1234, output: 56 });
    planted.set(
      'work_record_evidence:own',
      plant('work_record_evidence', { record_id: record.id, item_id: item }),
    );
    planted.set('question_waits:own', plant('question_waits', { record_id: record.id }));
    const wake = plant('schedules', { kind: 'wake', session_id: sid, target_kind: 'hosted' });
    const wakeId = (
      db.sqlite.query('SELECT id FROM schedules WHERE rowid = ?').get(wake) as { id: string }
    ).id;
    planted.set('schedules:wake', wake);
    planted.set('schedule_runs:wake', plant('schedule_runs', { schedule_id: wakeId }));
    db.sqlite.exec('PRAGMA foreign_keys = ON');

    // The others: one still running, one not archived; each with something of its own.
    endedSession(running);
    endedSession(notArchived, { archived: false });
    // Running again, as the live mirror would say (after the last sync of this fixture).
    db.sqlite.exec(`UPDATE sessions SET status = 'busy' WHERE id = '${running}'`);
    for (const other of [running, notArchived]) {
      await store.addItem(db, other, { kind: 'note', title: 'Kept', body: 'stays' });
      createRecord(db, other, { kind: 'question', text: 'Still open?' }, 'agent');
    }
    before = { [running]: footprint([running]), [notArchived]: footprint([notArchived]) };
    usage = usageTotals();
    expect(existsSync(join(box.data, 'files', sid))).toBe(true);
  });

  test('the preview says what would go and changes nothing; the removal does that', () => {
    const preview = previewRemoval(db, [sid, running, notArchived, unknown]);
    expect(preview.sessions).toEqual([sid]);
    expect(preview.hosted).toEqual([hosted]);
    expect(preview.refused.map((r) => [r.id, r.reason])).toEqual([
      [running, 'running'],
      [notArchived, 'not-archived'],
      [unknown, 'unknown'],
    ]);
    expect(preview.files).toBeGreaterThanOrEqual(4);
    expect(preview.bytes).toBeGreaterThan(0);
    expect(preview.rows.sessions).toBe(1);
    expect(store.getSession(db, sid)).not.toBeNull();
    answer = removeSessions(db, [sid, running, notArchived, unknown]);
    expect(answer).toEqual({ ...preview, removed: true });
  });

  test('every table that held a row keyed by it holds none; what stays has lost its link', () => {
    for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
      if (rule.how === 'delete' || rule.how === 'unlink') {
        expect([key, rowsOf(key, [sid, hosted])]).toEqual([key, 0]);
      }
    }
    const goes = new Set(
      Object.entries(SESSION_COLUMNS)
        .filter(([, r]) => r.how === 'delete')
        .map(([key]) => key.split('.')[0]),
    );
    for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
      const [table = '', column = ''] = key.split('.');
      const rowid = planted.get(table);
      if (rowid === undefined) continue;
      const row = db.sqlite
        .query(`SELECT ${column} AS v FROM ${table} WHERE rowid = ?`)
        .get(rowid) as {
        v: unknown;
      } | null;
      if (goes.has(table)) expect([key, row]).toEqual([key, null]);
      else if (rule.how === 'unlink') expect([key, row ? row.v : 'gone']).toEqual([key, null]);
      else if (rule.how === 'keep')
        expect([key, row?.v]).toEqual([key, /hosted_id$/.test(column) ? hosted : sid]);
    }
    for (const id of [
      'schedules:wake',
      'schedule_runs:wake',
      'work_record_evidence:own',
      'question_waits:own',
    ]) {
      const [table = ''] = id.split(':');
      expect(
        db.sqlite.query(`SELECT 1 FROM ${table} WHERE rowid = ?`).get(planted.get(id) ?? 0),
      ).toBeNull();
    }
    for (const table of ['sessions', 'hosted_sessions']) {
      const n = db.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
      expect([table, n.n]).toEqual([table, table === 'sessions' ? 2 : 0]);
    }
    expect(
      db.sqlite
        .query(
          "SELECT count(*) AS n FROM objects WHERE key LIKE 'a1b2c3d4-0000-4000-8000-000000000001/%'",
        )
        .get(),
    ).toEqual({ n: 0 });
  });

  test('the refused ones keep everything; usage totals are what they were', () => {
    expect(footprint([running])).toEqual(before[running] ?? {});
    expect(footprint([notArchived])).toEqual(before[notArchived] ?? {});
    expect(usageTotals()).toEqual(usage);
  });

  test('its files in the data folder go; Claude Code’s transcript and a folder elsewhere stay', () => {
    expect(existsSync(join(box.data, 'files', sid))).toBe(false);
    expect(existsSync(join(box.data, 'hooks', sid))).toBe(false);
    expect(existsSync(join(box.data, 'attachments', hosted))).toBe(false);
    expect(existsSync(join(box.data, 'terminals', 'screens', `${hosted}.screen`))).toBe(false);
    expect(existsSync(path)).toBe(true);
    expect(existsSync(join(box.work, sid, 'keep.txt'))).toBe(true);
  });

  test('sync, the history import and the backfill do not bring it back', () => {
    expect(sessionRemovedAt(db, sid)).not.toBeNull();
    syncLive(db);
    importHistory(db, { days: 3650 });
    backfillWork(db);
    expect(store.getSession(db, sid)).toBeNull();
    expect(rowsOf('transcripts.session_id', [sid])).toBe(0);
  });

  test('resumed from Claude Code (its transcript written again), it comes back, read anew', () => {
    appendFileSync(
      path,
      `${JSON.stringify({ type: 'user', cwd: join(box.work, 'shop'), sessionId: sid, message: { role: 'user', content: 'Again' } })}\n`,
    );
    const later = new Date(Date.now() + 60_000);
    utimesSync(path, later, later);
    importHistory(db, { days: 3650 });
    expect(store.getSession(db, sid)).not.toBeNull();
    expect(sessionRemovedAt(db, sid)).toBeNull();
    // Its kept usage history went: reading the transcript again adds it anew.
    expect(rowsOf('usage_history.session_id', [sid])).toBe(0);
  });
});

// ------------------------------------------------------------------ work items

describe('work items', () => {
  const url = (key: string) => `https://example.atlassian.net/browse/${key}`;
  const item = (key: string) => {
    const address = parseWorkItemUrl(url(key));
    if (!address) throw new Error(`no address for ${key}`);
    return upsertWorkItem(db, address);
  };
  const byKey = (key: string) =>
    db.sqlite.query('SELECT id FROM work_items WHERE key = ?').get(key) as { id: string } | null;

  test('one made from a mention only goes with its last session; one seen at its source, with a pull request or another session stays', () => {
    const a = endedSession('b1b2c3d4-0000-4000-8000-00000000000a').id;
    const b = endedSession('b1b2c3d4-0000-4000-8000-00000000000b', { archived: false }).id;
    const placeholder = item('PRJ-101');
    const seen = item('PRJ-102');
    const pulled = item('PRJ-103');
    const shared = item('PRJ-104');
    for (const w of [placeholder, seen, pulled, shared])
      linkSessionWorkItem(db, a, w.id, 'transcript');
    linkSessionWorkItem(db, b, shared.id, 'transcript');
    db.sqlite.query('UPDATE work_items SET fetched_at = 1 WHERE id = ?').run(seen.id);
    const pull = parsePullRequestUrl('https://github.com/example/shop/pull/7');
    if (!pull) throw new Error('no pull request');
    linkWorkItemPullRequest(db, pulled.id, upsertPullRequest(db, pull).id, 'title');

    const done = removeSessions(db, [a]);
    expect(done.workItems).toBe(1);
    expect(byKey('PRJ-101')).toBeNull();
    for (const key of ['PRJ-102', 'PRJ-103', 'PRJ-104']) expect(byKey(key)).not.toBeNull();
    // Gone with no record: a mention may make it again.
    expect(workItemRemoved(db, placeholder.ref)).toBe(false);
  });

  test('removed by hand: its links go, the session stays; a mention does not bring it back', () => {
    const c = endedSession('c1b2c3d4-0000-4000-8000-00000000000c', { archived: false }).id;
    const w = item('PRJ-201');
    linkSessionWorkItem(db, c, w.id, 'transcript');
    const removed = removeWorkItem(db, w.id);
    expect(removed).toMatchObject({ id: w.id, key: 'PRJ-201', sessions: 1, pullRequests: 0 });
    expect(byKey('PRJ-201')).toBeNull();
    expect(store.getSession(db, c)).not.toBeNull();
    expect(workItemRemoved(db, w.ref)).toBe(true);
    linkRefs(db, c, [
      { kind: 'link', value: url('PRJ-201'), label: null, created: false },
      { kind: 'ticket', value: 'PRJ-201', label: null, created: false },
    ]);
    expect(byKey('PRJ-201')).toBeNull();
    expect(removeWorkItem(db, 'no-such-item')).toBeNull();
  });

  test('picked again on purpose, it comes back: the New session ticket, a ticket set on a session', () => {
    newSessionPrompt(db, { typed: 'Fix it', resume: null, ticket: 'PRJ-201' });
    expect(workItemRemoved(db, 'PRJ-201')).toBe(false);
    const d = endedSession('d1b2c3d4-0000-4000-8000-00000000000d', { archived: false }).id;
    const again = item('PRJ-202');
    removeWorkItem(db, again.id);
    expect(workItemRemoved(db, again.ref)).toBe(true);
    store.setSession(db, d, { ticket: 'PRJ-202' });
    expect(workItemRemoved(db, again.ref)).toBe(false);
    const back = byKey('PRJ-202');
    expect(back).not.toBeNull();
    expect(
      db.sqlite
        .query('SELECT main FROM session_work_items WHERE session_id = ? AND work_item_id = ?')
        .get(d, back?.id ?? ''),
    ).toEqual({ main: 1 });
  });
});

// ------------------------------------------------------------------ routes

describe('the routes', () => {
  const app = new Hono();
  lifecycleRoutes(
    app,
    db,
    { socket: join(box.root, 'no-daemon.sock') },
    (req) => req.json() as Promise<Record<string, unknown>>,
    (sessions) => sessions,
    () => {},
  );
  const post = async (path: string, body: unknown) =>
    app.request(`/api/hosted-sessions/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  test('the preview equals the removal; a bad body is refused', async () => {
    const e = endedSession('e1b2c3d4-0000-4000-8000-00000000000e').id;
    const f = endedSession('f1b2c3d4-0000-4000-8000-00000000000f').id;
    const g = endedSession('a0b2c3d4-0000-4000-8000-000000000010', { archived: false }).id;
    const preview = (await (
      await post('remove-preview', { ids: [e, f, g] })
    ).json()) as SessionRemovalResponse;
    expect(preview.removed).toBe(false);
    expect(preview.sessions.sort()).toEqual([e, f].sort());
    expect(preview.refused).toEqual([{ id: g, reason: 'not-archived', title: `Session ${g}` }]);
    const res = await post('remove', { ids: [e, f, g] });
    expect(res.status).toBe(200);
    expect((await res.json()) as SessionRemovalResponse).toEqual({ ...preview, removed: true });
    expect(store.getSession(db, e)).toBeNull();
    expect(store.getSession(db, g)).not.toBeNull();
    expect((await post('remove', { ids: 'all' })).status).toBe(400);
    expect((await post('remove-preview', { ids: Array(501).fill(e) })).status).toBe(400);
  });

  test('Mac-only: a paired device is refused the preview, the removal and a work item’s removal', () => {
    // routeAnswer takes a route as registered; macOnlyRoute a request's path, as the gate does.
    for (const [method, route, path] of [
      ['POST', '/api/hosted-sessions/remove-preview', '/api/hosted-sessions/remove-preview'],
      ['POST', '/api/hosted-sessions/remove', '/api/hosted-sessions/remove'],
      ['DELETE', '/api/work-items/:id', '/api/work-items/0190a0b0-0000-7000-8000-000000000001'],
    ] as const) {
      expect([method, route, routeAnswer(method, route)]).toEqual([method, route, 'mac-only']);
      expect([method, path, macOnlyRoute(method, path)]).toEqual([method, path, true]);
    }
    // Reading a work item stays a device's.
    expect(routeAnswer('GET', '/api/work-items/:id')).toBe('device');
    expect(macOnlyRoute('GET', '/api/work-items/0190a0b0-0000-7000-8000-000000000001')).toBe(false);
  });
});
