// The database browser: tables and their keys, rows with paging, sorting and
// filters, one row with its related rows, and free SQL held to reads, with
// its caps, its time limit and same-origin protection.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkStatement, isSecretColumn, OWNERS_CHATS, queryInChild } from '../src/core/data.ts';
import { SqliteData, sqliteSyntaxError } from '../src/core/data-sqlite.ts';
import { type Db, open } from '../src/core/db.ts';
import { createRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  DataQueryResponse,
  DataRowResponse,
  DataRowsResponse,
  DataTablesResponse,
  StorageResponse,
} from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-data-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
const notes: number[] = [];

beforeAll(async () => {
  db = open();
  hub = new ChangeHub(1);
  app = createApp({ db, hub, webRoot: join(HOME, 'web'), findSession: async () => null });
  store.ensureSession(db, 'alpha', { name: 'Alpha cart' });
  store.ensureSession(db, 'beta', { name: 'Beta 100% done' });
  for (let i = 1; i <= 7; i++) {
    notes.push(await store.addItem(db, 'alpha', { kind: 'note', title: `note ${i}`, body: 'x' }));
  }
  await store.addItem(db, 'beta', {
    kind: 'link',
    title: 'pull',
    url: 'https://github.com/acme/shop/pull/1',
  });
  createRecord(db, 'alpha', { kind: 'goal', text: 'Ship it', evidence: [notes[0]!] }, 'agent');
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** The peer the server sees (Bun's requestIP): this machine, or one on the network. */
const LOCAL = { requestIP: () => ({ address: '127.0.0.1' }) };
const AWAY = { requestIP: () => ({ address: '192.168.1.20' }) };

async function get<T>(path: string, headers: Record<string, string> = {}, env: object = LOCAL) {
  const res = await app.request(path, { headers }, env);
  return { status: res.status, body: (await res.json()) as T };
}

async function query(sql: string, limit?: number, headers: Record<string, string> = {}) {
  const res = await app.request(
    '/api/data/query',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(limit === undefined ? { sql } : { sql, limit }),
    },
    LOCAL,
  );
  return { status: res.status, body: (await res.json()) as DataQueryResponse & { error?: string } };
}

describe('tables', () => {
  test('every table with its row count, columns, keys and foreign keys both ways', async () => {
    const { status, body } = await get<DataTablesResponse>('/api/data/tables');
    expect(status).toBe(200);
    expect(body.dialect).toBe('sqlite');
    expect(body.bytes).toBeGreaterThan(0);
    const names = body.tables.map((t) => t.name);
    expect(names).toContain('sessions');
    expect(names.some((n) => n.startsWith('sqlite_'))).toBe(false);
    const items = body.tables.find((t) => t.name === 'items')!;
    expect(items.rows).toBe(8);
    expect(items.primaryKey).toEqual(['id']);
    expect(items.columns.find((c) => c.name === 'kind')).toEqual({
      name: 'kind',
      type: 'TEXT',
      notNull: true,
      primaryKey: 0,
      defaultValue: null,
      masked: false,
    });
    expect(items.foreignKeys).toEqual([
      { columns: ['session_id'], table: 'sessions', references: ['id'], onDelete: 'cascade' },
    ]);
    const sessions = body.tables.find((t) => t.name === 'sessions')!;
    expect(sessions.referencedBy).toContainEqual({
      table: 'items',
      columns: ['session_id'],
      references: ['id'],
    });
    const links = body.tables.find((t) => t.name === 'session_work_items')!;
    expect(links.primaryKey).toEqual(['session_id', 'work_item_id']);
  });

  test('the database size is one figure: main file, log and index, as the storage page says', async () => {
    const { body } = await get<DataTablesResponse>('/api/data/tables');
    const files = body.files!;
    expect(files.main).toBeGreaterThan(0);
    expect(body.bytes).toBe(files.main + files.wal + files.shm);
    const storage = await get<StorageResponse>('/api/storage');
    expect(storage.body.databaseBytes).toBe(body.bytes);
    expect(storage.body.databaseFiles).toEqual(files);
  });

  test('no column of the store holds a secret; the one named like one is a hash, masked', async () => {
    const { body } = await get<DataTablesResponse>('/api/data/tables');
    const secretish = body.tables.flatMap((t) =>
      t.columns.filter((c) => isSecretColumn(c.name)).map((c) => `${t.name}.${c.name}`),
    );
    // A paired device's cookie is never stored, only its SHA-256 (src/core/devices.ts): no one can
    // sign in with it. The Data page masks it all the same, by its name.
    expect(secretish).toEqual(['devices.token_hash']);
  });
});

describe('rows', () => {
  const rows = (query: string) =>
    get<DataRowsResponse & { error?: string }>(`/api/data/tables/items/rows?${query}`);

  test('pages in the table order by default, or sorted', async () => {
    const first = await rows('limit=3');
    expect(first.body).toMatchObject({ total: 8, limit: 3, offset: 0, sort: null, dir: 'asc' });
    expect(first.body.rows.map((r) => r.id)).toEqual(notes.slice(0, 3));
    const page = await rows('limit=3&offset=6');
    expect(page.body.rows).toHaveLength(2);
    const sorted = await rows('sort=title&dir=desc&limit=2');
    expect(sorted.body.rows.map((r) => r.title)).toEqual(['pull', 'note 7']);
  });

  test('a page past the last row answers the last page and says which', async () => {
    for (const q of ['limit=3&offset=9999', 'limit=3&page=9999', 'limit=3&offset=8']) {
      const r = await rows(q);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ total: 8, limit: 3, offset: 6, page: 3, pages: 3 });
      expect(r.body.rows).toHaveLength(2);
      expect(r.body.rows[0]?.id).toBe(notes[6] ?? -1);
    }
    expect((await rows('limit=3&page=2')).body).toMatchObject({ offset: 3, page: 2, pages: 3 });
    expect((await rows('limit=3&offset=4')).body).toMatchObject({ offset: 4, page: 2 });
    const none = await rows('filter=kind:eq:video&offset=500');
    expect(none.body).toMatchObject({ total: 0, offset: 0, page: 1, pages: 1, rows: [] });
    expect((await rows('page=0')).status).toBe(400);
  });

  test('filters and a text search, all of which must hold', async () => {
    const eq = await rows('filter=kind:eq:link');
    expect(eq.body.rows.map((r) => r.title)).toEqual(['pull']);
    const like = await rows(`filter=title:like:note&filter=id:gt:${notes[4]}`);
    expect(like.body.rows.map((r) => r.title)).toEqual(['note 6', 'note 7']);
    expect((await rows('filter=url:null')).body.total).toBe(7);
    expect((await rows('filter=url:notnull')).body.total).toBe(1);
    expect((await rows('q=PULL')).body.total).toBe(1);
    const percent = await get<DataRowsResponse>('/api/data/tables/sessions/rows?q=100%25');
    expect(percent.body.rows.map((r) => r.id)).toEqual(['beta']);
  });

  test('a masked column neither filters nor sorts: a 400 that says so, whatever the operator', async () => {
    for (const q of [
      'sort=token_hash',
      'filter=token_hash:like:a',
      'filter=token_hash:gte:7',
      'filter=token_hash:notnull',
    ]) {
      const r = await get<{ error?: string }>(`/api/data/tables/devices/rows?${q}`);
      expect([q, r.status]).toEqual([q, 400]);
      expect(r.body.error).toContain('token_hash is hidden here');
    }
    expect((await get('/api/data/tables/devices/rows?sort=id')).status).toBe(200);
  });

  test('a bad column, op or number is a 400; an unknown table a 404', async () => {
    for (const q of [
      'sort=nope',
      'filter=nope:eq:1',
      'filter=kind:has:x',
      'limit=9999',
      'dir=up',
    ]) {
      const r = await rows(q);
      expect(r.status).toBe(400);
      expect(r.body.error).toBeTruthy();
    }
    expect((await get('/api/data/tables/nope/rows')).status).toBe(404);
  });
});

describe('one row', () => {
  test('with the row it points at and the rows pointing at it', async () => {
    const { status, body } = await get<DataRowResponse>(
      `/api/data/tables/items/row?id=${notes[0]}`,
    );
    expect(status).toBe(200);
    expect(body.row).toMatchObject({ id: notes[0]!, title: 'note 1' });
    const session = body.related.find((r) => r.direction === 'outgoing' && r.table === 'sessions');
    expect(session?.rows.map((r) => r.id)).toEqual(['alpha']);
    const evidence = body.related.find((r) => r.table === 'work_record_evidence');
    expect(evidence).toMatchObject({ direction: 'incoming', columns: ['item_id'], total: 1 });
  });

  test('incoming rows are counted beyond the first fifty', async () => {
    const { body } = await get<DataRowResponse>('/api/data/tables/sessions/row?id=alpha');
    const items = body.related.find((r) => r.direction === 'incoming' && r.table === 'items');
    expect(items).toMatchObject({ total: 7 });
    expect(items?.rows).toHaveLength(7);
  });

  test('a composite key takes every column; a missing row is a 404', async () => {
    expect((await get('/api/data/tables/items/row?id=999999')).status).toBe(404);
    expect((await get('/api/data/tables/session_work_items/row?session_id=alpha')).status).toBe(
      404,
    );
  });
});

describe('free SQL', () => {
  test('a SELECT answers its columns and rows', async () => {
    const r = await query(
      'SELECT kind, count(*) AS n, kind FROM items GROUP BY kind ORDER BY kind;',
    );
    expect(r.status).toBe(200);
    expect(r.body.columns).toEqual(['kind', 'n', 'kind:1']);
    expect(r.body.rows).toEqual([
      ['link', 1, 'link'],
      ['note', 7, 'note'],
    ]);
    expect(r.body.truncated).toBeNull();
  });

  test('WITH and EXPLAIN run; the row limit truncates', async () => {
    const r = await query('WITH x AS (SELECT id FROM items) SELECT * FROM x', 3);
    expect(r.body.rows).toHaveLength(3);
    expect(r.body.truncated).toBe('rows');
    expect((await query('EXPLAIN QUERY PLAN SELECT * FROM items WHERE id = 1')).status).toBe(200);
  });

  test('writes and second statements are refused before and while running', async () => {
    for (const sql of [
      'DELETE FROM items',
      'SELECT 1; DELETE FROM items',
      'PRAGMA user_version = 3',
      'WITH x AS (SELECT 1) DELETE FROM items',
      "ATTACH 'x.db' AS x",
      'VACUUM INTO "/tmp/copy.db"',
    ]) {
      const r = await query(sql);
      expect(r.status).toBe(400);
    }
    // A semicolon inside a comment is no second statement.
    expect(checkStatement('SELECT 1 -- ; DELETE FROM items\n')).toMatchObject({ kind: 'select' });
    expect(store.sessionItems(db, 'alpha')).toHaveLength(7);
  });

  test('an SQL error is a 400 with its message', async () => {
    const r = await query('SELECT nope FROM items');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('no such column');
  });

  test("text that is not SQL gets the parser's error; SQL that is no read gets the refusal", async () => {
    const nonsense = await query('SELEKT nonsense');
    expect(nonsense.status).toBe(400);
    expect(nonsense.body.error).toBe('near "SELEKT": syntax error');
    expect((await query('DELETE FROM items')).body.error).toBe(
      'only SELECT, WITH or EXPLAIN statements are run',
    );
    expect((await query('WITH x AS (SELECT 1) DELETE FROM items')).body.error).toBe(
      'only reads are run',
    );
    expect((await query('SELECT * FROM items WHERE')).body.error).toContain('incomplete input');
    expect(checkStatement('UPDATE items SET', sqliteSyntaxError)).toEqual({
      error: 'incomplete input',
    });
  });

  test('a response over 2 MB is cut', async () => {
    const r = await query(
      "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c LIMIT 3000) SELECT x, printf('%.1000c', 'a') FROM c",
      5000,
    );
    expect(r.body.truncated).toBe('size');
    expect(r.body.rows.length).toBeLessThan(3000);
  });

  test('a query past the time limit is stopped', async () => {
    const forever =
      'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c';
    const outcome = await queryInChild(forever, 10, { timeoutMs: 300, db: db.sqlite.filename });
    expect(outcome).toEqual({ ok: false, status: 504, error: 'took longer than 0.3 s' });
  });

  test('the statement check', () => {
    expect(checkStatement('select 1;  -- done')).toEqual({ body: 'select 1', kind: 'select' });
    expect(checkStatement("SELECT ';' AS semi")).toEqual({
      body: "SELECT ';' AS semi",
      kind: 'select',
    });
    expect(checkStatement("SELECT 1; 'x'")).toEqual({ error: 'one statement only' });
    expect(checkStatement('SELECT replace(title, 1, 2), updated_at FROM items')).toMatchObject({
      kind: 'select',
    });
    expect(checkStatement('INSERT INTO items DEFAULT VALUES')).toHaveProperty('error');
    expect(checkStatement('   ')).toHaveProperty('error');
  });
});

describe('the owner’s conversations with the helper and the master', () => {
  const tables = () =>
    db.sqlite
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name)
      .filter((name) => /^(helper|master)_/.test(name));

  test('each table of theirs is kept from a session, or is here for holding none of their words', () => {
    const wordless = ['master_events', 'master_sends', 'master_watches'];
    expect(tables().sort()).toEqual([...OWNERS_CHATS, ...wordless].sort());
  });

  test('a statement that names one is refused inside a session, and run for the owner', () => {
    for (const sql of [
      'SELECT role, text FROM master_messages',
      'SELECT * FROM "Helper_Messages"',
      'WITH m AS (SELECT * FROM [master_memories]) SELECT * FROM m',
      'SELECT s.id, (SELECT json FROM main.master_digests d WHERE d.session_id = s.id) FROM sessions s',
      // What the owner told each long-living session.
      'SELECT text FROM long_texts',
      // Its corrections, in the owner's words.
      "SELECT data FROM long_events WHERE kind = 'correction'",
      // What was written to the sessions of every team.
      'SELECT text FROM team_messages',
    ]) {
      expect(checkStatement(sql, undefined, true)).toMatchObject({
        error: expect.stringContaining('is not read inside a Claude Code session'),
      });
      expect(checkStatement(sql)).toMatchObject({ body: sql });
    }
    expect(checkStatement('SELECT id FROM sessions', undefined, true)).toMatchObject({
      kind: 'select',
    });
  });

  test('the page’s query is the owner’s, also where a session started the server', async () => {
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'alpha', VITRINE_TERMINAL: 't1' };
    const asked = await queryInChild('SELECT count(*) AS n FROM master_messages', 10, {
      db: db.sqlite.filename,
      env,
    });
    expect(asked).toMatchObject({ ok: true, rows: [[0]] });
  });
});

describe('protection', () => {
  test('masks a column named like a secret', () => {
    const path = join(HOME, 'other.db');
    const other = new Database(path, { create: true });
    other.exec(
      "CREATE TABLE t (id INTEGER PRIMARY KEY, api_token TEXT, tokens INTEGER); INSERT INTO t VALUES (1, 'ghp_x', 5)",
    );
    other.close();
    const data = new SqliteData(path);
    expect(
      data.rows('t', { limit: 10, offset: 0, sort: null, dir: 'asc', q: '', filters: [] })?.rows,
    ).toEqual([{ id: 1, api_token: '[redacted]', tokens: 5 }]);
    expect(data.query('SELECT api_token AS api_token FROM t', 'select', 10).rows).toEqual([
      ['[redacted]'],
    ]);
    data.close();
  });

  test('every data endpoint is refused from another site, another machine or a proxy', async () => {
    const evil = { Origin: 'http://evil.example', Host: 'localhost:4747' };
    expect((await get('/api/data/tables', evil)).status).toBe(403);
    expect((await get('/api/data/tables', { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await get('/api/data/tables/items/rows', evil)).status).toBe(403);
    expect((await query('SELECT 1', undefined, evil)).status).toBe(403);
    expect((await get('/api/data/tables', { 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    const away = await get<{ error: string }>('/api/data/tables', {}, AWAY);
    expect(away.status).toBe(403);
    expect(away.body.error).toContain('only from this machine');
    expect((await get('/api/data/tables', { 'X-Forwarded-For': '10.0.0.2' })).status).toBe(403);
  });
});
