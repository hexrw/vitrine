import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { type Db, MIGRATIONS, open, SCHEMA_VERSION } from '../src/core/db.ts';
import { editRoutine } from '../src/core/routines.ts';
import * as schema from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-model-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;

beforeAll(() => {
  db = open();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

function fixture(name: string, content: string): string {
  const path = join(HOME, 'in', name);
  mkdirSync(join(HOME, 'in'), { recursive: true });
  writeFileSync(path, content);
  return path;
}

// ------------------------------------------------------------ schema drift

interface DbColumn {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

const normDefault = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? '1' : '0';
  return String(value).replace(/^'(.*)'$/, '$1');
};

function describeDb(sqlite: Database, table: string) {
  const info = sqlite.query(`PRAGMA table_info(${table})`).all() as DbColumn[];
  const singleKey = info.filter((c) => c.pk > 0).length === 1;
  const columns = info
    .map((c) => ({
      name: c.name,
      type: c.type.toLowerCase(),
      // A single-column key is NOT NULL to Drizzle; the first tables never said so.
      notNull: c.pk === 1 && singleKey ? 'pk' : Boolean(c.notnull),
      default: normDefault(c.dflt_value),
      pk: c.pk > 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const foreignKeys = (
    sqlite.query(`PRAGMA foreign_key_list(${table})`).all() as {
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }[]
  )
    .map((f) => `${f.from} -> ${f.table}.${f.to} on delete ${f.on_delete.toLowerCase()}`)
    .sort();
  const indexes = (
    sqlite.query(`PRAGMA index_list(${table})`).all() as {
      name: string;
      unique: number;
      origin: string;
    }[]
  )
    .filter((i) => i.origin === 'c')
    .map((i) => {
      const cols = (sqlite.query(`PRAGMA index_info(${i.name})`).all() as { name: string }[]).map(
        (c) => c.name,
      );
      return `${i.unique ? 'unique ' : ''}${i.name} (${cols.join(', ')})`;
    })
    .sort();
  return { columns, foreignKeys, indexes };
}

function describeSchema(table: SQLiteTable) {
  const config = getTableConfig(table);
  const composite = new Set(config.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)));
  const columns = config.columns
    .map((c) => {
      const pk = c.primary || composite.has(c.name);
      return {
        name: c.name,
        type: c.getSQLType().toLowerCase(),
        notNull: c.primary ? 'pk' : c.notNull,
        default: c.hasDefault ? normDefault(c.default) : null,
        pk,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const foreignKeys = config.foreignKeys
    .map((fk) => {
      const ref = fk.reference();
      const from = ref.columns.map((c) => c.name).join(', ');
      const to = ref.foreignColumns.map((c) => c.name).join(', ');
      return `${from} -> ${getTableName(ref.foreignTable)}.${to} on delete ${fk.onDelete ?? 'no action'}`;
    })
    .sort();
  const indexes = config.indexes
    .map((i) => {
      const cols = i.config.columns.map((c) => (is(c, SQLiteColumn) ? c.name : '?'));
      return `${i.config.unique ? 'unique ' : ''}${i.config.name} (${cols.join(', ')})`;
    })
    .sort();
  return { columns, foreignKeys, indexes };
}

const TABLES = Object.values(schema).filter((v: unknown): v is SQLiteTable => is(v, SQLiteTable));

describe('schema.ts and the migrations', () => {
  test('a freshly migrated database has exactly the tables schema.ts declares', () => {
    const inDb = (
      db.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    )
      .map((r) => r.name)
      .sort();
    expect(inDb).toEqual(TABLES.map((tbl) => getTableName(tbl)).sort());
  });

  test.each(TABLES.map((tbl) => [getTableName(tbl), tbl] as const))(
    '%s: columns, keys, foreign keys and indexes agree',
    (name, table) => {
      expect(describeDb(db.sqlite, name)).toEqual(describeSchema(table));
    },
  );

  test('foreign keys are on and nothing points nowhere', () => {
    expect(db.sqlite.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(db.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

// --------------------------------------------------------------- migrations

const FIRST_TABLES = MIGRATIONS[0];

/** The step that forgets projects made for throwaway folders; the steps after it run again harmlessly. */
const THROWAWAY_STEP = 11;
/** The step that adds record keys, closers and versions. */
const VERSIONS_STEP = 12;

/** A database as a shipped version left it, built from the shipped migrations themselves. */
function shipped(version: number, path: string): Database {
  const old = new Database(path, { create: true });
  for (const step of MIGRATIONS.slice(0, Math.max(version, 1))) {
    if (typeof step !== 'string') throw new Error('shipped migrations are SQL');
    old.exec(step);
  }
  old.exec(`PRAGMA user_version = ${version}`);
  return old;
}

describe('upgrading', () => {
  test('the shipped migrations are SQL and the first one is the original tables', () => {
    expect(typeof FIRST_TABLES).toBe('string');
    expect(SCHEMA_VERSION).toBe(MIGRATIONS.length);
  });

  test.each([0, 1, 2, 3])(
    'a store at user_version %d keeps its rows, ids and order and gains the model',
    async (version) => {
      const path = join(HOME, `shipped-${version}.db`);
      const old = shipped(version, path);
      // user_version 0 with tables: a store the first Python version made.
      const extra = version >= 2 ? ', section' : '';
      old.exec(
        `INSERT INTO sessions (id, cwd, project, ticket, status, host, pr_url, updated_at)
           VALUES ('old', '/nowhere/acme/shop', 'shop', 'SHOP-7', 'ended', 'box',
                   'https://github.com/acme/shop/pull/9', 5);
         INSERT INTO objects (key, size) VALUES ('old/a.txt', 3);
         INSERT INTO items (id, session_id, kind, title, object_key, created_at${extra})
           VALUES (1, 'old', 'text', 'second', 'old/a.txt', 20${version >= 2 ? ", 'After'" : ''}),
                  (2, 'old', 'note', 'first', NULL, 10${version >= 2 ? ', NULL' : ''}),
                  (3, 'old', 'note', 'gone', NULL, 30${version >= 2 ? ', NULL' : ''});
         DELETE FROM items WHERE id = 3;
         INSERT INTO items (session_id, kind, title, created_at) VALUES ('ghost', 'note', 'orphan', 1);
         INSERT INTO history_files (path, mtime, size) VALUES ('/x.jsonl', 1, 2);`,
      );
      if (version >= 3) {
        old.exec(
          `INSERT INTO activity (session_id, version, prompts) VALUES ('old', 1, 4);
           INSERT INTO activity_refs (session_id, kind, value, created)
             VALUES ('old', 'pr', 'https://github.com/acme/shop/pull/10', 1);`,
        );
      }
      old.close();

      const before = Date.now();
      const up = open(path);
      try {
        const pragma = up.sqlite.query('PRAGMA user_version').get() as { user_version: number };
        expect(pragma.user_version).toBe(SCHEMA_VERSION);
        expect(up.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([]);
        // Rows and their ids are kept; the order is the order they were made in.
        const items = store.sessionItems(up, 'old');
        expect(items.map((i) => [i.id, i.title])).toEqual([
          [2, 'first'],
          [1, 'second'],
        ]);
        expect(items[1]).toMatchObject({ objectKey: 'old/a.txt', size: 3 });
        if (version >= 2) expect(items[1]?.section).toBe('After');
        // The id of a deleted item is never handed out again.
        const next = await store.addItem(up, 'old', { kind: 'note', body: 'new' });
        expect(next).toBeGreaterThan(4);
        expect(store.sessionItems(up, 'old').at(-1)?.id).toBe(next);
        // An item whose session had no row keeps it, under a session made for it.
        expect(store.sessionItems(up, 'ghost').map((i) => i.title)).toEqual(['orphan']);
        expect(up.sqlite.query('SELECT * FROM history_files').all()).toHaveLength(1);
        // What existed counts as seen; the old text fields became links.
        const session = store.getSession(up, 'old')!;
        expect(session.viewedAt).toBeGreaterThanOrEqual(before);
        expect(session.project).toBe('shop');
        expect(session.projectId).toBeTruthy();
        const card = store.listSessions(up).find((s) => s.id === 'old')!;
        expect(card.workItems?.map((w) => [w.key, w.tracker, w.link.main])).toEqual([
          ['SHOP-7', 'unknown', true],
        ]);
        const pulls = card.pullRequests?.map((p) => [p.number, p.link.main, p.link.created]);
        expect(pulls).toEqual(
          version >= 3
            ? [
                [9, true, false],
                [10, false, true],
              ]
            : [[9, true, false]],
        );
      } finally {
        up.sqlite.close();
      }
      const again = open(path); // a second open changes nothing
      expect(again.sqlite.query('SELECT count(*) AS n FROM projects').get()).toEqual({ n: 1 });
      again.sqlite.close();
    },
  );

  test('projects made for throwaway folders go; their sessions, tickets and pull requests stay', () => {
    const path = join(HOME, 'throwaway.db');
    const before = open(path);
    // Every folder in a temporary directory, but one in the folder this test's own store is in
    // (what the end-to-end server's projects are), which stays.
    const own = join(HOME, 'work', 'fixture');
    before.sqlite.exec(
      `INSERT INTO projects (id, name, created_at, updated_at) VALUES
         ('tmp1', 'try', 1, 1), ('tmp2', 'repo', 1, 1), ('mixed', 'shop', 1, 1),
         ('real', 'catalog', 1, 1), ('bare', 'Named by hand', 1, 1), ('own', 'fixture', 1, 1);
       INSERT INTO project_roots (host, path, project_id, worktree, created_at) VALUES
         ('box', '/tmp/vitrine-migration-try', 'tmp1', 0, 1),
         ('box', '/private/tmp/vitrine-migration-again/repo', 'tmp2', 0, 1),
         ('box', '/tmp/vitrine-migration-again/repo-wt', 'tmp2', 1, 1),
         ('box', '/tmp/vitrine-migration-shop', 'mixed', 0, 1),
         ('box', '/Users/me/Work/shop', 'mixed', 0, 1),
         ('box', '/Users/me/Work/catalog', 'real', 0, 1),
         ('box', '${own}', 'own', 0, 1);
       INSERT INTO sessions (id, cwd, project, project_id, status, archived) VALUES
         ('s-tmp', '/tmp/vitrine-migration-again/repo/sub', 'repo', 'tmp2', 'ended', 0),
         ('s-real', '/Users/me/Work/catalog', 'catalog', 'real', 'ended', 0),
         ('s-own', '${own}', 'fixture', 'own', 'ended', 0);
       INSERT INTO pull_requests (id, forge, host, repo_path, number, url, project_id, created_at,
           updated_at)
         VALUES ('pr1', 'github', 'github.com', 'me/repo', 1, 'https://github.com/me/repo/pull/1',
           'tmp2', 1, 1);
       INSERT INTO work_items (id, ref, tracker, key, project_id, created_at, updated_at)
         VALUES ('wi1', 'unknown:RE-1', 'unknown', 'RE-1', 'tmp2', 1, 1);
       PRAGMA user_version = ${THROWAWAY_STEP};`,
    );
    before.sqlite.close();

    const up = open(path);
    try {
      const all = <T>(sql: string) => up.sqlite.query(sql).all() as T[];
      expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({
        user_version: SCHEMA_VERSION,
      });
      expect(all<{ id: string }>('SELECT id FROM projects ORDER BY id').map((p) => p.id)).toEqual([
        'bare',
        'mixed',
        'own',
        'real',
      ]);
      // A project with a real folder keeps all of its folders.
      expect(
        all<{ path: string }>("SELECT path FROM project_roots WHERE project_id = 'mixed'").length,
      ).toBe(2);
      expect(all("SELECT path FROM project_roots WHERE project_id IN ('tmp1', 'tmp2')")).toEqual(
        [],
      );
      // The session stays, without a project, under its folder's name (which makes none again).
      expect(
        all("SELECT id, project, project_id FROM sessions WHERE id LIKE 's-%' ORDER BY id"),
      ).toEqual([
        { id: 's-own', project: 'fixture', project_id: 'own' },
        { id: 's-real', project: 'catalog', project_id: 'real' },
        { id: 's-tmp', project: 'sub', project_id: null },
      ]);
      expect(all("SELECT project_id FROM pull_requests WHERE id = 'pr1'")).toEqual([
        { project_id: null },
      ]);
      expect(all("SELECT project_id FROM work_items WHERE id = 'wi1'")).toEqual([
        { project_id: null },
      ]);
      expect(all('PRAGMA foreign_key_check')).toEqual([]);
    } finally {
      up.sqlite.close();
    }
  });
});

describe('upgrading to record versions', () => {
  test('every record gets its first version and its closer; nothing else changes', () => {
    const path = join(HOME, 'before-versions.db');
    const before = open(path);
    // The store as the step before left it: no versions, no key or closed_by.
    before.sqlite.exec(
      `DROP TABLE work_record_versions;
       ALTER TABLE work_records DROP COLUMN key;
       ALTER TABLE work_records DROP COLUMN closed_by;
       INSERT INTO sessions (id, status, archived) VALUES ('s1', 'ended', 0);
       INSERT INTO work_records (id, session_id, kind, state, text, data, position, created_by,
           updated_by, created_at, updated_at, closed_at) VALUES
         ('r-goal', 's1', 'goal', 'open', 'Ship it', NULL, 1, 'agent', 'agent', 10, 20, NULL),
         ('r-q', 's1', 'question', 'answered', 'Keep it?', '{"answer":"yes"}', 1, 'agent', 'owner',
           10, 30, 30);
       PRAGMA user_version = ${VERSIONS_STEP};`,
    );
    expect(MIGRATIONS.length).toBeGreaterThan(VERSIONS_STEP);
    before.sqlite.close();

    const up = open(path);
    try {
      const all = <T>(q: string) => up.sqlite.query(q).all() as T[];
      expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({
        user_version: SCHEMA_VERSION,
      });
      expect(all('SELECT * FROM work_record_versions ORDER BY record_id')).toEqual([
        {
          record_id: 'r-goal',
          n: 1,
          at: 20,
          author: 'agent',
          session_id: 's1',
          state: 'open',
          text: 'Ship it',
          data: null,
        },
        {
          record_id: 'r-q',
          n: 1,
          at: 30,
          author: 'owner',
          session_id: null,
          state: 'answered',
          text: 'Keep it?',
          data: '{"answer":"yes"}',
        },
      ]);
      expect(all('SELECT id, key, closed_by FROM work_records ORDER BY id')).toEqual([
        { id: 'r-goal', key: null, closed_by: null },
        { id: 'r-q', key: null, closed_by: 'owner' },
      ]);
      for (const table of [schema.workRecords, schema.workRecordVersions]) {
        expect(describeDb(up.sqlite, getTableName(table))).toEqual(describeSchema(table));
      }
      expect(all('PRAGMA foreign_key_check')).toEqual([]);
    } finally {
      up.sqlite.close();
    }
    // Run again, it adds nothing.
    const again = open(path);
    again.sqlite.exec(`PRAGMA user_version = ${VERSIONS_STEP}`);
    again.sqlite.close();
    const twice = open(path);
    expect(twice.sqlite.query('SELECT count(*) AS n FROM work_record_versions').get()).toEqual({
      n: 2,
    });
    twice.sqlite.close();
  });
});

describe('upgrading to checks that say how', () => {
  test('the store remembers when it first ran such a build, and keeps that time', () => {
    const path = join(HOME, 'before-checks.db');
    const before = open(path);
    before.sqlite.exec(
      `DELETE FROM settings WHERE key = 'checksSince';
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 5);
       PRAGMA user_version = ${VERSIONS_STEP + 1};`,
    );
    before.sqlite.close();
    const start = Date.now();
    const up = open(path);
    const since = () =>
      up.sqlite.query("SELECT value FROM settings WHERE key = 'checksSince'").get() as {
        value: string;
      };
    const first = Number(since().value);
    expect(first).toBeGreaterThanOrEqual(start - 1000);
    expect(first).toBeLessThanOrEqual(Date.now() + 1000);
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    // Run again, it keeps the first time.
    up.sqlite.exec(`PRAGMA user_version = ${VERSIONS_STEP + 1}`);
    up.sqlite.close();
    const again = open(path);
    const kept = again.sqlite.query("SELECT value FROM settings WHERE key = 'checksSince'").get();
    expect(kept).toEqual({ value: String(first) });
    again.sqlite.close();
  });
});

describe('upgrading to skill uses', () => {
  test('a store gains the table of skills used, keeps its activity, and a second run changes nothing', () => {
    const path = join(HOME, 'before-skills.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE activity_skills;
       INSERT INTO activity (session_id, version, tools) VALUES ('s1', 3, '{"Skill":2}');
       PRAGMA user_version = ${VERSIONS_STEP + 2};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM activity_skills').get()).toEqual({ n: 0 });
    // Read again for skills: the parser version moved on, the row stays until then.
    expect(up.sqlite.query('SELECT version, tools FROM activity').get()).toEqual({
      version: 3,
      tools: '{"Skill":2}',
    });
    up.sqlite.exec(
      `INSERT INTO activity_skills (session_id, skill, via, uses) VALUES ('s1', 'review', 'tool', 2);
       PRAGMA user_version = ${VERSIONS_STEP + 2};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT skill, uses FROM activity_skills').all()).toEqual([
      { skill: 'review', uses: 2 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to cache status', () => {
  test('activity gains the cache columns, empty, keeps its rows, and a second run changes nothing', () => {
    const path = join(HOME, 'before-cache.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE activity DROP COLUMN cache_at;
       ALTER TABLE activity DROP COLUMN cache_lifetime;
       ALTER TABLE activity DROP COLUMN cache_from;
       ALTER TABLE activity DROP COLUMN cache_tokens;
       INSERT INTO activity (session_id, version, prompts) VALUES ('s1', 4, 3);
       PRAGMA user_version = ${VERSIONS_STEP + 3};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    const row = 'SELECT prompts, cache_at, cache_lifetime, cache_from, cache_tokens FROM activity';
    expect(up.sqlite.query(row).get()).toEqual({
      prompts: 3,
      cache_at: null,
      cache_lifetime: null,
      cache_from: null,
      cache_tokens: null,
    });
    up.sqlite.exec(
      `UPDATE activity SET cache_at = 7, cache_lifetime = 300000, cache_from = 'written', cache_tokens = 9;
       PRAGMA user_version = ${VERSIONS_STEP + 3};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query(row).get()).toEqual({
      prompts: 3,
      cache_at: 7,
      cache_lifetime: 300000,
      cache_from: 'written',
      cache_tokens: 9,
    });
    again.sqlite.close();
  });
});

describe('upgrading to the helper', () => {
  test('a store gains the helper’s two tables, empty, keeps its sessions, and a second run changes nothing', () => {
    const path = join(HOME, 'before-helper.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE helper_messages;
       DROP TABLE helper_conversations;
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       PRAGMA user_version = ${VERSIONS_STEP + 4};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM helper_conversations').get()).toEqual({
      n: 0,
    });
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    up.sqlite.exec(
      `INSERT INTO helper_conversations (id, start, started_at, active_at) VALUES ('c1', 'first', 1, 1);
       INSERT INTO helper_messages (id, conversation_id, role, state, created_at)
         VALUES ('m1', 'c1', 'owner', 'done', 1);
       PRAGMA user_version = ${VERSIONS_STEP + 4};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, conversation_id FROM helper_messages').all()).toEqual([
      { id: 'm1', conversation_id: 'c1' },
    ]);
    again.sqlite.close();
  });
});

describe("upgrading to the sessions' life cycle", () => {
  test('hosted sessions and sessions gain their columns, the old rows read as before', () => {
    const path = join(HOME, 'before-lifecycle.db');
    const before = open(path);
    const added = [
      ['hosted_sessions', 'keep_awake'],
      ['hosted_sessions', 'slept_at'],
      ['hosted_sessions', 'slept_why'],
      ['hosted_sessions', 'archived_at'],
      ['hosted_sessions', 'archived_why'],
      ['hosted_sessions', 'restart_resumed_at'],
      ['hosted_sessions', 'cut_busy'],
      ['sessions', 'archived_at'],
      ['sessions', 'archived_why'],
    ];
    before.sqlite.exec(
      `${added.map(([table, column]) => `ALTER TABLE ${table} DROP COLUMN ${column};`).join('\n')}
       INSERT INTO sessions (id, status, archived) VALUES ('s1', 'ended', 1);
       INSERT INTO hosted_sessions (id, cwd, state, origin, position, created_at, updated_at)
         VALUES ('h1', '/work/a', 'sleeping', 'new', 0, 1, 1);
       PRAGMA user_version = ${VERSIONS_STEP + 5};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(
      up.sqlite
        .query(
          `SELECT keep_awake, slept_at, slept_why, archived_at, archived_why, restart_resumed_at,
             cut_busy FROM hosted_sessions`,
        )
        .get(),
    ).toEqual({
      keep_awake: 0,
      slept_at: null,
      slept_why: null,
      archived_at: null,
      archived_why: null,
      restart_resumed_at: null,
      cut_busy: null,
    });
    expect(
      up.sqlite.query('SELECT archived, archived_at, archived_why FROM sessions').get(),
    ).toEqual({ archived: 1, archived_at: null, archived_why: null });
    up.sqlite.close();
  });
});

describe('upgrading to icons', () => {
  test('sessions and projects gain an empty icon, keep their rows, and nothing else changes', () => {
    // Its step comes right after the one that makes the groups' tables.
    const step =
      MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('session_group_members')) + 1;
    expect(step).toBeGreaterThan(1);
    const path = join(HOME, 'before-icons.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE sessions DROP COLUMN icon;
       ALTER TABLE projects DROP COLUMN icon;
       INSERT INTO sessions (id, name, status) VALUES ('s1', 'Fix the cart', 'idle');
       INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'shop', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT name, icon FROM sessions').get()).toEqual({
      name: 'Fix the cart',
      icon: null,
    });
    expect(up.sqlite.query('SELECT name, icon FROM projects').get()).toEqual({
      name: 'shop',
      icon: null,
    });
    up.sqlite.close();
  });
});

describe('upgrading to names given with Rename', () => {
  test('sessions gain given_title, empty, keep their rows, and a second run changes nothing', () => {
    // Its step is the last that adds LATER_COLUMNS, so the case holds when a step of plain tables
    // or another code step (the reviewer's) lands after it.
    const step = MIGRATIONS.findLastIndex(
      (m) => typeof m === 'function' && m.toString().includes('addLaterColumns'),
    );
    expect(step).toBeGreaterThan(VERSIONS_STEP);
    const path = join(HOME, 'before-given-title.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE sessions DROP COLUMN given_title;
       INSERT INTO sessions (id, name, status) VALUES ('s1', 'Fix the cart', 'ended');
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT id, name, given_title FROM sessions').all()).toEqual([
      { id: 's1', name: 'Fix the cart', given_title: null },
    ]);
    up.sqlite.exec(
      `UPDATE sessions SET given_title = 'Cart, by hand';
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT given_title FROM sessions').get()).toEqual({
      given_title: 'Cart, by hand',
    });
    again.sqlite.close();
  });
});

describe('upgrading to the Inbox', () => {
  test('a store gains the two Inbox tables, its sidebar says inbox where it said unread, and a second run changes nothing', () => {
    const path = join(HOME, 'before-inbox.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE notifications;
       DROP TABLE notification_raises;
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       INSERT INTO settings (key, value, updated_at)
         VALUES ('sidebarOrder', '["todo","unread","board"]', 1),
                ('sidebarHidden', '["unread"]', 1), ('theme', '"dark"', 1);
       PRAGMA user_version = ${VERSIONS_STEP + 6};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM notifications').get()).toEqual({ n: 0 });
    expect(
      up.sqlite
        .query(
          "SELECT key, value FROM settings WHERE key NOT IN ('checksSince', 'advancedMode') ORDER BY key",
        )
        .all(),
    ).toEqual([
      { key: 'sidebarHidden', value: '["inbox"]' },
      { key: 'sidebarOrder', value: '["todo","inbox","board"]' },
      { key: 'theme', value: '"dark"' },
    ]);
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    up.sqlite.exec(
      `INSERT INTO notifications (id, kind, title, session_id, key, created_at, latest_at)
         VALUES ('n1', 'note', 'Hello', 's1', 'k', 1, 1);
       PRAGMA user_version = ${VERSIONS_STEP + 6};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, count, severity FROM notifications').all()).toEqual([
      { id: 'n1', count: 1, severity: 'info' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to self-compaction', () => {
  test('a store gains the reminders and requests tables, empty, keeps its sessions, and a second run changes nothing', () => {
    const path = join(HOME, 'before-compaction.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE compact_reminders;
       DROP TABLE compact_requests;
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       PRAGMA user_version = ${VERSIONS_STEP + 7};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM compact_requests').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    up.sqlite.exec(
      `INSERT INTO compact_reminders (id, session_id, at, tokens, auto_window) VALUES ('r1', 's1', 1, 250000, 400000);
       INSERT INTO compact_requests (id, session_id, created_at, focus, host, state, updated_at)
         VALUES ('q1', 's1', 1, 'tests next', 'vitrine', 'waiting', 1);
       PRAGMA user_version = ${VERSIONS_STEP + 7};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, late FROM compact_reminders').all()).toEqual([
      { id: 'r1', late: 0 },
    ]);
    expect(again.sqlite.query('SELECT id, continue_after FROM compact_requests').all()).toEqual([
      { id: 'q1', continue_after: 0 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to the usage history', () => {
  test('a store gains the history tables, seeded from the activity it holds, and a second run changes nothing', () => {
    const path = join(HOME, 'before-history.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE usage_history;
       DROP TABLE usage_agents;
       DROP TABLE usage_daily;
       DROP TABLE usage_flags;
       INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'shop', 1, 1);
       INSERT INTO sessions (id, started_at, updated_at, project_id) VALUES ('s1', 1, 1, 'p1');
       INSERT INTO activity_usage
         (session_id, day, model, subagent, replies, input, output, cache_read, cache_write)
         VALUES ('s1', '2026-11-30', 'claude-opus-5-5', 0, 3, 10, 100, 1000, 50),
                ('s1', '2026-11-30', 'claude-haiku-5-5', 1, 2, 5, 20, 0, 7);
       INSERT INTO activity_days (session_id, day, work_ms, agent_ms)
         VALUES ('s1', '2026-11-30', 60000, 90000);
       PRAGMA user_version = ${VERSIONS_STEP + 8};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    const history = () =>
      up.sqlite
        .query(
          `SELECT agent_id, model, replies, output, cache_write_5m, work_ms FROM usage_history
           ORDER BY agent_id, model`,
        )
        .all();
    expect(history()).toEqual([
      { agent_id: '', model: '', replies: 0, output: 0, cache_write_5m: 0, work_ms: 60000 },
      {
        agent_id: '',
        model: 'claude-opus-5-5',
        replies: 3,
        output: 100,
        cache_write_5m: 50,
        work_ms: 0,
      },
      { agent_id: '*', model: '', replies: 0, output: 0, cache_write_5m: 0, work_ms: 30000 },
      {
        agent_id: '*',
        model: 'claude-haiku-5-5',
        replies: 2,
        output: 20,
        cache_write_5m: 7,
        work_ms: 0,
      },
    ]);
    expect(
      up.sqlite
        .query(
          'SELECT project_id, kind, model, sessions, output FROM usage_daily ORDER BY kind, model',
        )
        .all(),
    ).toEqual([
      { project_id: 'p1', kind: '', model: '', sessions: 1, output: 0 },
      { project_id: 'p1', kind: '', model: 'claude-opus-5-5', sessions: 1, output: 100 },
      { project_id: 'p1', kind: 'subagent', model: '', sessions: 1, output: 0 },
      { project_id: 'p1', kind: 'subagent', model: 'claude-haiku-5-5', sessions: 1, output: 20 },
    ]);
    const seeded = history();
    up.sqlite.exec(`PRAGMA user_version = ${VERSIONS_STEP + 8};`);
    up.sqlite.close();
    const again = open(path);
    expect(
      again.sqlite
        .query(
          `SELECT agent_id, model, replies, output, cache_write_5m, work_ms FROM usage_history
           ORDER BY agent_id, model`,
        )
        .all(),
    ).toEqual(seeded);
    again.sqlite.close();
  });
});

describe('upgrading to accepting prompts by itself', () => {
  test('a store gains the accepted prompts and switches tables, empty, keeps its sessions, and a second run changes nothing', () => {
    const path = join(HOME, 'before-auto-accept.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE auto_accepts;
       DROP TABLE auto_accept_switches;
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       PRAGMA user_version = ${VERSIONS_STEP + 9};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM auto_accepts').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT count(*) AS n FROM auto_accept_switches').get()).toEqual({
      n: 0,
    });
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    up.sqlite.exec(
      `INSERT INTO auto_accepts (id, session_id, hosted_id, at, tool, target, rule)
         VALUES ('a1', 's1', 'h1', 1, 'Write', 'notes.md', 'edits');
       INSERT INTO auto_accept_switches (hosted_id, since) VALUES ('h1', 1);
       PRAGMA user_version = ${VERSIONS_STEP + 9};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, rule FROM auto_accepts').all()).toEqual([
      { id: 'a1', rule: 'edits' },
    ]);
    expect(again.sqlite.query('SELECT hosted_id FROM auto_accept_switches').all()).toEqual([
      { hosted_id: 'h1' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to keeping who switched accepting prompts by itself', () => {
  test('a store gains the switches’ record, empty, keeps its switches, and a second run changes nothing', () => {
    const path = join(HOME, 'before-auto-accept-changes.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE auto_accept_changes;
       INSERT INTO auto_accept_switches (hosted_id, since) VALUES ('h1', 1);
       PRAGMA user_version = ${VERSIONS_STEP + 10};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM auto_accept_changes').get()).toEqual({
      n: 0,
    });
    expect(up.sqlite.query('SELECT hosted_id FROM auto_accept_switches').all()).toEqual([
      { hosted_id: 'h1' },
    ]);
    up.sqlite.exec(
      `INSERT INTO auto_accept_changes (id, hosted_id, session_id, at, turned_on, who, via, client)
         VALUES ('c1', 'h1', 's1', 1, 1, 'page', 'row', 'Chrome 131');
       PRAGMA user_version = ${VERSIONS_STEP + 10};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, who, via FROM auto_accept_changes').all()).toEqual([
      { id: 'c1', who: 'page', via: 'row' },
    ]);
    again.sqlite.close();
  });
});

describe("upgrading to projects' ticket sources", () => {
  test('a store gains the ticket sources table, empty, keeps its projects, and a second run changes nothing; a removed project takes its row', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('project_ticket_sources'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-ticket-sources.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE project_ticket_sources;
       INSERT INTO projects (id, name, forge, forge_host, repo_path, created_at, updated_at)
         VALUES ('p1', 'shop', 'github', 'github.com', 'example/shop', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM project_ticket_sources').get()).toEqual({
      n: 0,
    });
    expect(up.sqlite.query('SELECT name FROM projects').all()).toEqual([{ name: 'shop' }]);
    up.sqlite.exec(
      `INSERT INTO project_ticket_sources (project_id, github, jira, jira_project, updated_at)
         VALUES ('p1', 0, 1, 'PRJ', 2);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(
      again.sqlite
        .query('SELECT project_id, github, jira, jira_project FROM project_ticket_sources')
        .all(),
    ).toEqual([{ project_id: 'p1', github: 0, jira: 1, jira_project: 'PRJ' }]);
    again.sqlite.exec(`DELETE FROM projects WHERE id = 'p1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM project_ticket_sources').get()).toEqual({
      n: 0,
    });
    again.sqlite.close();
  });
});

describe('upgrading to project sections', () => {
  test('a store gains the folders, sections and sessions’ parts, empty, keeps its projects, and a second run changes nothing', () => {
    // Found by what it makes, so the case holds when the step is renumbered at a release.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS project_folders'),
    );
    expect(step).toBeGreaterThan(VERSIONS_STEP);
    const path = join(HOME, 'before-project-sections.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_sections;
       DROP TABLE project_sections;
       DROP TABLE project_folders;
       INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'shop', 1, 1);
       INSERT INTO sessions (id, project_id) VALUES ('s1', 'p1');
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of ['project_folders', 'project_sections', 'session_sections']) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(up.sqlite.query('SELECT id, name FROM projects').all()).toEqual([
      { id: 'p1', name: 'shop' },
    ]);
    up.sqlite.exec(
      `INSERT INTO project_folders (project_id, folder, created_at) VALUES ('p1', 'shop', 1);
       INSERT INTO project_sections (id, project_id, title, file, created_at, updated_at)
         VALUES ('x1', 'p1', 'Release notes', 'release-notes.md', 1, 1);
       INSERT INTO session_sections (session_id, section_id, summary, updated_at)
         VALUES ('s1', 'x1', 'Adds a coupon field.', 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(
      again.sqlite
        .query(
          'SELECT title, enabled, expected, summary_required, item_required FROM project_sections',
        )
        .all(),
    ).toEqual([
      {
        title: 'Release notes',
        enabled: 1,
        expected: 'always',
        summary_required: 0,
        item_required: 0,
      },
    ]);
    expect(again.sqlite.query('SELECT summary FROM session_sections').all()).toEqual([
      { summary: 'Adds a coupon field.' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to groups on the Sessions list', () => {
  // Found by what it makes, so the test holds wherever the migration lands in the list.
  const step = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('session_groups ('));

  test('a store gains the groups and their members, empty, keeps its sessions, and a second run changes nothing', () => {
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-session-groups.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_group_members;
       DROP TABLE session_groups;
       INSERT INTO hosted_sessions (id, cwd, state, origin, position, created_at, updated_at)
         VALUES ('h1', '/work/shop', 'sleeping', 'new', 0, 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM session_groups').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT count(*) AS n FROM session_group_members').get()).toEqual({
      n: 0,
    });
    expect(up.sqlite.query('SELECT id FROM hosted_sessions').all()).toEqual([{ id: 'h1' }]);
    up.sqlite.exec(
      `INSERT INTO session_groups (id, project_key, name, position, created_at, updated_at)
         VALUES ('g1', 'p:shop', 'Release', 0, 1, 1);
       INSERT INTO session_group_members (hosted_id, group_id, added_at) VALUES ('h1', 'g1', 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, name FROM session_groups').all()).toEqual([
      { id: 'g1', name: 'Release' },
    ]);
    // Removing a group takes its members' rows with it; the sessions stay.
    again.sqlite.exec(`DELETE FROM session_groups WHERE id = 'g1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM session_group_members').get()).toEqual({
      n: 0,
    });
    expect(again.sqlite.query('SELECT id FROM hosted_sessions').all()).toEqual([{ id: 'h1' }]);
    again.sqlite.close();
  });
});

describe("upgrading to the master agent's tables", () => {
  test('a store gains the master tables, empty, keeps its sessions and the helper, and a second run changes nothing', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('master_conversations'),
    );
    expect(step).toBeGreaterThan(0);
    const tables = [
      'master_cards',
      'master_actions',
      'master_sends',
      'master_watches',
      'master_digests',
      'master_messages',
      'master_conversations',
    ];
    const path = join(HOME, 'before-master.db');
    const before = open(path);
    before.sqlite.exec(
      `${tables.map((name) => `DROP TABLE ${name};`).join('\n')}
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       INSERT INTO helper_conversations (id, start, started_at, active_at) VALUES ('c1', 'first', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const name of tables) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${name}`).get()).toEqual({ n: 0 });
    }
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    expect(up.sqlite.query('SELECT id FROM helper_conversations').all()).toEqual([{ id: 'c1' }]);
    up.sqlite.exec(
      `INSERT INTO master_conversations (id, started_at, active_at) VALUES ('m1', 1, 1);
       INSERT INTO master_messages (id, conversation_id, role, state, created_at)
         VALUES ('mm1', 'm1', 'owner', 'done', 1);
       INSERT INTO master_cards (id, message_id, kind, target, payload, state, created_at)
         VALUES ('k1', 'mm1', 'wake', 'h1', '{}', 'open', 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state FROM master_cards').all()).toEqual([
      { id: 'k1', state: 'open' },
    ]);
    expect(again.sqlite.query('SELECT started_by FROM master_messages').all()).toEqual([
      { started_by: 'owner' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to the scheduler', () => {
  test('a store gains the schedules, runs and clock gaps tables, empty, keeps its hosted sessions, and a second run changes nothing; an entry takes its runs with it', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS schedules'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-scheduler.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE schedule_runs; DROP TABLE schedules; DROP TABLE clock_gaps;
       INSERT INTO hosted_sessions (id, cwd, state, origin, created_at, updated_at)
         VALUES ('h1', '/Users/me/Work/shop', 'sleeping', 'new', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of ['schedules', 'schedule_runs', 'clock_gaps']) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(up.sqlite.query('SELECT id, state FROM hosted_sessions').all()).toEqual([
      { id: 'h1', state: 'sleeping' },
    ]);
    up.sqlite.exec(
      `INSERT INTO schedules (id, kind, action, target_kind, target_id, rule_kind, rule, next_at,
         state, missed, late_ms, note, chain, created_by, created_via, created_at, updated_at)
         VALUES ('w-1', 'wake', 'wake', 'hosted', 'h1', 'once', '100', 100, 'active',
           'late-once', 900000, 'check the deploy', 1, 'session', 'command', 1, 1);
       INSERT INTO schedule_runs (id, schedule_id, due_at, outcome) VALUES ('r1', 'w-1', 100, 'fired');
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, note, chain FROM schedules').all()).toEqual([
      { id: 'w-1', note: 'check the deploy', chain: 1 },
    ]);
    again.sqlite.exec(`DELETE FROM schedules WHERE id = 'w-1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM schedule_runs').get()).toEqual({ n: 0 });
    again.sqlite.close();
  });
});

describe("upgrading to the master's memory", () => {
  test('a store gains the memory tables, empty, keeps the master and its sessions, and a second run changes nothing; a memory takes its versions with it', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS master_memories'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-memory.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE master_memory_versions; DROP TABLE master_memories;
       INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);
       INSERT INTO master_conversations (id, started_at, active_at) VALUES ('m1', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of ['master_memories', 'master_memory_versions']) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(up.sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 's1' }]);
    expect(up.sqlite.query('SELECT id FROM master_conversations').all()).toEqual([{ id: 'm1' }]);
    up.sqlite.exec(
      `INSERT INTO master_memories (id, kind, scope, text, source, created_at, updated_at)
         VALUES ('m-1', 'preference', 'install', 'Short answers', 'chat', 1, 1);
       INSERT INTO master_memory_versions (id, memory_id, kind, text, at)
         VALUES ('v1', 'm-1', 'preference', 'Short', 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, uses, pinned, state FROM master_memories').all()).toEqual(
      [{ id: 'm-1', uses: 0, pinned: 0, state: 'kept' }],
    );
    again.sqlite.exec(`DELETE FROM master_memories WHERE id = 'm-1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM master_memory_versions').get()).toEqual({
      n: 0,
    });
    again.sqlite.close();
  });
});

describe('upgrading to reminders and events', () => {
  test('a store gains the reminders table, empty, keeps its schedules, and a second run changes nothing', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS reminders'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-reminders.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE reminders;
       INSERT INTO schedules (id, kind, action, target_kind, target_id, rule_kind, rule, next_at,
         state, missed, late_ms, created_by, created_via, created_at, updated_at)
         VALUES ('w-1', 'wake', 'wake', 'hosted', 'h1', 'once', '5', 5, 'active', 'late-once',
         900000, 'session', 'command', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM reminders').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT id FROM schedules').all()).toEqual([{ id: 'w-1' }]);
    up.sqlite.exec(
      `INSERT INTO reminders (id, kind, title, start_at, created_by, created_via, created_at,
         updated_at) VALUES ('m-1', 'reminder', 'Review the notes', 5, 'owner', 'page', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, all_day, repeat FROM reminders').all()).toEqual([
      { id: 'm-1', all_day: 0, repeat: null },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to routines', () => {
  test('a store gains the routine tables, empty, keeps its schedules, and a second run changes nothing; a routine takes its runs with it', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS routines'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-routines.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE routine_runs; DROP TABLE routines;
       INSERT INTO schedules (id, kind, action, target_kind, target_id, rule_kind, rule, next_at,
         state, missed, late_ms, created_by, created_via, created_at, updated_at)
         VALUES ('w-1', 'wake', 'wake', 'hosted', 'h1', 'once', '5', 5, 'active', 'late-once',
         900000, 'session', 'command', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of ['routines', 'routine_runs']) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(up.sqlite.query('SELECT id FROM schedules').all()).toEqual([{ id: 'w-1' }]);
    up.sqlite.exec(
      `INSERT INTO routines (id, name, action, prompt, cwd, rule_kind, missed, state, created_by,
         created_via, created_at, updated_at)
         VALUES ('r-1', 'Daily review', 'start', 'Review', '/Users/me/shop', 'demand', 'skip',
         'active', 'owner', 'page', 1, 1);
       INSERT INTO routine_runs (id, routine_id, trigger, due_at, outcome)
         VALUES ('run-1', 'r-1', 'now', 5, 'done');
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(
      again.sqlite
        .query(
          'SELECT id, permission_mode, session_mode, notify, keep_runs, failures FROM routines',
        )
        .all(),
    ).toEqual([
      {
        id: 'r-1',
        permission_mode: 'default',
        session_mode: 'fresh',
        notify: 'always',
        keep_runs: 10,
        failures: 0,
      },
    ]);
    expect(again.sqlite.query('SELECT attempt, late, work_ms FROM routine_runs').all()).toEqual([
      { attempt: 1, late: 0, work_ms: 0 },
    ]);
    again.sqlite.exec(`DELETE FROM routines WHERE id = 'r-1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM routine_runs').get()).toEqual({ n: 0 });
    again.sqlite.close();
  });

  test('a store with routines gains their options, null, keeps the routines, and a second run keeps what they hold', () => {
    // Found by what it does, so another migration added after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'function' && m.toString().includes('addRoutineOptions'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-routine-options.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE routines DROP COLUMN options;
       INSERT INTO routines (id, name, action, prompt, cwd, rule_kind, missed, state, created_by,
         created_via, created_at, updated_at)
         VALUES ('r-1', 'Daily review', 'start', 'Review', '${HOME}', 'demand', 'skip',
         'active', 'owner', 'page', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    const held = 'SELECT id, name, options FROM routines';
    expect(up.sqlite.query(held).all()).toEqual([
      { id: 'r-1', name: 'Daily review', options: null },
    ]);
    // A key this build does not know stays, over an edit as over the step run again.
    const options = '{"effort":"high","later":1}';
    up.sqlite.exec(`UPDATE routines SET options = '${options}'; PRAGMA user_version = ${step};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query(held).all()).toEqual([{ id: 'r-1', name: 'Daily review', options }]);
    expect(editRoutine(again, 'r-1', { name: 'Evening review' }, 2)).toMatchObject({
      routine: { name: 'Evening review', options },
    });
    expect(again.sqlite.query(held).all()).toEqual([
      { id: 'r-1', name: 'Evening review', options },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to improvements', () => {
  test('a store gains the suggestions table, empty, keeps its reminders, and a second run changes nothing', () => {
    // Found by what it makes, so another migration added before or after it moves nothing here.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS suggestions'),
    );
    expect(step).toBeGreaterThan(0);
    const path = join(HOME, 'before-suggestions.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE suggestions;
       INSERT INTO reminders (id, kind, title, start_at, created_by, created_via, created_at,
         updated_at) VALUES ('m-1', 'reminder', 'Review the notes', 5, 'owner', 'page', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM suggestions').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT id FROM reminders').all()).toEqual([{ id: 'm-1' }]);
    up.sqlite.exec(
      `INSERT INTO suggestions (id, target, text, what, created_at, updated_at)
         VALUES ('sg-1', 'global', 'Run one test file', 'Ran the folder', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, source, state FROM suggestions').all()).toEqual([
      { id: 'sg-1', source: 'session', state: 'new' },
    ]);
    again.sqlite.close();
  });
});

// ------------------------------------------------------------- foreign keys

describe('foreign keys', () => {
  test('refuse rows that point nowhere', () => {
    expect(() =>
      db.sqlite
        .query("INSERT INTO items (session_id, kind, created_at) VALUES ('nobody', 'note', 1)")
        .run(),
    ).toThrow(/FOREIGN KEY/);
    expect(() =>
      db.sqlite
        .query(
          "INSERT INTO session_work_items (session_id, work_item_id, source, created_at) VALUES ('nobody', 'nothing', 'owner', 1)",
        )
        .run(),
    ).toThrow(/FOREIGN KEY/);
    store.ensureSession(db, 'fk');
    expect(() =>
      db.sqlite.query("UPDATE sessions SET project_id = 'nothing' WHERE id = 'fk'").run(),
    ).toThrow(/FOREIGN KEY/);
  });

  test('deleting a session takes its items, links and records with it', async () => {
    store.ensureSession(db, 'doomed', { cwd: '/nowhere/acme/doomed', name: 'DOOM-1' });
    const item = await store.addItem(db, 'doomed', {
      kind: 'link',
      url: 'https://github.com/a/b/pull/1',
    });
    db.sqlite.query("DELETE FROM sessions WHERE id = 'doomed'").run();
    const left = (table: string) =>
      (
        db.sqlite.query(`SELECT count(*) AS n FROM ${table} WHERE session_id = 'doomed'`).get() as {
          n: number;
        }
      ).n;
    expect(left('items')).toBe(0);
    expect(left('session_work_items')).toBe(0);
    expect(left('session_pull_requests')).toBe(0);
    expect(db.sqlite.query('SELECT id FROM items WHERE id = ?').get(item)).toBeNull();
  });

  test('purging the cover item puts the card back on automatic covers', async () => {
    store.ensureSession(db, 'covered');
    const id = await store.addItem(db, 'covered', {
      kind: 'image',
      src: fixture('pic.svg', '<svg></svg>'),
    });
    expect(store.setCover(db, 'covered', id)).toBe('ok');
    expect(store.getSession(db, 'covered')?.coverItemId).toBe(id);
    store.trashItem(db, id);
    expect(store.listSessions(db).find((s) => s.id === 'covered')?.coverKey).toBeNull();
    store.purgeItem(db, id);
    expect(store.getSession(db, 'covered')?.coverItemId).toBeNull();
  });
});

// -------------------------------------------------------------------- trash

describe('the trash', () => {
  const SID = 'trashy';

  test('keeps the files until a purge, and restore brings the item back as it was', async () => {
    store.ensureSession(db, SID);
    const keep = await store.addItem(db, SID, { kind: 'note', body: 'stays' });
    const id = await store.addItem(db, SID, {
      kind: 'text',
      title: 'Log',
      src: fixture('run.log', 'hello'),
    });
    const key = store.sessionItems(db, SID).find((i) => i.id === id)!.objectKey!;
    const file = store.objectPath(key)!;

    expect(store.trashItem(db, id)).toBe(true);
    expect(store.trashItem(db, id)).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(store.sessionItems(db, SID).map((i) => i.id)).toEqual([keep]);
    expect(store.listSessions(db).find((s) => s.id === SID)?.counts).toEqual({ note: 1 });
    const trashed = store.trashedItems(db).find((i) => i.id === id)!;
    expect(trashed).toMatchObject({ title: 'Log', objectKey: key, size: 5 });
    expect(trashed.purgeAt - trashed.trashedAt).toBe(30 * 86_400_000);

    expect(store.restoreItem(db, id)).toBe(true);
    expect(store.restoreItem(db, id)).toBe(false);
    expect(store.sessionItems(db, SID).map((i) => i.id)).toEqual([keep, id]);

    store.trashItem(db, id);
    expect(store.purgeItem(db, keep)).toBe(false); // not in the trash
    expect(store.purgeItem(db, id)).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(db.sqlite.query('SELECT * FROM objects WHERE key = ?').get(key)).toBeNull();
    expect(store.restoreItem(db, id)).toBe(false);
  });

  test('expired items go after the retention setting, the rest stay', async () => {
    const old = await store.addItem(db, SID, { kind: 'note', body: 'old' });
    const recent = await store.addItem(db, SID, { kind: 'note', body: 'recent' });
    store.trashItem(db, old);
    store.trashItem(db, recent);
    const now = Date.now();
    db.sqlite.query('UPDATE items SET trashed_at = ? WHERE id = ?').run(now - 8 * 86_400_000, old);
    setSettings(db, { trashRetentionDays: 7 });
    expect(store.purgeExpiredTrash(db, now)).toBe(1);
    expect(store.trashedItems(db).map((i) => i.id)).toContain(recent);
    expect(store.trashedItems(db).map((i) => i.id)).not.toContain(old);
    expect(store.purgeTrash(db)).toBeGreaterThanOrEqual(1);
    expect(store.trashedItems(db)).toEqual([]);
    setSettings(db, { trashRetentionDays: 30 });
  });
});

// -------------------------------------------------------------------- order

describe('item order', () => {
  const SID = 'ordered';
  const ids: number[] = [];
  /** The page as [id, section] pairs, in order. */
  const order = () =>
    store.sessionItems(db, SID).map((i): [number, string | null] => [i.id, i.section]);

  test('new items go last, oldest first', async () => {
    store.ensureSession(db, SID);
    for (const [title, section] of [
      ['a', 'Before'],
      ['b', 'Before'],
      ['c', 'After'],
      ['d', 'After'],
    ] as const) {
      ids.push(await store.addItem(db, SID, { kind: 'note', title, section }));
    }
    const [a, b, c, d] = ids as [number, number, number, number];
    expect(order()).toEqual([
      [a, 'Before'],
      [b, 'Before'],
      [c, 'After'],
      [d, 'After'],
    ]);
  });

  test('reorder takes the whole page and refuses a stale list', async () => {
    const [a, b, c, d] = ids as [number, number, number, number];
    expect(store.reorderItems(db, SID, [d, c, b, a])).toBe('ok');
    expect(order().map(([id]) => id)).toEqual([d, c, b, a]);
    expect(store.reorderItems(db, SID, [d, c, b])).toBe('stale');
    expect(store.reorderItems(db, SID, [d, c, b, b])).toBe('stale');
    expect(store.reorderItems(db, SID, [d, c, b, 999_999])).toBe('stale');
    expect(store.reorderItems(db, 'no-such-session', [])).toBe('no-session');
    const e = await store.addItem(db, SID, { kind: 'note', title: 'e' });
    ids.push(e);
    expect(order().map(([id]) => id)).toEqual([d, c, b, a, e]);
  });

  test('move changes section and place; others keep their order', () => {
    const [a, b, c, d, e] = ids as [number, number, number, number, number];
    // Into "Before", at its end.
    expect(store.moveItem(db, e, { section: 'Before' })).toBe('ok');
    expect(order()).toEqual([
      [d, 'After'],
      [c, 'After'],
      [b, 'Before'],
      [a, 'Before'],
      [e, 'Before'],
    ]);
    // Before another item, keeping its section.
    expect(store.moveItem(db, a, { beforeId: d })).toBe('ok');
    expect(order().map(([id]) => id)).toEqual([a, d, c, b, e]);
    // Out of every section, to the end.
    expect(store.moveItem(db, d, { section: null })).toBe('ok');
    expect(order().at(-1)).toEqual([d, null]);
    expect(store.moveItem(db, a, { beforeId: a })).toBe('bad-before');
    expect(store.moveItem(db, 999_999, { section: 'x' })).toBe('no-item');
    // Reading twice gives the same order (ties never reshuffle).
    expect(order()).toEqual(order());
  });

  test('a trashed item leaves the order and comes back to it', () => {
    const before = order().map(([id]) => id);
    const middle = before[2]!;
    store.trashItem(db, middle);
    expect(order().map(([id]) => id)).toEqual(before.filter((id) => id !== middle));
    expect(store.moveItem(db, middle, { section: 'x' })).toBe('no-item');
    store.restoreItem(db, middle);
    expect(order().map(([id]) => id)).toEqual(before);
  });
});

// ------------------------------------------------------------- owner state

describe('owner state on sessions', () => {
  test('pin, view and new-since-viewed', async () => {
    store.ensureSession(db, 'watched');
    expect(store.setPinned(db, 'watched', true)).toBe(true);
    expect(store.setPinned(db, 'nobody', true)).toBe(false);
    const first = await store.addItem(db, 'watched', { kind: 'note', body: 'one' });
    let card = store.listSessions(db).find((s) => s.id === 'watched')!;
    expect(card).toMatchObject({ pinned: true, newItems: 1, unread: true, viewedAt: null });
    const at = store.markViewed(db, 'watched')!;
    card = store.listSessions(db).find((s) => s.id === 'watched')!;
    expect(card).toMatchObject({ newItems: 0, unread: false, viewedAt: at });
    db.sqlite.query('UPDATE items SET created_at = ? WHERE id = ?').run(at + 1, first);
    await store.addItem(db, 'watched', { kind: 'note', body: 'two' });
    db.sqlite
      .query('UPDATE items SET created_at = ? WHERE session_id = ? AND id != ?')
      .run(at + 5, 'watched', first);
    card = store.listSessions(db).find((s) => s.id === 'watched')!;
    expect(card.newItems).toBe(2);
    expect(store.markViewed(db, 'nobody')).toBeNull();
    store.setPinned(db, 'watched', false);
    expect(store.getSession(db, 'watched')).toMatchObject({ pinned: false, pinnedAt: null });
  });

  test('a cover must be a picture of the same session', async () => {
    store.ensureSession(db, 'pictures');
    store.ensureSession(db, 'elsewhere');
    const note = await store.addItem(db, 'pictures', { kind: 'note', body: 'x' });
    const img = await store.addItem(db, 'pictures', {
      kind: 'image',
      src: fixture('a.svg', '<svg/>'),
    });
    const other = await store.addItem(db, 'elsewhere', {
      kind: 'image',
      src: fixture('b.svg', '<svg/>'),
    });
    expect(store.setCover(db, 'pictures', note)).toBe('not-a-picture');
    expect(store.setCover(db, 'pictures', other)).toBe('not-a-picture');
    expect(store.setCover(db, 'nobody', img)).toBe('no-session');
    expect(store.setCover(db, 'pictures', img)).toBe('ok');
    const card = store.listSessions(db).find((s) => s.id === 'pictures')!;
    expect(card.coverItemId).toBe(img);
    const picture = store.sessionItems(db, 'pictures')[1]!;
    expect(card.coverKey).toBe(picture.thumbKey ?? picture.objectKey);
    expect(store.setCover(db, 'pictures', null)).toBe('ok');
  });

  test('task type: the owner outranks the agent, the agent a classifier', () => {
    store.ensureSession(db, 'typed');
    expect(store.setTaskType(db, 'typed', 'feature', 'classifier')).toBe('set');
    expect(store.setTaskType(db, 'typed', 'bugfix', 'agent')).toBe('set');
    expect(store.setTaskType(db, 'typed', 'docs', 'classifier')).toBe('kept');
    expect(store.setTaskType(db, 'typed', null, 'owner')).toBe('set');
    expect(store.setTaskType(db, 'typed', 'ops', 'agent')).toBe('kept');
    expect(store.getSession(db, 'typed')).toMatchObject({ taskType: null, taskTypeBy: 'owner' });
    expect(() => store.setTaskType(db, 'typed', 'Not A Word', 'owner')).toThrow();
    expect(store.setTaskType(db, 'nobody', 'ops', 'owner')).toBe('no-session');
  });
});

describe('upgrading to question waits', () => {
  test('a store gains the waits table, empty, keeps its questions, and a removed question takes its wait', () => {
    // Found by what it makes, so the case holds when the step is renumbered at a release.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS question_waits'),
    );
    expect(step).toBeGreaterThan(VERSIONS_STEP);
    const path = join(HOME, 'before-question-waits.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE question_waits;
       INSERT INTO sessions (id) VALUES ('s1');
       INSERT INTO work_records (id, session_id, kind, state, text, position, created_by,
         updated_by, created_at, updated_at)
         VALUES ('r1', 's1', 'question', 'open', 'Ship it?', 1, 'agent', 'agent', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM question_waits').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT text FROM work_records').all()).toEqual([{ text: 'Ship it?' }]);
    up.sqlite.exec(
      `INSERT INTO question_waits (record_id, until, started_at) VALUES ('r1', 9, 1);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT record_id, until FROM question_waits').all()).toEqual([
      { record_id: 'r1', until: 9 },
    ]);
    again.sqlite.exec(`DELETE FROM work_records WHERE id = 'r1'`);
    expect(again.sqlite.query('SELECT count(*) AS n FROM question_waits').get()).toEqual({ n: 0 });
    again.sqlite.close();
  });
});

describe("upgrading to the master's entries on events", () => {
  test('a store gains the events table, empty, keeps its master chat, and a second run changes nothing', () => {
    // Found by what it makes, so the case holds when the step is renumbered at a merge or release.
    const step = MIGRATIONS.findIndex(
      (m) => typeof m === 'string' && m.includes('CREATE TABLE IF NOT EXISTS master_events'),
    );
    expect(step).toBeGreaterThan(VERSIONS_STEP);
    const path = join(HOME, 'before-master-events.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE master_events;
       INSERT INTO master_conversations (id, started_at, active_at) VALUES ('c1', 1, 1);
       PRAGMA user_version = ${step};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM master_events').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT id FROM master_conversations').all()).toEqual([{ id: 'c1' }]);
    up.sqlite.exec(
      `INSERT INTO master_events (id, hosted_id, kind, signature, message_id, at)
         VALUES ('e1', 'h1', 'waiting', '5', NULL, 9);
       PRAGMA user_version = ${step};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, kind FROM master_events').all()).toEqual([
      { id: 'e1', kind: 'waiting' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to the modes', () => {
  // Advanced mode for a store that was already in use: the step that writes its row.
  const MODE_STEP = MIGRATIONS.findIndex(
    (step) => typeof step === 'string' && step.includes("'advancedMode'"),
  );
  const advanced = (d: Db) =>
    d.sqlite.query("SELECT value FROM settings WHERE key = 'advancedMode'").get() as {
      value: string;
    } | null;
  /** A store as the build before the modes left it, given what it already holds. */
  const before = (name: string, rows: string) => {
    const path = join(HOME, `before-mode-${name}.db`);
    const db = open(path);
    db.sqlite.exec(`${rows}
       DELETE FROM settings WHERE key = 'advancedMode';
       PRAGMA user_version = ${MODE_STEP};`);
    db.sqlite.close();
    return path;
  };

  test('the step adds no table or column', () => {
    expect(MODE_STEP).toBeGreaterThan(0);
    const step = MIGRATIONS[MODE_STEP];
    expect(typeof step).toBe('string');
    expect(String(step)).toContain("'advancedMode'");
    expect(String(step)).not.toMatch(/CREATE|ALTER/);
  });

  test.each([
    ['sessions', "INSERT INTO sessions (id, started_at, updated_at) VALUES ('s1', 1, 1);"],
    [
      'hosted',
      `INSERT INTO hosted_sessions (id, title, cwd, state, position, origin, created_at, updated_at)
         VALUES ('h1', 'Notes', '/Users/me/notes', 'sleeping', 0, 'new', 1, 1);`,
    ],
    ['settings', `INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);`],
  ])('a store that holds %s becomes Advanced, and a later choice is kept', (name, rows) => {
    const path = before(name, rows);
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(advanced(up)).toEqual({ value: 'true' });
    // The owner turns it off afterwards: running the step again changes nothing.
    up.sqlite.exec(
      `UPDATE settings SET value = 'false' WHERE key = 'advancedMode';
       PRAGMA user_version = ${MODE_STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(advanced(again)).toEqual({ value: 'false' });
    again.sqlite.close();
  });

  test('a store holding nothing but its own checksSince row stays simple', () => {
    const up = open(before('empty', ''));
    expect(advanced(up)).toBeNull();
    up.sqlite.close();
  });

  test('a new store starts simple: no row, so the setting is its default, off', () => {
    const fresh = open(join(HOME, 'new-mode.db'));
    expect(advanced(fresh)).toBeNull();
    fresh.sqlite.close();
  });
});

describe("upgrading to Composio's apps", () => {
  // The step that makes the table of Composio's apps.
  const APPS_STEP = MIGRATIONS.findIndex(
    (step) => typeof step === 'string' && step.includes('CREATE TABLE IF NOT EXISTS composio_apps'),
  );

  test('the step makes only composio_apps', () => {
    const step = String(MIGRATIONS[APPS_STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS composio_apps');
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains the empty table, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-composio-apps.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE composio_apps;
       INSERT INTO settings (key, value, updated_at) VALUES ('composio', 'true', 1);
       PRAGMA user_version = ${APPS_STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM composio_apps').get()).toEqual({ n: 0 });
    expect(describeDb(up.sqlite, 'composio_apps')).toEqual(describeSchema(schema.composioApps));
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'composio'").get()).toEqual({
      value: 'true',
    });
    // A row with only what an older build would write: the defaults fill the rest.
    up.sqlite.exec(
      `INSERT INTO composio_apps (id, user_id, toolkit, created_at, updated_at)
         VALUES ('a1', 'vitrine_000000000001', 'gmail', 1, 1);
       PRAGMA user_version = ${APPS_STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(
      again.sqlite.query('SELECT state, scope, project_ids, mode FROM composio_apps').all(),
    ).toEqual([{ state: 'pending', scope: 'all', project_ids: '[]', mode: 'read' }]);
    again.sqlite.close();
  });
});

describe("upgrading to the gate's paired devices", () => {
  // The step that makes the tables of paired devices and their writes, found by its content.
  const DEVICES_STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS devices'),
  );

  test('the step makes only devices and device_actions', () => {
    const step = String(MIGRATIONS[DEVICES_STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS devices');
    expect(step).toContain('CREATE TABLE IF NOT EXISTS device_actions');
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains both empty tables, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-devices.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE device_actions;
       DROP TABLE devices;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       PRAGMA user_version = ${DEVICES_STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM devices').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT count(*) AS n FROM device_actions').get()).toEqual({ n: 0 });
    expect(describeDb(up.sqlite, 'devices')).toEqual(describeSchema(schema.devices));
    expect(describeDb(up.sqlite, 'device_actions')).toEqual(describeSchema(schema.deviceActions));
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    up.sqlite.exec(
      `INSERT INTO devices (id, name, login, token_hash, paired_at)
         VALUES ('d1', 'Phone', 'me@example.com', 'ab', 1);
       PRAGMA user_version = ${DEVICES_STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, revoked_at FROM devices').all()).toEqual([
      { id: 'd1', revoked_at: null },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to shared rows', () => {
  const STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS shared_rows'),
  );

  test('a store gains both empty tables, and what they copy stays as it was', () => {
    expect(STEP).toBe(58);
    expect(String(MIGRATIONS[STEP])).not.toMatch(/ALTER|DROP|hosted_sessions/);
    const path = join(HOME, 'before-shared-rows.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE shared_seen;
       DROP TABLE shared_rows;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'shared_rows')).toEqual(describeSchema(schema.sharedRows));
    expect(describeDb(up.sqlite, 'shared_seen')).toEqual(describeSchema(schema.sharedSeen));
    expect(up.sqlite.query('SELECT count(*) AS n FROM shared_rows').get()).toEqual({ n: 0 });
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    up.sqlite.close();
  });
});

describe('upgrading to keys changed each week', () => {
  const STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS computer_keys'),
  );

  test('a store with a linked computer gains the empty table, and the link stays', () => {
    expect(STEP).toBe(57);
    expect(String(MIGRATIONS[STEP])).not.toMatch(/ALTER|DROP|hosted_sessions/);
    const path = join(HOME, 'before-computer-keys.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE computer_keys;
       INSERT INTO computers (id, name, key_hash) VALUES ('c1', 'Second', 'abc');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'computer_keys')).toEqual(describeSchema(schema.computerKeys));
    expect(up.sqlite.query('SELECT count(*) AS n FROM computer_keys').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT name, key_hash FROM computers').all()).toEqual([
      { name: 'Second', key_hash: 'abc' },
    ]);
    up.sqlite.close();
  });
});

describe('upgrading to moves between computers', () => {
  const STEP = MIGRATIONS.findIndex((m) => String(m).includes('CREATE TABLE IF NOT EXISTS moves'));

  test('a store gains the empty table, keeps the rest, and a second run changes nothing', () => {
    expect(STEP).toBe(59);
    expect(String(MIGRATIONS[STEP])).not.toMatch(/ALTER|DROP|hosted_sessions/);
    const path = join(HOME, 'before-moves.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE moves;
       INSERT INTO sessions (id, name) VALUES ('s1', 'Kept');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'moves')).toEqual(describeSchema(schema.moves));
    expect(up.sqlite.query('SELECT name FROM sessions').all()).toEqual([{ name: 'Kept' }]);
    up.sqlite.exec(
      `INSERT INTO moves (id, session_id, computer_id) VALUES ('m1', 's1', 'c1');
       PRAGMA user_version = ${STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state, step, owed FROM moves').all()).toEqual([
      { id: 'm1', state: 'going', step: 1, owed: 0 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to linked computers', () => {
  const STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS computers'),
  );

  test('the step makes only computers and computer_actions', () => {
    const step = String(MIGRATIONS[STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS computer_actions');
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains both empty tables, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-computers.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE computer_actions;
       DROP TABLE computer_keys;
       DROP TABLE computers;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'computers')).toEqual(describeSchema(schema.computers));
    expect(describeDb(up.sqlite, 'computer_actions')).toEqual(
      describeSchema(schema.computerActions),
    );
    expect(up.sqlite.query('SELECT count(*) AS n FROM computers').get()).toEqual({ n: 0 });
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    up.sqlite.exec(
      `INSERT INTO computers (id, name) VALUES ('c1', 'Second');
       PRAGMA user_version = ${STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, level, key_hash FROM computers').all()).toEqual([
      { id: 'c1', level: 'look', key_hash: null },
    ]);
    again.sqlite.close();
  });
});

describe("upgrading to Composio's relay", () => {
  // The step that makes the scopes' sessions and the record of calls, found by its content.
  const RELAY_STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS composio_sessions'),
  );

  test('the step makes only composio_sessions and composio_calls', () => {
    const step = String(MIGRATIONS[RELAY_STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS composio_sessions');
    expect(step).toContain('CREATE TABLE IF NOT EXISTS composio_calls');
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains the two empty tables, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-composio-relay.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE composio_sessions;
       DROP TABLE composio_calls;
       INSERT INTO composio_apps (id, user_id, toolkit, created_at, updated_at)
         VALUES ('a1', 'vitrine_000000000001', 'gmail', 1, 1);
       PRAGMA user_version = ${RELAY_STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM composio_sessions').get()).toEqual({ n: 0 });
    expect(up.sqlite.query('SELECT count(*) AS n FROM composio_calls').get()).toEqual({ n: 0 });
    expect(describeDb(up.sqlite, 'composio_sessions')).toEqual(
      describeSchema(schema.composioSessions),
    );
    expect(describeDb(up.sqlite, 'composio_calls')).toEqual(describeSchema(schema.composioCalls));
    expect(up.sqlite.query('SELECT id FROM composio_apps').all()).toEqual([{ id: 'a1' }]);
    up.sqlite.exec(`PRAGMA user_version = ${RELAY_STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    again.sqlite.close();
  });
});

describe('upgrading to the record of applied improvements', () => {
  // The step that makes improve_applies, a table of its own, found by its content.
  const APPLIES_STEP = MIGRATIONS.findIndex((m) =>
    String(m).includes('CREATE TABLE IF NOT EXISTS improve_applies'),
  );

  test('the step makes only improve_applies', () => {
    const step = String(MIGRATIONS[APPLIES_STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS improve_applies');
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains the empty table, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-improve-applies.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE improve_applies;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       PRAGMA user_version = ${APPLIES_STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM improve_applies').get()).toEqual({ n: 0 });
    expect(describeDb(up.sqlite, 'improve_applies')).toEqual(describeSchema(schema.improveApplies));
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    up.sqlite.exec(`PRAGMA user_version = ${APPLIES_STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    again.sqlite.close();
  });
});

describe('upgrading to removed for good', () => {
  // Step 46: the records of what was removed for good, two tables of their own.
  const REMOVED_STEP = 45;

  test('the step is 46 and makes only removed_sessions and removed_work_items', () => {
    expect(SCHEMA_VERSION).toBeGreaterThan(REMOVED_STEP);
    const step = String(MIGRATIONS[REMOVED_STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS removed_sessions');
    expect(step).toContain('CREATE TABLE IF NOT EXISTS removed_work_items');
    expect(step.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(step).not.toMatch(/ALTER|DROP|hosted_sessions/);
  });

  test('a store gains the two empty tables, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-removed.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE removed_sessions;
       DROP TABLE removed_work_items;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       PRAGMA user_version = ${REMOVED_STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const table of ['removed_sessions', 'removed_work_items']) {
      expect(up.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(describeDb(up.sqlite, 'removed_sessions')).toEqual(
      describeSchema(schema.removedSessions),
    );
    expect(describeDb(up.sqlite, 'removed_work_items')).toEqual(
      describeSchema(schema.removedWorkItems),
    );
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    up.sqlite.exec(`PRAGMA user_version = ${REMOVED_STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    again.sqlite.close();
  });
});

describe('upgrading to where a removed session’s usage counts', () => {
  // Step 47: removed_sessions gains the project and main work item its kept usage counts under.
  const STEP = 46;

  test('step 47 only adds removed_sessions’ columns', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(47);
    const step = String(MIGRATIONS[STEP]);
    expect(step).toContain('addRemovedColumns');
    expect(step).not.toMatch(/DROP|hosted_sessions/);
  });

  test('a store at 46 gains the columns and keeps its records; a second run changes nothing', () => {
    const path = join(HOME, 'before-removed-usage.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE removed_sessions;
       CREATE TABLE removed_sessions (id TEXT PRIMARY KEY, removed_at INTEGER NOT NULL);
       INSERT INTO removed_sessions (id, removed_at) VALUES ('fx-gone', 5);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'removed_sessions')).toEqual(
      describeSchema(schema.removedSessions),
    );
    expect(up.sqlite.query('SELECT * FROM removed_sessions').all()).toEqual([
      {
        id: 'fx-gone',
        removed_at: 5,
        project_id: null,
        work_item_id: null,
        work_item_key: null,
        started_at: null,
      },
    ]);
    up.sqlite.exec(`PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    expect(describeDb(again.sqlite, 'removed_sessions')).toEqual(
      describeSchema(schema.removedSessions),
    );
    again.sqlite.close();
  });
});

describe('upgrading to start options kept with a hosted session', () => {
  // Step 48: hosted_sessions gains start_options, the record of how its claude starts
  // (src/shared/start-options.ts).
  const STEP = 47;

  test('the step is 48 and only adds a column where missing', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(48);
    const step = String(MIGRATIONS[STEP]);
    expect(step).toContain('addLaterColumns');
    expect(step).not.toMatch(/DROP|RENAME/);
  });

  test('a fresh store has the column, null by default', () => {
    const db = open(join(HOME, 'fresh-start-options.db'));
    expect(describeDb(db.sqlite, 'hosted_sessions')).toEqual(describeSchema(schema.hostedSessions));
    db.sqlite.exec(
      `INSERT INTO hosted_sessions (id, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-new', '/Users/me/shop', 'exited', 'new', 1, 1)`,
    );
    expect(
      db.sqlite.query("SELECT start_options FROM hosted_sessions WHERE id = 'fx-new'").get(),
    ).toEqual({ start_options: null });
    db.sqlite.close();
  });

  test('a store at 47 gains the column and keeps its records; a second run changes nothing', () => {
    const path = join(HOME, 'before-start-options.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE hosted_sessions DROP COLUMN start_options;
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'hosted_sessions')).toEqual(describeSchema(schema.hostedSessions));
    expect(
      up.sqlite.query('SELECT id, title, state, start_options FROM hosted_sessions').all(),
    ).toEqual([{ id: 'fx-kept', title: 'Shop', state: 'sleeping', start_options: null }]);
    up.sqlite.exec(`PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    expect(describeDb(again.sqlite, 'hosted_sessions')).toEqual(
      describeSchema(schema.hostedSessions),
    );
    again.sqlite.close();
  });
});

describe('upgrading to saved prompts', () => {
  // Schema 49: saved_prompts, a table of its own (src/core/saved-prompts.ts).
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('saved_prompts'));

  test('the step is schema 49 and makes only saved_prompts', () => {
    expect(STEP + 1).toBe(49);
    const step = String(MIGRATIONS[STEP]);
    expect(step).toContain('CREATE TABLE IF NOT EXISTS saved_prompts');
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a fresh store has the empty table, its columns defaulted or nullable', () => {
    const db = open(join(HOME, 'fresh-saved-prompts.db'));
    expect(describeDb(db.sqlite, 'saved_prompts')).toEqual(describeSchema(schema.savedPrompts));
    db.sqlite.exec("INSERT INTO saved_prompts (id) VALUES ('sp-bare')");
    expect(db.sqlite.query("SELECT * FROM saved_prompts WHERE id = 'sp-bare'").get()).toEqual({
      id: 'sp-bare',
      name: '',
      text: '',
      scope: 'global',
      created_at: 0,
      updated_at: 0,
      uses: 0,
      used_at: null,
    });
    db.sqlite.close();
  });

  test('a store at 48 gains the empty table, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-saved-prompts.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE saved_prompts;
       INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1);
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(up.sqlite.query('SELECT count(*) AS n FROM saved_prompts').get()).toEqual({ n: 0 });
    expect(describeDb(up.sqlite, 'saved_prompts')).toEqual(describeSchema(schema.savedPrompts));
    expect(up.sqlite.query("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: '"dark"',
    });
    expect(up.sqlite.query('SELECT id, title, state FROM hosted_sessions').all()).toEqual([
      { id: 'fx-kept', title: 'Shop', state: 'sleeping' },
    ]);
    up.sqlite.exec(`PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('PRAGMA user_version').get()).toEqual({
      user_version: SCHEMA_VERSION,
    });
    expect(describeDb(again.sqlite, 'saved_prompts')).toEqual(describeSchema(schema.savedPrompts));
    again.sqlite.close();
  });
});

describe('upgrading to threads', () => {
  // Schema 50: session_links and lineage_reads (src/core/session-links.ts).
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('session_links'));
  const TABLES = [
    ['session_links', schema.sessionLinks],
    ['lineage_reads', schema.lineageReads],
  ] as const;

  test('the step is schema 50 and makes only its two tables', () => {
    expect(STEP + 1).toBe(50);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store at 49 gains the empty tables, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-threads.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_links; DROP TABLE lineage_reads; DROP TABLE session_sends;
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    for (const _run of ['first', 'second']) {
      const up = open(path);
      expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({
        user_version: SCHEMA_VERSION,
      });
      for (const [name, table] of TABLES) {
        expect(up.sqlite.query(`SELECT count(*) AS n FROM ${name}`).get()).toEqual({ n: 0 });
        expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
      }
      expect(up.sqlite.query('SELECT id, title FROM hosted_sessions').all()).toEqual([
        { id: 'fx-kept', title: 'Shop' },
      ]);
      up.sqlite.exec(`PRAGMA user_version = ${STEP};`);
      up.sqlite.close();
    }
  });
});

describe('upgrading to the sends by command', () => {
  // session_sends, a table of its own (src/core/session-sends.ts), found by what it makes.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('session_sends'));

  test('the step is schema 51, and makes only session_sends', () => {
    expect(STEP).toBe(50);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a fresh store has the empty table, its columns defaulted or nullable', () => {
    const db = open(join(HOME, 'fresh-session-sends.db'));
    expect(describeDb(db.sqlite, 'session_sends')).toEqual(describeSchema(schema.sessionSends));
    db.sqlite.exec("INSERT INTO session_sends (id) VALUES ('sent-bare')");
    expect(db.sqlite.query("SELECT * FROM session_sends WHERE id = 'sent-bare'").get()).toEqual({
      id: 'sent-bare',
      hosted_id: '',
      sent_from: null,
      session_id: null,
      via: 'prompt',
      sender: 'session',
      from_session_id: null,
      from_hosted_id: null,
      from_title: null,
      text_hash: null,
      keys: null,
      item_id: null,
      created_at: 0,
    });
    db.sqlite.close();
  });

  test('a store from before it gains the empty table, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-session-sends.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_sends; DROP TABLE session_asks;
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'session_sends')).toEqual(describeSchema(schema.sessionSends));
    expect(up.sqlite.query('SELECT id, title FROM hosted_sessions').all()).toEqual([
      { id: 'fx-kept', title: 'Shop' },
    ]);
    up.sqlite.exec(`INSERT INTO session_sends (id) VALUES ('sent-kept');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id FROM session_sends').all()).toEqual([{ id: 'sent-kept' }]);
    again.sqlite.close();
  });
});

describe('upgrading to the asks', () => {
  // session_asks, a table of its own (src/core/asks.ts), found by what it makes.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('session_asks'));

  test('the step is schema 52, and makes only session_asks', () => {
    expect(STEP).toBe(51);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains the empty table, keeps the rest, and a second run changes nothing', () => {
    const path = join(HOME, 'before-session-asks.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_asks;
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(describeDb(up.sqlite, 'session_asks')).toEqual(describeSchema(schema.sessionAsks));
    expect(up.sqlite.query('SELECT id, title FROM hosted_sessions').all()).toEqual([
      { id: 'fx-kept', title: 'Shop' },
    ]);
    // Every column but the id is defaulted or nullable.
    up.sqlite.exec(`INSERT INTO session_asks (id) VALUES ('ask-kept');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state FROM session_asks').all()).toEqual([
      { id: 'ask-kept', state: 'running' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to what follows the owner', () => {
  // The read marks and the drafts (src/core/read-marks.ts, src/core/kept-drafts.ts), one step.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('chat_drafts'));
  const TABLES = [
    ['read_marks', schema.readMarks],
    ['owner_marks', schema.ownerMarks],
    ['chat_drafts', schema.chatDrafts],
  ] as const;

  test('the step is schema 53 and makes only its three tables', () => {
    expect(STEP).toBe(52);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(3);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, keeps the rest, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-what-follows.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE read_marks; DROP TABLE owner_marks; DROP TABLE chat_drafts;
       INSERT INTO hosted_sessions (id, title, cwd, state, origin, created_at, updated_at)
       VALUES ('fx-kept', 'Shop', '/Users/me/shop', 'sleeping', 'new', 5, 6);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const from = Date.now() - 1000;
    const up = open(path);
    expect(up.sqlite.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    expect(up.sqlite.query('SELECT id, title FROM hosted_sessions').all()).toEqual([
      { id: 'fx-kept', title: 'Shop' },
    ]);
    // The marks begin as the store is upgraded: nothing older is news.
    const { at } = up.sqlite.query("SELECT at FROM owner_marks WHERE name = 'since'").get() as {
      at: number;
    };
    expect(at).toBeGreaterThanOrEqual(from);
    expect(at).toBeLessThanOrEqual(Date.now());
    up.sqlite.exec(`UPDATE owner_marks SET at = 7;
       INSERT INTO read_marks (hosted_id) VALUES ('fx-kept');
       INSERT INTO chat_drafts (hosted_id) VALUES ('fx-kept');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT * FROM owner_marks').all()).toEqual([
      { name: 'since', at: 7 },
    ]);
    expect(again.sqlite.query('SELECT * FROM read_marks').all()).toEqual([
      { hosted_id: 'fx-kept', seen_at: 0 },
    ]);
    expect(again.sqlite.query('SELECT * FROM chat_drafts').all()).toEqual([
      {
        hosted_id: 'fx-kept',
        text: '',
        caret: 0,
        files: '[]',
        prepared: '[]',
        page: '',
        text_at: 0,
        updated_at: 0,
        picks: '[]',
      },
    ]);
    again.sqlite.close();
  });

  test('a store with drafts and no picks gains the column, schema 54, and keeps the drafts', () => {
    expect(String(MIGRATIONS[53])).toContain('addDraftPicks');
    const path = join(HOME, 'before-draft-picks.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE chat_drafts DROP COLUMN picks;
       INSERT INTO chat_drafts (hosted_id, text) VALUES ('fx-kept', 'Fire the kiln');
       PRAGMA user_version = 53;`,
    );
    before.sqlite.close();
    // The second run finds the column there.
    for (let run = 0; run < 2; run++) {
      const up = open(path);
      expect(up.sqlite.query('SELECT hosted_id, text, picks FROM chat_drafts').all()).toEqual([
        { hosted_id: 'fx-kept', text: 'Fire the kiln', picks: '[]' },
      ]);
      expect(describeDb(up.sqlite, 'chat_drafts')).toEqual(describeSchema(schema.chatDrafts));
      up.sqlite.exec('PRAGMA user_version = 53');
      up.sqlite.close();
    }
  });
});

describe('upgrading to the owner’s saved actions', () => {
  // src/core/saved-actions.ts: one step of one new table.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('system_actions'));

  test('the step is schema 62 and makes only its table', () => {
    expect(STEP).toBe(61);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE IF NOT EXISTS (\w+)/g)).toEqual([
      'CREATE TABLE IF NOT EXISTS system_actions',
    ]);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains it, and a second run keeps what it holds', () => {
    const path = join(HOME, 'before-saved-actions.db');
    const before = open(path);
    before.sqlite.exec(`DROP TABLE system_actions; PRAGMA user_version = ${STEP};`);
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'system_actions')).toEqual(describeSchema(schema.systemActions));
    up.sqlite.exec(
      `INSERT INTO system_actions (id) VALUES ('act-kept'); PRAGMA user_version = ${STEP};`,
    );
    up.sqlite.close();
    const again = open(path);
    // Offered to no session unless the owner says so.
    expect(again.sqlite.query('SELECT id, sessions, args FROM system_actions').all()).toEqual([
      { id: 'act-kept', sessions: 0, args: '[]' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to what sessions ask the desktop app to do', () => {
  // The requests and the allow list (src/core/system-requests.ts), one step of new tables alone.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('system_requests'));
  const TABLES = [
    ['session_starts', schema.sessionStarts],
    ['system_requests', schema.systemRequests],
    ['system_rules', schema.systemRules],
  ] as const;

  test('the step is schema 61 and makes only its three tables', () => {
    expect(STEP).toBe(60);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(3);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-system.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE session_starts; DROP TABLE system_requests; DROP TABLE system_rules;
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO system_requests (id) VALUES ('sys-kept');
       INSERT INTO system_rules (id) VALUES ('rule-kept');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state FROM system_requests').all()).toEqual([
      { id: 'sys-kept', state: 'waiting' },
    ]);
    expect(again.sqlite.query('SELECT id, uses FROM system_rules').all()).toEqual([
      { id: 'rule-kept', uses: 0 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to long-living sessions', () => {
  // The memory, its texts and its lessons (src/core/long/), one step of new tables alone.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('long_memories'));
  const TABLES = [
    ['long_memories', schema.longMemories],
    ['long_texts', schema.longTexts],
    ['long_lessons', schema.longLessons],
    ['long_lesson_versions', schema.longLessonVersions],
  ] as const;

  test('the step is schema 63 and makes only its four tables', () => {
    expect(STEP).toBe(62);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(4);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-long.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name]) => `DROP TABLE ${name};`).join(' ')} PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO long_memories (id) VALUES ('m-kept');
       INSERT INTO long_lessons (id, memory_id) VALUES ('l-kept', 'm-kept');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, mode, session_id FROM long_memories').all()).toEqual([
      { id: 'm-kept', mode: 'long', session_id: null },
    ]);
    expect(again.sqlite.query('SELECT id, state, count FROM long_lessons').all()).toEqual([
      { id: 'l-kept', state: 'kept', count: 1 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to what a routine’s run keeps beside its columns', () => {
  // One nullable column on routine_runs (src/core/routines.ts, RunData).
  const STEP = MIGRATIONS.findIndex((m) => String(m).includes('addRunData'));

  test('a store from before it gains the column, null, and a second run keeps what it holds', () => {
    expect(STEP).toBe(63);
    const path = join(HOME, 'before-run-data.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE routine_runs DROP COLUMN data;
       INSERT INTO routines (id, name, action, cwd, rule_kind, missed, state, created_by, created_via, created_at, updated_at)
         VALUES ('r-1', 'Daily review', 'start', '/tmp', 'demand', 'skip', 'active', 'owner', 'page', 1, 1);
       INSERT INTO routine_runs (id, routine_id, trigger, due_at, outcome)
         VALUES ('run-1', 'r-1', 'now', 1, 'done');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'routine_runs')).toEqual(describeSchema(schema.routineRuns));
    const held = 'SELECT id, outcome, data FROM routine_runs';
    expect(up.sqlite.query(held).all()).toEqual([{ id: 'run-1', outcome: 'done', data: null }]);
    const data = '{"later":1}';
    up.sqlite.exec(`UPDATE routine_runs SET data = '${data}'; PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query(held).all()).toEqual([{ id: 'run-1', outcome: 'done', data }]);
    again.sqlite.close();
  });
});

describe('upgrading to long-living sessions that go on by themselves', () => {
  // What each has left to do, and what happened to it (src/core/long/), one step of new tables alone.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('long_queue'));
  const TABLES = [
    ['long_queue', schema.longQueue],
    ['long_events', schema.longEvents],
  ] as const;

  test('the step is schema 65 and makes only its two tables', () => {
    expect(STEP).toBe(64);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-long-queue.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name]) => `DROP TABLE ${name};`).join(' ')} PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO long_queue (id, memory_id) VALUES ('n-kept', 'm-kept');
       INSERT INTO long_events (id, memory_id, kind) VALUES ('e-kept', 'm-kept', 'nudge');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state, by FROM long_queue').all()).toEqual([
      { id: 'n-kept', state: 'open', by: 'session' },
    ]);
    expect(again.sqlite.query('SELECT id, kind FROM long_events').all()).toEqual([
      { id: 'e-kept', kind: 'nudge' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to long-living sessions that look back', () => {
  // The days their score is made from and the number of an event (src/core/long/score.ts, facts.ts).
  const STEP = MIGRATIONS.findIndex((m) => typeof m !== 'string' && `${m}`.includes('addLongDays'));

  test('the step is schema 66', () => {
    expect(STEP).toBe(65);
  });

  test('a store from before it gains the table and the column, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-long-days.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE long_days; ALTER TABLE long_events DROP COLUMN n;
       INSERT INTO long_events (id, memory_id, kind) VALUES ('e-kept', 'm-kept', 'nudge');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'long_days')).toEqual(describeSchema(schema.longDays));
    expect(describeDb(up.sqlite, 'long_events')).toEqual(describeSchema(schema.longEvents));
    up.sqlite.exec(`INSERT INTO long_days (memory_id, day, corrections) VALUES ('m-kept', '2026-03-02', 2);
       UPDATE long_events SET n = 5 WHERE id = 'e-kept';
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT day, corrections, work_ms FROM long_days').all()).toEqual([
      { day: '2026-03-02', corrections: 2, work_ms: 0 },
    ]);
    expect(again.sqlite.query('SELECT id, n FROM long_events').all()).toEqual([
      { id: 'e-kept', n: 5 },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to the map’s places', () => {
  // Where each session stands on the map (src/core/map/places.ts), one new table.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('map_places'));

  test('the step is schema 70, after the mark of the Agent SDK, and makes its one table', () => {
    expect(STEP).toBe(69);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains it, and a second run keeps what it holds', () => {
    const path = join(HOME, 'before-map.db');
    const before = open(path);
    before.sqlite.exec(`DROP TABLE map_places; PRAGMA user_version = ${STEP};`);
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'map_places')).toEqual(describeSchema(schema.mapPlaces));
    up.sqlite.exec(`INSERT INTO map_places (key, x, y, cols, rows) VALUES ('p:shop', 24, 48, 2, 1);
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT key, x, region, placed_by FROM map_places').all()).toEqual([
      { key: 'p:shop', x: 24, region: null, placed_by: 'auto' },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to team messages', () => {
  // What a team's sessions write to one another (src/core/team-messages.ts), one new table.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('team_messages'));

  test('the step is schema 68, after the teams, and makes its one table', () => {
    expect(STEP).toBe(67);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store with teams gains it, a second run keeps what it holds, and one press comes once', () => {
    const path = join(HOME, 'before-team-messages.db');
    const before = open(path);
    before.sqlite.exec(`INSERT INTO teams (id, name) VALUES ('t-1', 'Checkout');
       DROP TABLE team_messages; PRAGMA user_version = ${STEP};`);
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'team_messages')).toEqual(describeSchema(schema.teamMessages));
    const press = (id: string) =>
      `INSERT INTO team_messages (id, team_id, to_hosted_id, send_id) VALUES ('${id}', 't-1', 'h-1', 's-1');`;
    up.sqlite.exec(`${press('x-1')} PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state, quiet FROM team_messages').all()).toEqual([
      { id: 'x-1', state: 'waits', quiet: 0 },
    ]);
    expect(() => again.sqlite.exec(press('x-2'))).toThrow(/UNIQUE/);
    again.sqlite.close();
  });
});

describe('upgrading to teams', () => {
  // A team and who is or was in it (src/core/teams.ts), one step of new tables alone.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('team_members'));
  const TABLES = [
    ['team_members', schema.teamMembers],
    ['teams', schema.teams],
  ] as const;

  test('the step is schema 67 and makes only its two tables', () => {
    expect(STEP).toBe(66);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-teams.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name]) => `DROP TABLE ${name};`).join(' ')} PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO teams (id, name) VALUES ('t-kept', 'Checkout');
       INSERT INTO team_members (id, team_id, hosted_id) VALUES ('m-kept', 't-kept', 'h-1');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, made_by, dissolved_at FROM teams').all()).toEqual([
      { id: 't-kept', made_by: 'owner', dissolved_at: null },
    ]);
    // One team at a time, held by the store itself.
    expect(() =>
      again.sqlite.exec(
        "INSERT INTO team_members (id, team_id, hosted_id) VALUES ('m-2', 't-kept', 'h-1')",
      ),
    ).toThrow(/UNIQUE/);
    again.sqlite.close();
  });
});

describe('upgrading to sessions marked as run through the Agent SDK', () => {
  // What the Resume list reads once a session's record is gone (src/core/sdk-mark.ts).
  const STEP = MIGRATIONS.findIndex((m) => typeof m !== 'string' && `${m}`.includes('addSdkMark'));

  test('the step is schema 69', () => {
    expect(STEP).toBe(68);
  });

  test('sessions gain sdk_at, set for those with such a record, and a second run keeps it', () => {
    const path = join(HOME, 'before-sdk-mark.db');
    const before = open(path);
    before.sqlite.exec(
      `ALTER TABLE sessions DROP COLUMN sdk_at;
       INSERT INTO sessions (id, name) VALUES ('chat', 'Cart'), ('cli', 'Search'), ('none', 'Emails');
       INSERT INTO hosted_sessions (id, cwd, claude_session_id, backing, state, origin, created_at, updated_at)
         VALUES ('h1', '/tmp/shop', 'chat', 'chat', 'sleeping', 'new', 1, 1),
                ('h2', '/tmp/shop', 'cli', 'terminal', 'sleeping', 'new', 1, 1);
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'sessions')).toEqual(describeSchema(schema.sessions));
    expect(
      up.sqlite.query('SELECT id, sdk_at > 0 AS marked FROM sessions ORDER BY id').all(),
    ).toEqual([
      { id: 'chat', marked: 1 },
      { id: 'cli', marked: null },
      { id: 'none', marked: null },
    ]);
    up.sqlite.exec(`UPDATE sessions SET sdk_at = 5 WHERE id = 'chat';
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query("SELECT name, sdk_at FROM sessions WHERE id = 'chat'").get()).toEqual(
      { name: 'Cart', sdk_at: 5 },
    );
    again.sqlite.close();
  });
});

describe('upgrading to comments on a session’s changes', () => {
  // The owner's reviews of what a session changed (src/core/reviews.ts), two new tables.
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('review_comments'));

  test('the step is schema 71, after the map’s places, and makes its two tables', () => {
    expect(STEP).toBe(70);
    const step = String(MIGRATIONS[STEP]);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, a second run keeps them, and one review is a draft', () => {
    const path = join(HOME, 'before-reviews.db');
    const before = open(path);
    before.sqlite.exec(
      `DROP TABLE review_comments; DROP TABLE reviews; PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    expect(describeDb(up.sqlite, 'reviews')).toEqual(describeSchema(schema.reviews));
    expect(describeDb(up.sqlite, 'review_comments')).toEqual(describeSchema(schema.reviewComments));
    up.sqlite.exec(`INSERT INTO reviews (id, session_id) VALUES ('r-1', 's-1');
       INSERT INTO review_comments (id, review_id, path, text) VALUES ('c-1', 'r-1', 'a.ts', 'Why?');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, state, snapshots FROM reviews').all()).toEqual([
      { id: 'r-1', state: 'draft', snapshots: '[]' },
    ]);
    expect(again.sqlite.query('SELECT place, side, text FROM review_comments').all()).toEqual([
      { place: 'committed', side: 'new', text: 'Why?' },
    ]);
    const second = "INSERT INTO reviews (id, session_id) VALUES ('r-2', 's-1')";
    expect(() => again.sqlite.exec(second)).toThrow(/UNIQUE/);
    again.sqlite.exec(
      `UPDATE reviews SET state = 'sent'; ${second}; DELETE FROM reviews WHERE id = 'r-1'`,
    );
    // A review goes with its comments.
    expect(again.sqlite.query('SELECT COUNT(*) AS n FROM review_comments').get()).toEqual({ n: 0 });
    again.sqlite.close();
  });
});

describe('upgrading to the board of a project’s tickets', () => {
  // The tickets as last read, how each reading went, and the ticket a session was started for
  // (src/core/tickets/), one step of new tables alone.
  const SCHEMA = 72;
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('board_tickets'));
  const TABLES = [
    ['board_tickets', schema.boardTickets],
    ['board_reads', schema.boardReads],
    ['start_tickets', schema.startTickets],
  ] as const;

  test('the step has its place and makes only its three tables', () => {
    expect(STEP).toBe(SCHEMA - 1);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(3);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, a second run keeps what they hold, a project takes its own', () => {
    const path = join(HOME, 'before-ticket-board.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name]) => `DROP TABLE ${name};`).join(' ')} PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'shop', 1, 1);
       INSERT INTO board_tickets (project_id, source, ref, key) VALUES ('p', 'jira', 'PRJ-12', 'PRJ-12');
       INSERT INTO board_reads (project_id, source, problem) VALUES ('p', 'jira', 'not reached');
       INSERT INTO start_tickets (hosted_id, key) VALUES ('h-1', '#12');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    const all = (table: string) => again.sqlite.query(`SELECT * FROM ${table}`).all();
    expect(all('board_tickets')).toMatchObject([{ key: 'PRJ-12', place: 0, gone_at: null }]);
    expect(all('board_reads')).toMatchObject([{ problem: 'not reached', cut: 0, statuses: null }]);
    expect(all('start_tickets')).toMatchObject([{ key: '#12', given_at: null }]);
    again.sqlite.exec("DELETE FROM projects WHERE id = 'p'");
    expect([all('board_tickets'), all('board_reads')]).toEqual([[], []]);
    again.sqlite.close();
  });
});

describe('upgrading to what sessions were refused', () => {
  // The refusals and the blockers (src/core/blocked.ts), one step of new tables alone.
  const SCHEMA = 73;
  const STEP = MIGRATIONS.findIndex((m) => typeof m === 'string' && m.includes('blocked_events'));
  const TABLES = [
    ['blockers', schema.blockers],
    ['blocked_events', schema.blockedEvents],
    ['blocked_reads', schema.blockedReads],
  ] as const;

  test('the step has its place and makes only its three tables', () => {
    expect(STEP).toBe(SCHEMA - 1);
    const step = String(MIGRATIONS[STEP]);
    for (const [name] of TABLES) expect(step).toContain(`CREATE TABLE IF NOT EXISTS ${name}`);
    expect(step.match(/CREATE TABLE/g)).toHaveLength(3);
    expect(step).not.toMatch(/ALTER|DROP|RENAME|hosted_sessions/);
  });

  test('a store from before it gains them, and a second run keeps what they hold', () => {
    const path = join(HOME, 'before-blocked.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name]) => `DROP TABLE ${name};`).join(' ')} PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO blockers (id, session_id, what) VALUES ('b-1', 's-1', 'merging');
       INSERT INTO blocked_events (id, session_id, call_id) VALUES ('e-1', 's-1', 'call-1');
       INSERT INTO blocked_events (id, session_id) VALUES ('e-2', 's-1'), ('e-3', 's-1');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT what, needs, made_by, count FROM blockers').all()).toEqual([
      { what: 'merging', needs: 'owner', made_by: 'session', count: 1 },
    ]);
    // One refusal heard of twice is one row; those without a call's id are as many as they are.
    expect(again.sqlite.query('SELECT COUNT(*) AS n FROM blocked_events').get()).toEqual({ n: 3 });
    const twice =
      "INSERT INTO blocked_events (id, session_id, call_id) VALUES ('e-4', 's-1', 'call-1')";
    expect(() => again.sqlite.exec(twice)).toThrow(/UNIQUE/);
    again.sqlite.close();
  });
});

describe('upgrading to where the owner wrote from', () => {
  // Two nullable columns (src/core/sent-from.ts), added when missing.
  const SCHEMA = 74;
  const STEP = MIGRATIONS.findIndex(
    (m) => typeof m === 'function' && /addSentFrom/.test(String(m)),
  );
  const TABLES = [
    ['session_sends', 'sent_from', schema.sessionSends],
    ['blockers', 'answer_from', schema.blockers],
  ] as const;

  test('the step has its place', () => {
    expect(STEP).toBe(SCHEMA - 1);
  });

  test('a store from before it gains them, null on what is there, and a second run changes nothing', () => {
    const path = join(HOME, 'before-sent-from.db');
    const before = open(path);
    before.sqlite.exec(
      `${TABLES.map(([name, column]) => `ALTER TABLE ${name} DROP COLUMN ${column};`).join(' ')}
       INSERT INTO session_sends (id, hosted_id) VALUES ('old', 'h-1');
       INSERT INTO blockers (id, session_id, answer) VALUES ('b-1', 's-1', 'go on');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    const up = open(path);
    for (const [name, , table] of TABLES) {
      expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
    }
    up.sqlite.exec(`INSERT INTO session_sends (id, hosted_id, sent_from) VALUES ('new', 'h-1', '{}');
       PRAGMA user_version = ${STEP};`);
    up.sqlite.close();
    const again = open(path);
    expect(again.sqlite.query('SELECT id, sent_from FROM session_sends ORDER BY id').all()).toEqual(
      [
        { id: 'new', sent_from: '{}' },
        { id: 'old', sent_from: null },
      ],
    );
    expect(again.sqlite.query('SELECT answer_from FROM blockers').all()).toEqual([
      { answer_from: null },
    ]);
    again.sqlite.close();
  });
});

describe('upgrading to GitHub Projects and GitLab on the board', () => {
  // Five columns of three tables that are there (src/core/providers/github-project.ts).
  const SCHEMA = 75;
  const STEP = MIGRATIONS.findIndex(
    (m) => typeof m === 'function' && String(m).includes('addProjectBoard'),
  );
  const ADDED = [
    ['project_ticket_sources', 'github_project', schema.projectTicketSources],
    ['project_ticket_sources', 'gitlab', schema.projectTicketSources],
    ['board_tickets', 'status', schema.boardTickets],
    ['board_tickets', 'gone_why', schema.boardTickets],
    ['board_reads', 'board', schema.boardReads],
  ] as const;

  test('the step has its place', () => expect(STEP).toBe(SCHEMA - 1));

  test('a store from before it gains them and keeps its rows, a second run changes nothing', () => {
    const path = join(HOME, 'before-project-board.db');
    const before = open(path);
    before.sqlite.exec(
      `${ADDED.map(([table, column]) => `ALTER TABLE ${table} DROP COLUMN ${column};`).join(' ')}
       INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'shop', 1, 1);
       INSERT INTO project_ticket_sources (project_id, github, updated_at) VALUES ('p', 1, 1);
       INSERT INTO board_tickets (project_id, source, ref, key) VALUES ('p', 'github', 'github.com/example/shop#12', '#12');
       INSERT INTO board_reads (project_id, source, scope) VALUES ('p', 'github', 'github.com/example/shop');
       PRAGMA user_version = ${STEP};`,
    );
    before.sqlite.close();
    for (const run of ['first', 'second']) {
      const up = open(path);
      for (const [name, , table] of ADDED) {
        expect(describeDb(up.sqlite, name)).toEqual(describeSchema(table));
      }
      const all = (table: string) => up.sqlite.query(`SELECT * FROM ${table}`).all();
      expect([run, all('project_ticket_sources')]).toMatchObject([
        run,
        [{ github: 1, github_project: null, gitlab: null }],
      ]);
      expect(all('board_tickets')).toMatchObject([{ key: '#12', status: null, gone_why: null }]);
      expect(all('board_reads')).toMatchObject([{ scope: 'github.com/example/shop', board: null }]);
      up.sqlite.exec(`PRAGMA user_version = ${STEP}`);
      up.sqlite.close();
    }
  });
});
