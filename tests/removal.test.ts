// Removing for good (src/core/removal.ts, src/core/removed.ts; the routes in
// src/server/lifecycle.ts): every column that holds a session's id is named; what goes, what stays
// and what loses its link only; the refused ones keep everything; usage totals do not change, and
// no answer of the Usage page's routes does (per project and ticket too, after a sync, a backfill
// and a day's rollup), while the kept rows show the session nowhere else; a session that comes
// back counts its usage once; a rewound session takes the conversation before with it, and its
// branches stay;
// Vitrine's own files go and nothing outside its data folder; sync, the history import and the
// backfill do not bring a removed session back, and a transcript written again does; placeholder
// work items go with their last session; a removed work item stays gone on a mention and comes
// back on an explicit pick; the preview equals the removal; the routes are Mac-only.

import type { SQLQueryBindings } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { Hono } from 'hono';
import { dayOf } from '../src/core/calendar.ts';
import { dayView } from '../src/core/days.ts';
import { open } from '../src/core/db.ts';
import { parsePullRequestUrl, parseWorkItemUrl } from '../src/core/forge.ts';
import { rollupDays } from '../src/core/history.ts';
import { createHosted } from '../src/core/hosted.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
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
import { searchEngine } from '../src/core/search.ts';
import { parentOf, recordLink } from '../src/core/session-links.ts';
import { importHistory, syncLive } from '../src/core/sessions.ts';
import { readSessionSpend } from '../src/core/spend.ts';
import { storageReport } from '../src/core/storage.ts';
import * as store from '../src/core/store.ts';
import { newSessionPrompt } from '../src/core/ticket-start.ts';
import { sessionUsage, usageRollup } from '../src/core/usage.ts';
import {
  backfillWork,
  linkRefs,
  linkSessionWorkItem,
  linkUrl,
  linkWorkItemPullRequest,
  syncSession,
  upsertPullRequest,
  upsertWorkItem,
} from '../src/core/work.ts';
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import { writeState } from '../src/hooks/state.ts';
import { lifecycleRoutes, removeForGood } from '../src/server/lifecycle.ts';
import { macOnlyRoute, routeAnswer } from '../src/server/mac-only.ts';
import { usageRoutes } from '../src/server/usage-routes.ts';
import type {
  SessionRemovalResponse,
  SessionSpendResponse,
  UsageHistoryResponse,
} from '../src/shared/types.ts';
import { sandbox } from './sessions-env.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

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

/** Every table's row count: what a preview, or a removal that failed, must leave as it was. */
const tableCounts = () =>
  Object.fromEntries(
    (
      db.sqlite.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string;
      }[]
    ).map(({ name }) => [
      name,
      (db.sqlite.query(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n,
    ]),
  );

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
  const alive = 'a1b2c3d4-0000-4000-8000-000000000004';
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
    tables.set('usage_history', {
      ...tables.get('usage_history'),
      day: '2026-01-10',
      model: 'fx-model',
      input: 1234,
      output: 56,
    });
    for (const [table, values] of tables) planted.set(table, plant(table, values));
    plant('usage_daily', { day: '2026-01-10', model: 'fx-model', input: 1234, output: 56 });
    planted.set(
      'work_record_evidence:own',
      plant('work_record_evidence', { record_id: record.id, item_id: item }),
    );
    planted.set('question_waits:own', plant('question_waits', { record_id: record.id }));
    // What hangs on its long-living memory, and another session's, which stays.
    const memory = (
      db.sqlite.query('SELECT id FROM long_memories WHERE session_id = ?').get(sid) as {
        id: string;
      }
    ).id;
    planted.set('long_texts:own', plant('long_texts', { memory_id: memory }));
    planted.set('long_lessons:own', plant('long_lessons', { id: 'l-own', memory_id: memory }));
    planted.set(
      'long_lesson_versions:own',
      plant('long_lesson_versions', { lesson_id: 'l-own' }),
    );
    plant('long_lessons', { id: 'l-other', memory_id: 'another' });
    const wake = plant('schedules', { kind: 'wake', session_id: sid, target_kind: 'hosted' });
    const wakeId = (
      db.sqlite.query('SELECT id FROM schedules WHERE rowid = ?').get(wake) as { id: string }
    ).id;
    planted.set('schedules:wake', wake);
    planted.set('schedule_runs:wake', plant('schedule_runs', { schedule_id: wakeId }));
    db.sqlite.exec('PRAGMA foreign_keys = ON');

    // The others: one still running, one not archived, one whose terminal still runs; each with
    // something of its own.
    endedSession(running);
    endedSession(notArchived, { archived: false });
    endedSession(alive);
    createHosted(db, { cwd, claudeSessionId: alive, state: 'running', origin: 'new' });
    // Running again, as the live mirror would say (after the last sync of this fixture).
    db.sqlite.exec(`UPDATE sessions SET status = 'busy' WHERE id = '${running}'`);
    for (const other of [running, notArchived, alive]) {
      await store.addItem(db, other, { kind: 'note', title: 'Kept', body: 'stays' });
      createRecord(db, other, { kind: 'question', text: 'Still open?' }, 'agent');
    }
    before = Object.fromEntries([running, notArchived, alive].map((id) => [id, footprint([id])]));
    usage = usageTotals();
    expect(existsSync(join(box.data, 'files', sid))).toBe(true);
  });

  test('the preview says what would go and changes nothing; the removal does that', () => {
    const counts = tableCounts();
    const preview = previewRemoval(db, [sid, running, notArchived, alive, unknown]);
    expect(tableCounts()).toEqual(counts);
    expect(preview.sessions).toEqual([sid]);
    expect(preview.hosted).toEqual([hosted]);
    expect(preview.refused.map((r) => [r.id, r.reason])).toEqual([
      [running, 'running'],
      [notArchived, 'not-archived'],
      [alive, 'hosted-alive'],
      [unknown, 'unknown'],
    ]);
    expect(preview.files).toBeGreaterThanOrEqual(4);
    expect(preview.bytes).toBeGreaterThan(0);
    expect(preview.rows.sessions).toBe(1);
    expect(store.getSession(db, sid)).not.toBeNull();
    answer = removeSessions(db, [sid, running, notArchived, alive, unknown]);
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
      'long_texts:own',
      'long_lessons:own',
      'long_lesson_versions:own',
    ]) {
      const [table = ''] = id.split(':');
      expect(
        db.sqlite.query(`SELECT 1 FROM ${table} WHERE rowid = ?`).get(planted.get(id) ?? 0),
      ).toBeNull();
    }
    expect(db.sqlite.query('SELECT id FROM long_lessons').all()).toEqual([{ id: 'l-other' }]);
    for (const table of ['sessions', 'hosted_sessions']) {
      const n = db.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
      expect([table, n.n]).toEqual([table, table === 'sessions' ? 3 : 1]);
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
    expect(footprint([alive])).toEqual(before[alive] ?? {});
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

  test('the Usage routes answer for its id: the day it spent on reads; its spend says removed', async () => {
    const app = new Hono();
    usageRoutes(app, db, {
      indexer: { request: () => ({ state: 'ready', bytesRead: 0, bytesTotal: 0 }) },
    });
    expect((await app.request('/api/usage/history?from=2026-01-10&to=2026-01-10')).status).toBe(
      200,
    );
    const spend = await app.request(`/api/sessions/${sid}/spend`);
    expect(spend.status).toBe(200);
    const body = (await spend.json()) as SessionSpendResponse;
    expect(body.removed).toBe(true);
    expect(body.session.name).toBeNull();
    expect(body.total.output).toBe(56);
    // An id never known is still not found.
    expect(
      (await app.request('/api/sessions/a1b2c3d4-0000-4000-8000-00000000beef/spend')).status,
    ).toBe(404);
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
    // Its kept usage went: reading the transcript again adds it anew.
    expect(rowsOf('usage_history.session_id', [sid])).toBe(0);
    expect(rowsOf('activity_usage.session_id', [sid])).toBe(0);
    expect(rowsOf('activity_days.session_id', [sid])).toBe(0);
  });
});

// ------------------------------------------------------------------ the Usage page

describe('the Usage page after a removal', () => {
  // Two projects, two models, four days up to today (the range the page opens on ends today);
  // `gone` is removed, `mate` shares its project.
  const gone = 'c0ffee00-0000-4000-8000-000000000001';
  const mate = 'c0ffee00-0000-4000-8000-000000000002';
  const other = 'c0ffee00-0000-4000-8000-000000000003';
  const NOW = Date.now();
  const days = [3, 2, 1, 0].map((n) => dayOf(NOW - n * 86_400_000));
  const from = days[0] ?? '';
  const to = days[3] ?? '';
  // A new app per read: the routes keep what is usual for a while, which would hide a change.
  const routes = () => {
    const app = new Hono();
    usageRoutes(app, db, {
      indexer: { request: () => ({ state: 'ready', bytesRead: 0, bytesTotal: 0 }) },
    });
    return app;
  };
  const app = routes();
  let before: Awaited<ReturnType<typeof answers>>;
  let goneSpend: SessionSpendResponse;
  let project = '';
  let startedAt: number | null = null;

  /** The removed session's naming fields, which go with it: everything else must not change. */
  const unnamed = ({ now: _, ...h }: UsageHistoryResponse) => ({
    ...h,
    topSessions: h.topSessions.map((s) =>
      s.id === gone
        ? {
            ...s,
            name: null,
            givenTitle: null,
            cwd: null,
            ticket: null,
            startedAt: null,
            removed: undefined,
          }
        : s,
    ),
    topAgents: h.topAgents.map((a) =>
      a.sessionId === gone
        ? {
            ...a,
            session: { name: null, givenTitle: null, cwd: null, ticket: null, removed: undefined },
          }
        : a,
    ),
  });

  /** What every route the Usage page reads answers for the range, and the stored day totals. */
  async function answers() {
    const fresh = routes();
    const response = await fresh.request(`/api/usage/history?from=${from}&to=${to}`);
    const history = (await response.json()) as UsageHistoryResponse;
    // The sessions that stay: their own part of the page, with what is usual for them.
    const spendOf = async (id: string) => {
      const { now: _, ...rest } = (await (
        await fresh.request(`/api/sessions/${id}/spend`)
      ).json()) as SessionSpendResponse;
      return rest;
    };
    const rollup = (by: 'day' | 'project' | 'workItem') => {
      const { now: _, ...rest } = usageRollup(db, from, to, by);
      return rest;
    };
    return {
      history: unnamed(history),
      byDay: rollup('day'),
      byProject: rollup('project'),
      byWorkItem: rollup('workItem'),
      mate: await spendOf(mate),
      other: await spendOf(other),
      paged: (({ now: _, ...rest }) => rest)(
        usageRollup(db, from, to, 'project', { limit: 1, offset: 0 }),
      ),
      daily: db.sqlite
        .query('SELECT * FROM usage_daily WHERE day >= ? ORDER BY day, project_id, kind, model')
        .all(from),
    };
  }

  const settle = () => {
    syncLive(db);
    importHistory(db, { days: 3650 });
    backfillWork(db);
  };

  test('fixture: three sessions with usage, time and history in two projects, one with a ticket', async () => {
    for (const [id, name, ticket] of [
      [gone, 'Fixture Shop', 'https://example.atlassian.net/browse/FX-12'],
      [mate, 'Fixture Shop', null],
      [other, 'Fixture Garden', 'https://example.atlassian.net/browse/FX-34'],
    ] as const) {
      endedSession(id, { cwd: join(box.work, `fx-${id.slice(-1)}`) });
      db.sqlite.query('UPDATE sessions SET ticket = ? WHERE id = ?').run(ticket, id);
      syncSession(db, id, { projectName: name });
    }
    for (const [i, day] of days.entries()) {
      for (const [n, id] of [gone, mate, other].entries()) {
        const k = (i + 1) * (n + 2);
        const model = n === 2 ? 'fx-model-b' : 'fx-model-a';
        db.insert(schema.activityUsage)
          .values({
            sessionId: id,
            day,
            model,
            replies: k,
            input: 100 * k,
            output: 10 * k,
            cacheRead: 3 * k,
            cacheWrite: k,
          })
          .run();
        db.insert(schema.activityDays)
          .values({
            sessionId: id,
            day,
            activeMs: 60_000 * k,
            workMs: 30_000 * k,
            agentMs: 40_000 * k,
            turns: k,
            prompts: k + 1,
            firstAt: NOW - (4 - i) * 86_400_000,
            lastAt: NOW - (4 - i) * 86_400_000 + 600_000,
          })
          .run();
        db.insert(schema.usageHistory)
          .values({ sessionId: id, day, model, replies: k, input: 100 * k, output: 10 * k })
          .run();
      }
      // Its subagent, on the other model.
      db.insert(schema.activityUsage)
        .values({ sessionId: gone, day, model: 'fx-model-b', subagent: 1, replies: 1, output: 7 })
        .run();
      db.insert(schema.usageHistory)
        .values({ sessionId: gone, agentId: 'fx-agent', day, model: 'fx-model-b', output: 7 })
        .run();
    }
    db.insert(schema.usageAgents)
      .values({ sessionId: gone, agentId: 'fx-agent', kind: 'Explore', label: 'Look around' })
      .run();
    rollupDays(db, days);
    settle();
    project = store.getSession(db, gone)?.projectId ?? '';
    startedAt = store.getSession(db, gone)?.startedAt ?? null;
    expect(project).not.toBe('');
    before = await answers();
    // Not vacuous: it counts under its project and its ticket, and among the top sessions.
    expect(before.byProject.rows.find((r) => r.key === project)?.sessions).toBe(2);
    expect(before.byWorkItem.rows.some((r) => r.label === 'FX-12')).toBe(true);
    expect(before.history.topSessions.find((s) => s.id === gone)?.projectId).toBe(project);
    goneSpend = (await (
      await app.request(`/api/sessions/${gone}/spend`)
    ).json()) as SessionSpendResponse;
  });

  test('every answer is the same after the removal, after a sync and a backfill, and after a rollup', async () => {
    expect(removeSessions(db, [gone]).sessions).toEqual([gone]);
    expect(store.getSession(db, gone)).toBeNull();
    expect(await answers()).toEqual(before);
    settle();
    // Its kept rows do not make it again.
    expect(store.getSession(db, gone)).toBeNull();
    expect(await answers()).toEqual(before);
    rollupDays(db, days);
    expect(await answers()).toEqual(before);
    // The ticket was made from a mention only: it went with it, and its row keeps its key.
    expect(db.sqlite.query("SELECT 1 FROM work_items WHERE key = 'FX-12'").get()).toBeNull();
  });

  test('the history names it as removed, under its own project; its spend says removed', async () => {
    const history = (await (
      await app.request(`/api/usage/history?from=${from}&to=${to}`)
    ).json()) as UsageHistoryResponse;
    const top = history.topSessions.find((s) => s.id === gone);
    expect(top).toMatchObject({ removed: true, projectId: project, name: null });
    // Its record keeps where it counts: its project, its ticket and its start.
    expect(
      db.sqlite
        .query(
          'SELECT project_id AS p, work_item_key AS k, started_at AS s FROM removed_sessions WHERE id = ?',
        )
        .get(gone),
    ).toEqual({ p: project, k: 'FX-12', s: startedAt });
    expect(history.topSessions.filter((s) => s.removed).map((s) => s.id)).toEqual([gone]);
    expect(history.topAgents.find((a) => a.sessionId === gone)?.session.removed).toBe(true);
    const spend = (await (
      await app.request(`/api/sessions/${gone}/spend`)
    ).json()) as SessionSpendResponse;
    expect(spend.removed).toBe(true);
    expect(spend.total).toEqual(goneSpend.total);
    expect(goneSpend.removed).toBeUndefined();
  });

  test('its kept rows show it nowhere else', () => {
    // The day view and its calendar.
    const view = dayView(db, from, to);
    expect(view.days.flatMap((d) => d.sessions.map((s) => s.sessionId))).not.toContain(gone);
    expect(view.days.flatMap((d) => d.milestones.map((m) => m.sessionId))).not.toContain(gone);
    // The session lists and the board.
    expect(store.listSessions(db).map((s) => s.id)).not.toContain(gone);
    // Search.
    const hits = searchEngine(db).search(`Session ${gone}`, { limit: 50 });
    expect(hits.map((h) => h.sessionId)).not.toContain(gone);
    // The storage counts.
    expect(JSON.stringify(storageReport(db))).not.toContain(gone);
    // The indexer's backlog and the importers: no session, no cursor, nothing read again.
    expect(rowsOf('transcripts.session_id', [gone])).toBe(0);
    expect(rowsOf('activity.session_id', [gone])).toBe(0);
    // What it kept is still there, under its id only.
    expect(rowsOf('activity_usage.session_id', [gone])).toBeGreaterThan(0);
    expect(rowsOf('activity_days.session_id', [gone])).toBe(days.length);
  });

  test('a record from before step 47 (an id and a time only): its usage counts under no project', async () => {
    const bare = 'c0ffee00-0000-4000-8000-000000000004';
    const day = days[1] ?? '';
    db.insert(schema.activityUsage)
      .values({ sessionId: bare, day, model: 'fx-model-a', replies: 2, input: 200, output: 20 })
      .run();
    db.insert(schema.activityDays)
      .values({ sessionId: bare, day, activeMs: 60_000, workMs: 30_000, turns: 2, prompts: 2 })
      .run();
    db.insert(schema.usageHistory)
      .values({ sessionId: bare, day, model: 'fx-model-a', replies: 2, input: 200, output: 20 })
      .run();
    db.sqlite.query('INSERT INTO removed_sessions (id, removed_at) VALUES (?, ?)').run(bare, NOW);
    rollupDays(db, [day]);
    const after = await answers();
    const sessionsOf = (rows: { key: string; sessions: number }[], key: string) =>
      rows.find((r) => r.key === key)?.sessions ?? 0;
    expect(sessionsOf(after.byDay.rows, day)).toBe(sessionsOf(before.byDay.rows, day) + 1);
    expect(sessionsOf(after.byProject.rows, 'none')).toBe(1);
    expect(sessionsOf(after.byWorkItem.rows, 'none')).toBe(
      sessionsOf(before.byWorkItem.rows, 'none') + 1,
    );
    expect(after.history.topSessions.find((s) => s.id === bare)).toMatchObject({
      projectId: null,
      project: null,
      removed: true,
    });
    expect(after.history.byProject.some((g) => g.key === '')).toBe(true);
    // The sessions that stay: what is usual for them is read as before.
    expect(after.mate).toEqual(before.mate);
    const spend = (await (
      await app.request(`/api/sessions/${bare}/spend`)
    ).json()) as SessionSpendResponse;
    expect(spend).toMatchObject({ removed: true, usual: null });
    expect(spend.total.output).toBe(20);
  });
});

describe('a removed session that comes back', () => {
  const back = 'c0ffee00-0000-4000-8000-0000000000b1';
  const cwd = join(box.work, 'orchard');
  const L = lines({ sessionId: back, cwd });
  const reply = (minute: number, id: string, output: number) =>
    L.said(minute, id, 'Done.', {
      usage: { input_tokens: 5, output_tokens: output, cache_read_input_tokens: 0 },
    });
  const path = join(box.claudeDir, 'projects', encodeCwd(cwd), `${back}.jsonl`);
  const counted = () => ({
    output: sessionUsage(db, back, 'ready').total.output,
    replies: sessionUsage(db, back, 'ready').total.replies,
    history: readSessionSpend(db, back).total.output,
  });
  const goAgain = () => {
    syncLive(db);
    archive(db, [back], 'owner');
    expect(removeSessions(db, [back]).sessions).toEqual([back]);
  };
  const write = (more: unknown[]) => {
    appendFileSync(path, jsonl(more));
    const later = new Date(Date.now() + 60_000);
    utimesSync(path, later, later);
  };

  test('fixture: read once, then removed with its usage kept', () => {
    mkdirSync(join(box.claudeDir, 'projects', encodeCwd(cwd)), { recursive: true });
    writeFileSync(path, jsonl([L.typed(0, 'Plant the trees'), reply(1, 'm1', 40)]));
    const then = new Date(Date.now() - HOUR);
    utimesSync(path, then, then);
    endedSession(back, { cwd });
    indexSession(db, back, cwd);
    expect(counted()).toEqual({ output: 40, replies: 1, history: 40 });
    goAgain();
    expect(counted()).toEqual({ output: 40, replies: 1, history: 40 });
    expect(sessionUsage(db, back, 'ready').days.map((d) => d.day)).toEqual([dayOf(T0)]);
  });

  test('resumed (its transcript written again): read anew, its usage counted once', () => {
    write([L.typed(5, 'Water them'), reply(6, 'm2', 2)]);
    importHistory(db, { days: 3650 });
    expect(store.getSession(db, back)).not.toBeNull();
    indexSession(db, back, cwd);
    expect(counted()).toEqual({ output: 42, replies: 2, history: 42 });
  });

  test('back without its record lifted first (a hook, no transcript found then): still once', () => {
    goAgain();
    expect(counted()).toEqual({ output: 42, replies: 2, history: 42 });
    // As if it came back where its transcript could not be found: the kept rows stayed.
    db.sqlite.query('DELETE FROM removed_sessions WHERE id = ?').run(back);
    store.ensureSession(db, back, { cwd });
    expect(rowsOf('activity_usage.session_id', [back])).toBeGreaterThan(0);
    indexSession(db, back, cwd);
    expect(counted()).toEqual({ output: 42, replies: 2, history: 42 });
  });
});

// ------------------------------------------------------------------ files

describe('its files, only inside their own folders', () => {
  test('a row whose id is `.`, `..` or a hidden name removes no file; the data folder stands', () => {
    const keep = [
      'keep.txt',
      'files/keep.txt',
      'files/.hidden/keep.txt',
      'hooks/keep.txt',
      'attachments/keep.txt',
      'terminals/screens/keep.screen',
    ];
    for (const rel of keep) {
      mkdirSync(dirname(join(box.data, rel)), { recursive: true });
      writeFileSync(join(box.data, rel), 'keep');
    }
    const ids = ['.', '..', '.hidden'];
    ids.forEach((id, n) => {
      const real = `e2b2c3d4-0000-4000-8000-00000000010${n}`;
      const { cwd } = endedSession(real, { archived: false });
      createHosted(db, { cwd, claudeSessionId: real, state: 'exited', origin: 'new' });
      archive(db, [real], 'owner');
      db.sqlite.exec('PRAGMA foreign_keys = OFF');
      db.sqlite.query('UPDATE sessions SET id = ? WHERE id = ?').run(id, real);
      db.sqlite
        .query(
          'UPDATE hosted_sessions SET id = ?, claude_session_id = ? WHERE claude_session_id = ?',
        )
        .run(id, id, real);
      db.sqlite.exec('PRAGMA foreign_keys = ON');
    });
    const preview = previewRemoval(db, ids);
    expect(preview.sessions.sort()).toEqual([...ids].sort());
    expect(preview.files).toBe(0);
    expect(removeSessions(db, ids).sessions.sort()).toEqual([...ids].sort());
    for (const rel of keep) expect([rel, existsSync(join(box.data, rel))]).toEqual([rel, true]);
  });

  test('a link among its files is removed as a link: what it points at stays', () => {
    const id = 'e2b2c3d4-0000-4000-8000-000000000110';
    endedSession(id);
    const outside = join(box.work, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'keep.txt'), 'mine');
    const own = join(box.data, 'files', id);
    mkdirSync(own, { recursive: true });
    symlinkSync(outside, join(own, 'to-folder'));
    symlinkSync(join(outside, 'keep.txt'), join(own, 'to-file'));
    mkdirSync(join(box.data, 'hooks'), { recursive: true });
    symlinkSync(outside, join(box.data, 'hooks', id));
    expect(previewRemoval(db, [id]).files).toBe(3);
    removeSessions(db, [id]);
    expect(existsSync(own)).toBe(false);
    expect(readdirSync(join(box.data, 'hooks')).includes(id)).toBe(false);
    expect(readdirSync(outside)).toEqual(['keep.txt']);
  });
});

describe('a failure halfway', () => {
  test('leaves the store and the files as they were', async () => {
    const id = 'e2b2c3d4-0000-4000-8000-000000000120';
    endedSession(id);
    await store.addItem(db, id, { kind: 'note', title: 'Kept', body: 'stays' });
    createRecord(db, id, { kind: 'question', text: 'Still open?' }, 'agent');
    mkdirSync(join(box.data, 'files', id), { recursive: true });
    writeFileSync(join(box.data, 'files', id, 'keep.txt'), 'keep');
    const counts = tableCounts();
    // The last step fails, after every other step has run.
    db.sqlite.exec(
      "CREATE TEMP TRIGGER fail_removal BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'the disk is full'); END",
    );
    try {
      expect(() => removeSessions(db, [id])).toThrow('the disk is full');
    } finally {
      db.sqlite.exec('DROP TRIGGER fail_removal');
    }
    expect(tableCounts()).toEqual(counts);
    expect(sessionRemovedAt(db, id)).toBeNull();
    expect(existsSync(join(box.data, 'files', id, 'keep.txt'))).toBe(true);
    expect(removeSessions(db, [id]).sessions).toEqual([id]);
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
    const pull = parsePullRequestUrl('https://github.com/example/shop/pull/8');
    if (!pull) throw new Error('no pull request');
    const pullId = upsertPullRequest(db, pull).id;
    linkWorkItemPullRequest(db, w.id, pullId, 'title');
    const removed = removeWorkItem(db, w.id);
    expect(removed).toMatchObject({ id: w.id, key: 'PRJ-201', sessions: 1, pullRequests: 1 });
    expect(byKey('PRJ-201')).toBeNull();
    expect(store.getSession(db, c)).not.toBeNull();
    expect(db.sqlite.query('SELECT 1 AS n FROM pull_requests WHERE id = ?').get(pullId)).toEqual({
      n: 1,
    });
    expect(workItemRemoved(db, w.ref)).toBe(true);
    linkRefs(db, c, [
      { kind: 'link', value: url('PRJ-201'), label: null, created: false },
      { kind: 'ticket', value: 'PRJ-201', label: null, created: false },
    ]);
    expect(byKey('PRJ-201')).toBeNull();
    linkUrl(db, c, url('PRJ-201'), 'item');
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

describe('a rewound session', () => {
  const id = (n: number) => `d0b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const rewind = (parentId: string, sessionId: string, at: number) =>
    recordLink(db, { sessionId, parentId, kind: 'rewind', learned: 'vitrine', createdAt: at });
  const has = (sid: string) => store.getSession(db, sid) !== null;

  test('takes the conversations before its rewinds with it, archived or not; its branches stay', () => {
    // 1 was rewound to 2, and 2 to 3; 4 is a branch of 3, 5 a branch of 1.
    for (const n of [1, 2, 4, 5]) endedSession(id(n), { archived: false });
    endedSession(id(3));
    rewind(id(1), id(2), T0);
    rewind(id(2), id(3), T0 + HOUR);
    recordLink(db, { sessionId: id(4), parentId: id(3), learned: 'vitrine' });
    recordLink(db, { sessionId: id(5), parentId: id(1), learned: 'vitrine' });

    const preview = previewRemoval(db, [id(3)]);
    expect(preview.sessions).toEqual([id(3), id(2), id(1)]);
    expect(preview.before).toEqual([
      { id: id(2), title: `Session ${id(2)}`, at: T0 + HOUR },
      { id: id(1), title: `Session ${id(1)}`, at: T0 },
    ]);
    expect(preview.rows.sessions).toBe(3);
    expect(preview.refused).toEqual([]);
    expect(has(id(1))).toBe(true);

    expect(removeSessions(db, [id(3)])).toEqual({ ...preview, removed: true });
    expect([1, 2, 3, 4, 5].map((n) => has(id(n)))).toEqual([false, false, false, true, true]);
    for (const n of [1, 2, 3]) expect(sessionRemovedAt(db, id(n))).not.toBeNull();
    expect(parentOf(db, id(4))?.parentId).toBe(id(3));
    expect(parentOf(db, id(5))?.parentId).toBe(id(1));
  });

  test('leaves them when asked to, and still names them', () => {
    endedSession(id(11), { archived: false });
    endedSession(id(12));
    rewind(id(11), id(12), T0);
    const preview = previewRemoval(db, [id(12)], { keepBefore: true });
    expect(preview.sessions).toEqual([id(12)]);
    expect(preview.before?.map((s) => s.id)).toEqual([id(11)]);
    expect(preview.rows.sessions).toBe(1);
    removeSessions(db, [id(12)], Date.now(), { keepBefore: true });
    expect([has(id(11)), has(id(12))]).toEqual([true, false]);
  });

  test('leaves one that is a session of its own again', () => {
    const alone = (n: number) => {
      const preview = previewRemoval(db, [id(n)]);
      expect(preview.sessions).toEqual([id(n)]);
      expect(preview.before).toBeUndefined();
    };
    // Vitrine has a record of it.
    const { cwd } = endedSession(id(21), { archived: false });
    endedSession(id(22));
    rewind(id(21), id(22), T0);
    createHosted(db, { cwd, claudeSessionId: id(21), state: 'exited', origin: 'new' });
    alone(22);
    // Another session that stays went on from it too.
    for (const n of [31, 33]) endedSession(id(n), { archived: false });
    endedSession(id(32));
    rewind(id(31), id(32), T0);
    rewind(id(31), id(33), T0 + HOUR);
    alone(32);
    // It was named itself, and refused.
    endedSession(id(41), { archived: false });
    endedSession(id(42));
    rewind(id(41), id(42), T0);
    const both = previewRemoval(db, [id(41), id(42)]);
    expect(both.sessions).toEqual([id(42)]);
    expect(both.refused.map((r) => [r.id, r.reason])).toEqual([[id(41), 'not-archived']]);
    expect(both.before).toBeUndefined();
    // It runs.
    db.sqlite.query("UPDATE sessions SET status = 'idle' WHERE id = ?").run(id(41));
    alone(42);
  });

  test('named itself and archived, it goes as any other, once', () => {
    endedSession(id(51));
    endedSession(id(52));
    rewind(id(51), id(52), T0);
    const preview = previewRemoval(db, [id(52), id(51)]);
    expect(preview.sessions.sort()).toEqual([id(51), id(52)]);
    expect(preview.before).toBeUndefined();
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
    // A rewound session: `keepBefore` leaves the conversation before the rewind.
    const was = endedSession('a0b2c3d4-0000-4000-8000-000000000011', { archived: false }).id;
    const now = endedSession('a0b2c3d4-0000-4000-8000-000000000012').id;
    recordLink(db, { sessionId: now, parentId: was, kind: 'rewind', learned: 'vitrine' });
    const going = async (body: unknown) =>
      ((await (await post('remove-preview', body)).json()) as SessionRemovalResponse).sessions;
    expect(await going({ ids: [now] })).toEqual([now, was]);
    expect(await going({ ids: [now], keepBefore: true })).toEqual([now]);
    const kept = await post('remove', { ids: [now], keepBefore: true });
    expect(((await kept.json()) as SessionRemovalResponse).sessions).toEqual([now]);
    expect(store.getSession(db, was)).not.toBeNull();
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

  test('the session daemon absent, answering an error or not knowing `remove`: the removal answers', async () => {
    const removable = (n: number) => {
      const id = `e3b2c3d4-0000-4000-8000-00000000013${n}`;
      const { cwd } = endedSession(id, { archived: false });
      const hosted = createHosted(db, { cwd, claudeSessionId: id, state: 'exited', origin: 'new' });
      archive(db, [id], 'owner');
      return { id, hosted: hosted.id };
    };
    const socket = join(box.root, 'older.sock');
    const asked: string[] = [];
    let error = '';
    // As a daemon that answers every call with an error.
    const listener = Bun.listen<{ reader: FrameReader }>({
      unix: socket,
      socket: {
        open: (conn) => {
          conn.data = { reader: new FrameReader() };
        },
        data: (conn, chunk) => {
          for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
            const message = parseMessage(frame.payload);
            if (message?.t !== 'call') continue;
            asked.push(String(message.method));
            conn.write(jsonFrame({ t: 'result', id: Number(message.id), ok: false, error }));
          }
        },
      },
    });
    try {
      for (const [n, answer] of ['unknown method remove', 'no such session'].entries()) {
        error = answer;
        const one = removable(n);
        const done = await removeForGood(db, [one.id], { socket });
        expect(done).toMatchObject({ sessions: [one.id], hosted: [one.hosted], removed: true });
        expect(store.getSession(db, one.id)).toBeNull();
      }
      expect(asked).toEqual(['remove', 'remove']);
    } finally {
      listener.stop(true);
    }
    const last = removable(2);
    const done = await removeForGood(db, [last.id], { socket: join(box.root, 'no-daemon.sock') });
    expect(done).toMatchObject({ sessions: [last.id], removed: true });
  });
});
