import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../../src/core/db.ts';
import { sessionDiff } from '../../src/core/diff.ts';
import { sessionPlan } from '../../src/core/plan.ts';
import * as store from '../../src/core/store.ts';
import { ITEM_KINDS, RECORD_KINDS } from '../../src/shared/types.ts';
import {
  ACTIONS,
  BATCH,
  BRANCH,
  CART_SECTIONS,
  CHANGED_FILE,
  SESSIONS,
  SUGGESTIONS,
  TRASHED_ITEM,
} from './fixture.ts';
import { seed } from './seed.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-seed-test-'));
const NOW = Date.UTC(2026, 11, 3, 15, 0);
const first = await seed(join(ROOT, 'a'), { now: NOW, pid: process.pid, ffmpeg: false });
const db = open(join(first.home, 'vitrine.db'));

afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

/** What a seed must reproduce exactly: everything but generated ids and file names. */
function snapshot(path: string) {
  const other = open(path);
  try {
    const q = (sql: string) => other.sqlite.query(sql).all();
    return {
      sessions: q(
        'SELECT id, name, status, project, ticket, pr_url, task_type, started_at, updated_at, viewed_at FROM sessions ORDER BY id',
      ),
      items: q(
        'SELECT session_id, kind, title, section, position, created_at, trashed_at IS NOT NULL AS trashed FROM items ORDER BY session_id, position',
      ),
      records: q(
        'SELECT session_id, kind, state, text FROM work_records ORDER BY session_id, kind, position',
      ),
      workItems: q('SELECT ref, title, state FROM work_items ORDER BY ref'),
      pullRequests: q('SELECT number, title, state, ci_state FROM pull_requests ORDER BY number'),
      activity: q('SELECT session_id, prompts, commits, report FROM activity ORDER BY session_id'),
      usage: q('SELECT session_id, day, model, input, output FROM activity_usage ORDER BY 1, 2, 3'),
    };
  } finally {
    other.sqlite.close();
  }
}

describe('the seeded store', () => {
  test('has a session in every state, with and without evidence', () => {
    const cards = store.listSessions(db);
    const status = (id: string) => cards.find((c) => c.id === id)?.status;
    expect(status(SESSIONS.cart.id)).toBe('busy');
    expect(status(SESSIONS.checkout.id)).toBe('waiting');
    expect(status(SESSIONS.search.id)).toBe('idle');
    expect(status(SESSIONS.invoices.id)).toBe('ended');
    expect(status(SESSIONS.shipping.id)).toBe('ended');
    expect(store.sessionItems(db, SESSIONS.search.id)).toHaveLength(0);
    expect(store.sessionItems(db, SESSIONS.cart.id).length).toBeGreaterThan(5);
    expect(
      cards
        .filter((c) => c.unread)
        .map((c) => c.id)
        .sort(),
    ).toEqual([SESSIONS.cart.id, SESSIONS.checkout.id].sort());
    expect(store.getSession(db, SESSIONS.cart.id)?.taskType).toBe('bugfix');
  });

  test('live sessions have a live file naming a running process', () => {
    const dir = join(first.claude, 'sessions');
    const files = readdirSync(dir);
    expect(files).toHaveLength(3);
    for (const name of files) {
      expect(JSON.parse(readFileSync(join(dir, name), 'utf8')).pid).toBe(process.pid);
    }
  });

  test('holds every item kind, a Before/After pair and a trashed item', () => {
    const items = Object.values(SESSIONS).flatMap((s) => store.sessionItems(db, s.id));
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(ITEM_KINDS));
    const sections = store.sessionItems(db, SESSIONS.cart.id).map((i) => i.section);
    expect(sections).toContain(CART_SECTIONS.before);
    expect(sections).toContain(CART_SECTIONS.after);
    expect(store.trashedItems(db).map((i) => i.title)).toEqual([TRASHED_ITEM]);
    for (const item of items.filter((i) => i.objectKey)) {
      const path = store.objectPath(item.objectKey ?? '');
      expect(path && existsSync(path)).toBe(true);
    }
    const png = items.find((i) => i.kind === 'image')?.objectKey ?? '';
    const head = readFileSync(store.objectPath(png) ?? '').subarray(0, 8);
    expect([...head]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(first.videoMade).toBe(false);
  });

  test('holds every record kind, an open question and a human action', () => {
    const kinds = db.sqlite
      .query('SELECT DISTINCT kind FROM work_records')
      .all()
      .map((r) => (r as { kind: string }).kind);
    expect(new Set(kinds)).toEqual(new Set(RECORD_KINDS));
    const open = db.sqlite
      .query("SELECT session_id FROM work_records WHERE kind = 'question' AND state = 'open'")
      .all();
    expect(open).toEqual([{ session_id: SESSIONS.checkout.id }]);
  });

  test('holds open action items in two sessions, one with two versions, and an expired one', () => {
    const actions = db.sqlite
      .query(
        `SELECT r.session_id, r.state, r.text, count(v.n) AS versions FROM work_records r
           JOIN work_record_versions v ON v.record_id = r.id
         WHERE r.kind = 'action' GROUP BY r.id ORDER BY r.session_id, r.state`,
      )
      .all();
    // By session id: invoices, cart, checkout.
    expect(actions).toEqual([
      {
        session_id: SESSIONS.invoices.id,
        state: 'expired',
        text: ACTIONS.expired.title,
        versions: 2,
      },
      { session_id: SESSIONS.cart.id, state: 'open', text: ACTIONS.cart.title, versions: 2 },
      {
        session_id: SESSIONS.checkout.id,
        state: 'open',
        text: ACTIONS.checkout.title,
        versions: 1,
      },
    ]);
  });

  test('holds five suggestions: two new from one session, a duplicate, a withdrawn one, Vitrine’s', () => {
    const rows = db.sqlite
      .query(
        'SELECT id, source, session_id, text, state, duplicate_of FROM suggestions WHERE batch_id IS NULL ORDER BY created_at',
      )
      .all() as {
      id: string;
      source: string;
      session_id: string | null;
      text: string;
      state: string;
      duplicate_of: string | null;
    }[];
    expect(rows.map(({ id: _, duplicate_of: __, ...r }) => r)).toEqual([
      {
        source: 'session',
        session_id: SESSIONS.cart.id,
        text: SUGGESTIONS.tests.text,
        state: 'new',
      },
      {
        source: 'session',
        session_id: SESSIONS.cart.id,
        text: SUGGESTIONS.skill.text,
        state: 'new',
      },
      {
        source: 'session',
        session_id: SESSIONS.checkout.id,
        text: SUGGESTIONS.tests.text,
        state: 'new',
      },
      {
        source: 'session',
        session_id: SESSIONS.invoices.id,
        text: SUGGESTIONS.withdrawn.text,
        state: 'withdrawn',
      },
      { source: 'vitrine', session_id: null, text: SUGGESTIONS.vitrine.text, state: 'new' },
    ]);
    expect(rows[2]?.duplicate_of).toBe(rows[0]?.id ?? 'none');
    expect(rows.filter((r) => r.duplicate_of !== null)).toHaveLength(1);
  });

  test('holds a reviewer’s batch: one run done, three proposed changes with their drafts', () => {
    const runs = db.sqlite.query('SELECT id, outcome FROM improve_runs').all() as {
      id: string;
      outcome: string;
    }[];
    expect(runs).toHaveLength(1);
    expect(runs[0]?.outcome).toBe('done');
    const rows = db.sqlite
      .query('SELECT text, state, draft FROM suggestions WHERE batch_id = ? ORDER BY created_at')
      .all(runs[0]?.id ?? '') as { text: string; state: string; draft: string }[];
    expect(rows.map((r) => [r.text, r.state])).toEqual([
      [BATCH.plain.text, 'proposed'],
      [BATCH.weakens.text, 'proposed'],
      [BATCH.vitrine.text, 'proposed'],
    ]);
    expect(JSON.parse(rows[1]?.draft ?? '{}')).toMatchObject({
      replaces: BATCH.weakens.replaces,
      text: BATCH.weakens.draft,
    });
  });

  test('has work items and pull requests with titles and states', () => {
    const titled = (table: string) =>
      db.sqlite
        .query(`SELECT count(*) AS n FROM ${table} WHERE title IS NOT NULL AND state IS NOT NULL`)
        .get() as {
        n: number;
      };
    expect(titled('work_items').n).toBe(3);
    expect(titled('pull_requests').n).toBe(3);
  });

  test('reads the transcripts: activity, plan, report and usage', () => {
    const plan = sessionPlan(db, store.getSession(db, SESSIONS.cart.id)!, 'ready');
    expect(plan.tasks.map((task) => task.state)).toEqual(['completed', 'completed', 'in_progress']);
    const rows = db.sqlite.query('SELECT session_id, report FROM activity').all() as {
      session_id: string;
      report: string | null;
    }[];
    expect(rows).toHaveLength(5);
    expect(rows.find((r) => r.session_id === SESSIONS.cart.id)?.report).toContain('recomputed');
    const usage = db.sqlite.query('SELECT count(*) AS n FROM activity_usage').get() as {
      n: number;
    };
    expect(usage.n).toBeGreaterThan(0);
  });

  test("gives the cart session's branch a diff", async () => {
    const diff = await sessionDiff(db, SESSIONS.cart.id);
    expect(diff.state).toBe('ready');
    expect(diff.branch).toBe(BRANCH);
    expect(diff.files.map((f) => f.path)).toContain(CHANGED_FILE);
    expect(diff.uncommitted.map((f) => f.path)).toContain('README.md');
  });

  test('is the same every time for the same moment', async () => {
    const second = await seed(join(ROOT, 'b'), { now: NOW, pid: process.pid, ffmpeg: false });
    expect(snapshot(join(second.home, 'vitrine.db'))).toEqual(
      snapshot(join(first.home, 'vitrine.db')),
    );
    // A second seed: a dozen git commands and the media measured, each a child process.
  }, 30_000);
});
