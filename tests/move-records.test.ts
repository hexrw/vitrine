// Vitrine's records of a session between two computers (src/core/move/records.ts), each a store and
// a data folder in a temporary place: every column that names a session has a word; what goes, is
// read again there, or stays; the numbers of items, their evidence and the cover; tickets, sections
// and groups found there by what they are; start options never looser; no secret in the document;
// the undo, and a move back over the records that stayed behind.
import type { SQLQueryBindings } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted } from '../src/core/hosted.ts';
import { MoveError } from '../src/core/move/parts.ts';
import {
  ARRIVING,
  checkDocument,
  exportRecords,
  leaveRecords,
  MOVE_COLUMNS,
  packRecords,
  placeRecords,
  type RecordsPack,
  routinesOf,
  settleRecords,
  undoRecords,
  unpackRecords,
} from '../src/core/move/records.ts';
import { createRecord, listRecords } from '../src/core/records.ts';
import { SESSION_COLUMNS } from '../src/core/removal.ts';
import { createWake } from '../src/core/schedule-store.ts';
import { createGroup, groupMembership, listGroups } from '../src/core/session-groups.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-move-records-'));
const SID = '0190bbbb-0000-7000-8000-000000000001';
const OTHER = '0190bbbb-0000-7000-8000-000000000002';
const SECRET = 'not-a-real-secret-4117';
/** Tables whose rows a word finds, by the column that names the session. */
const isHosted = (column: string) => column.endsWith('hosted_id');

interface Computer {
  db: Db;
  home: string;
  dir: string;
  aside: string;
  work: string;
}
const computers: Computer[] = [];

/** A computer of its own: what a function reads from the environment is this one's while it is used. */
function computer(name: string): Computer {
  const home = join(root, name, 'data');
  const work = join(root, name, 'shop');
  const dir = join(root, name, 'pack');
  for (const folder of [home, work, dir]) mkdirSync(folder, { recursive: true });
  const c = {
    db: open(join(home, 'vitrine.db')),
    home,
    dir,
    work,
    aside: join(root, name, 'aside'),
  };
  computers.push(c);
  return c;
}
const { VITRINE_HOME, CLAUDE_CONFIG_DIR } = process.env;
function at(c: Computer): Computer {
  process.env.VITRINE_HOME = c.home;
  process.env.CLAUDE_CONFIG_DIR = join(c.home, '..', 'claude');
  return c;
}
afterAll(() => {
  for (const c of computers) c.db.sqlite.close();
  for (const [key, value] of Object.entries({ VITRINE_HOME, CLAUDE_CONFIG_DIR })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

let serial = 0;
/** Inserts a row with these values, every other required column filled. */
function plant(db: Db, table: string, values: Record<string, SQLQueryBindings>): void {
  const columns = db.sqlite.query(`PRAGMA table_info(${table})`).all() as {
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }[];
  const row: Record<string, SQLQueryBindings> = { ...values };
  for (const c of columns) {
    if (c.name in row || (c.pk === 1 && /^INTEGER$/i.test(c.type))) continue;
    if ((c.notnull === 1 || c.pk > 0) && c.dflt_value === null) {
      row[c.name] = /INT/i.test(c.type) ? 1 : /REAL/i.test(c.type) ? 1.5 : `fx-${++serial}`;
    }
  }
  const names = Object.keys(row);
  db.sqlite
    .query(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...names.map((n) => row[n] ?? null));
}

const count = (db: Db, key: string, ids: readonly string[]): number => {
  const [table, column] = key.split('.');
  const marks = ids.map(() => '?').join(', ');
  return (
    db.sqlite
      .query(`SELECT count(*) AS n FROM ${table} WHERE ${column} IN (${marks})`)
      .get(...ids) as { n: number }
  ).n;
};
const footprint = (db: Db, ids: readonly string[]) =>
  Object.fromEntries(Object.keys(MOVE_COLUMNS).map((key) => [key, count(db, key, ids)]));
/** Every row of every table, for "nothing changed". */
const everything = (db: Db) =>
  Object.fromEntries(
    (
      db.sqlite
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map(({ name }) => [name, db.sqlite.query(`SELECT * FROM "${name}"`).all()]),
  );

/** The keys of the tickets the session is linked to. */
const tickets = (db: Db) =>
  (
    db.sqlite
      .query(
        `SELECT w.key AS key FROM session_work_items l JOIN work_items w ON w.id = l.work_item_id
         WHERE l.session_id = ? ORDER BY w.key`,
      )
      .all(SID) as { key: string }[]
  ).map((r) => r.key);

async function codeOf(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof MoveError) return error.code;
    throw error;
  }
}

/** A section of the project of the store's sessions. */
function section(db: Db, id: string): void {
  const project = db.sqlite.query('SELECT project_id AS id FROM sessions LIMIT 1').get() as {
    id: string;
  };
  plant(db, 'project_sections', { id, project_id: project.id, title: 'QA report', file: 'qa.md' });
}

/** A session with a card, a page, a record of every kind of table that names it, and secrets near it. */
async function seeded(c: Computer): Promise<string> {
  const { db, home, work } = at(c);
  store.ensureSession(db, SID, { cwd: work, name: 'Fix the footer' });
  store.setSession(db, SID, {
    ticket: 'PRJ-123',
    summary: 'The footer is fixed',
    prUrl: 'https://github.com/example/shop/pull/7',
  });
  section(db, 's-here');
  plant(db, 'session_sections', { session_id: SID, section_id: 's-here', summary: 'All clicked' });
  store.setPinned(db, SID, true);
  const row = createHosted(db, {
    title: 'Fix the footer',
    cwd: work,
    claudeSessionId: SID,
    state: 'sleeping',
    origin: 'new',
    startOptions: JSON.stringify({ permissionMode: 'bypassPermissions', effort: 'high' }),
  });
  // Items of another session first, so that the numbers differ between the stores.
  store.ensureSession(db, OTHER, { cwd: work });
  await store.addItem(db, OTHER, { kind: 'note', title: 'Another’s', body: 'stays' });
  const src = join(root, 'shot.txt');
  writeFileSync(src, 'what the session published\n');
  const first = await store.addItem(db, SID, { kind: 'file', title: 'Before', src });
  const second = await store.addItem(db, SID, { kind: 'note', title: 'After', body: 'done' });
  createRecord(db, SID, { kind: 'goal', text: 'A footer that stays down' }, 'agent');
  createRecord(
    db,
    SID,
    {
      kind: 'verification',
      text: 'It stays down',
      state: 'passed',
      method: 'browser',
      evidence: [second],
    },
    'agent',
  );
  createRecord(
    db,
    SID,
    { kind: 'question', text: 'Which one?', attachments: [{ kind: 'item', itemId: first }] },
    'agent',
  );
  db.sqlite.query('UPDATE sessions SET cover_item_id = ? WHERE id = ?').run(first, SID);
  const attachments = join(home, 'attachments', row.id);
  mkdirSync(attachments, { recursive: true });
  writeFileSync(join(attachments, '20260110-100000-abcdefgh.png'), 'a picture');
  createGroup(db, { projectKey: 'f:shop', name: 'Footers', sessions: [row.id] });
  createWake(db, {
    id: 'w-0000aaaa',
    action: 'wake',
    hostedId: row.id,
    sessionId: SID,
    at: Date.now() + 3_600_000,
    note: 'look at the build',
    chain: 0,
    payload: null,
  });

  // A row in every other table with a column that names it; those that stay hold a secret.
  db.sqlite.exec('PRAGMA foreign_keys = OFF');
  const tables = new Map<string, Record<string, SQLQueryBindings>>();
  for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
    const [table = '', column = ''] = key.split('.');
    if (rule.how === 'other' || count(db, key, [SID, row.id]) > 0) continue;
    if (key.startsWith('session_sends.from_')) continue;
    tables.set(table, { ...tables.get(table), [column]: isHosted(column) ? row.id : SID });
  }
  for (const [table, values] of tables) plant(db, table, values);
  // What hangs on its long-living memory, and another session's.
  const memory = db.sqlite.query('SELECT id FROM long_memories').get() as { id: string };
  plant(db, 'long_texts', { memory_id: memory.id, part: 'purpose', text: 'Keep the footer down' });
  plant(db, 'long_lessons', { id: 'l-own', memory_id: memory.id, rule: 'Look at it on a phone' });
  plant(db, 'long_lesson_versions', { lesson_id: 'l-own' });
  plant(db, 'long_texts', { memory_id: 'another', text: 'Not of this session' });
  plant(db, 'long_queue', { memory_id: memory.id, text: 'Fix the footer' });
  plant(db, 'long_events', { memory_id: memory.id, kind: 'nudge' });
  plant(db, 'long_days', { memory_id: memory.id, day: '2026-03-02', corrections: 2 });
  const sent = { session_id: OTHER, from_session_id: SID, from_hosted_id: row.id };
  plant(db, 'session_sends', { ...sent, text_hash: 'to another session' });
  db.sqlite.exec(`
    UPDATE vault_uses SET detail = '${SECRET}', entry_name = '${SECRET}';
    UPDATE device_actions SET path = '/api/${SECRET}';
    UPDATE computer_actions SET path = '/api/${SECRET}';
    UPDATE auto_accepts SET target = '${SECRET}';
    UPDATE composio_calls SET tool = '${SECRET}';
    UPDATE session_asks SET state = 'answered';
    UPDATE schedules SET kind = 'routine' WHERE id <> 'w-0000aaaa';
  `);
  db.sqlite.exec('PRAGMA foreign_keys = ON');
  plant(db, 'computers', { id: 'c-1', key_hash: SECRET });
  for (const [name, content] of [
    ['links.json', `{"c-1":"${SECRET}"}`],
    ['secrets.env', `KEY=${SECRET}`],
    ['connections.json', SECRET],
  ] as const) {
    writeFileSync(join(home, name), content);
  }
  return row.id;
}

const packed = (c: Computer): Promise<RecordsPack> => {
  rmSync(c.dir, { recursive: true, force: true });
  mkdirSync(c.dir);
  return packRecords({ db: c.db, home: c.home, sessionId: SID, dir: c.dir });
};

async function arrive(from: Computer, to: Computer, pack: RecordsPack, back = false) {
  at(to);
  const { db, home, work, aside } = to;
  const place = { db, home, dir: from.dir, pack, folder: work, branch: 'footer', aside, back };
  const arrival = await placeRecords(place);
  return { arrival, unpacked: await unpackRecords({ db, dir: from.dir, pack, arrival }) };
}

describe('every column that names a session', () => {
  test('has a word for a move, and no word is for a column that is gone', () => {
    const columns = Object.keys(SESSION_COLUMNS);
    expect(columns.filter((key) => !(key in MOVE_COLUMNS))).toEqual([]);
    expect(Object.keys(MOVE_COLUMNS).filter((key) => !columns.includes(key))).toEqual([]);
  });

  test('what a removal keeps for the Usage page is read again there; what it keeps as a record stays', () => {
    for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
      if (rule.how === 'keep') {
        expect([key, MOVE_COLUMNS[key]]).toEqual([
          key,
          /usage|activity/.test(rule.why) && !/record/.test(rule.why) ? 'again' : 'stays',
        ]);
      }
      if (rule.how === 'other') expect([key, MOVE_COLUMNS[key]]).toEqual([key, 'stays']);
    }
  });
});

describe('a session’s records', () => {
  let here: Computer;
  let there: Computer;
  let hosted: string;
  let pack: RecordsPack;
  let arrived: Awaited<ReturnType<typeof arrive>>;
  let empty: ReturnType<typeof everything>;

  beforeAll(async () => {
    here = computer('here');
    there = computer('there');
    hosted = await seeded(here);
    empty = everything(there.db);
  });

  test('are packed whole, change nothing here, and hold no secret, path of a store or process', async () => {
    const before = everything(here.db);
    pack = await packed(here);
    expect(everything(here.db)).toEqual(before);
    const text = readFileSync(join(here.dir, 'records.json'), 'utf8');
    expect(text).toContain('A footer that stays down');
    expect(text).not.toContain(SECRET);
    expect(readFileSync(join(here.dir, 'record-files.tar')).includes(SECRET)).toBe(false);
    expect(text).not.toContain(here.home);
    const { rows } = JSON.parse(text);
    const words = new Set(
      Object.entries(MOVE_COLUMNS).flatMap(([k, w]) => (w === 'goes' ? [k.split('.')[0]] : [])),
    );
    for (const own of [
      'sessions',
      'objects',
      'work_record_versions',
      'work_record_evidence',
      'long_texts',
      'long_queue',
      'long_events',
      'long_days',
      'long_lessons',
      'long_lesson_versions',
    ]) {
      words.add(own);
    }
    expect(rows.long_texts).toMatchObject([{ text: 'Keep the footer down' }]);
    expect(rows.long_queue).toMatchObject([{ text: 'Fix the footer' }]);
    expect(rows.long_days).toMatchObject([{ day: '2026-03-02', corrections: 2 }]);
    expect(Object.keys(rows).sort()).toEqual([...words].sort() as string[]);
    // A row in each: a table that goes and arrives empty would pass every other test here.
    for (const [table, held] of Object.entries(rows)) {
      expect([table, (held as unknown[]).length > 0]).toEqual([table, true]);
    }
  });

  test('arrive under the same ids, the items under new numbers with what names them', async () => {
    // A project's section of the same title is found there; the ticket is made.
    arrived = await arrive(here, there, pack);
    const { db, work, home } = there;
    const session = store.getSession(db, SID);
    expect(session).toMatchObject({ id: SID, name: 'Fix the footer', cwd: work, status: 'ended' });
    expect(session?.branch).toBe('footer');
    expect(session?.summary).toBe('The footer is fixed');
    expect(getHosted(db, hosted)).toMatchObject({
      claudeSessionId: SID,
      cwd: work,
      state: 'sleeping',
      sleptWhy: ARRIVING,
      pid: null,
    });
    const [was, now] = [store.sessionItems(here.db, SID), store.sessionItems(db, SID)];
    expect(now.map((i) => [i.title, i.kind, i.body])).toEqual(
      was.map((i) => [i.title, i.kind, i.body]),
    );
    expect(now.map((i) => i.id)).not.toEqual(was.map((i) => i.id));
    const numbers = new Map(arrived.unpacked.items);
    const [before, after] = [listRecords(here.db, SID), listRecords(db, SID)];
    expect(after.map((r) => [r.id, r.text])).toEqual(before.map((r) => [r.id, r.text]));
    expect(after.map((r) => r.evidence)).toEqual(
      before.map((r) => r.evidence.map((id) => numbers.get(id) ?? 0)),
    );
    const question = after.find((r) => r.kind === 'question');
    expect(question?.kind === 'question' && question.attachments?.[0]).toMatchObject({
      kind: 'item',
      item: { title: 'Before' },
    });
    const cover = (d: Db) =>
      d.sqlite.query('SELECT cover_item_id AS c FROM sessions WHERE id = ?').get(SID) as {
        c: number;
      };
    expect(cover(db).c).toBe(numbers.get(cover(here.db).c) ?? 0);
    const key = now.find((i) => i.title === 'Before')?.objectKey ?? '';
    expect(readFileSync(join(home, 'files', key), 'utf8')).toBe('what the session published\n');
    expect(existsSync(join(home, 'attachments', hosted, '20260110-100000-abcdefgh.png'))).toBe(
      true,
    );
    expect(tickets(db)).toEqual(['PRJ-123']);
    const group = groupMembership(db, [hosted]).get(hosted);
    expect(listGroups(db).find((g) => g.id === group)?.name).toBe('Footers');
  });

  test('leave behind what was done here; what is read from the transcript is not in them', () => {
    const [was, now] = [footprint(here.db, [SID, hosted]), footprint(there.db, [SID, hosted])];
    for (const [key, word] of Object.entries(MOVE_COLUMNS)) {
      // Its own versions go with their records, its wake-up with who asked for it.
      if (key === 'work_record_versions.session_id' || key === 'schedules.created_by_ref') continue;
      // A section goes only to a project that has it.
      if (key === 'session_sections.session_id') continue;
      if (word === 'goes') expect([key, now[key]]).toEqual([key, was[key]]);
      else expect([key, now[key]]).toEqual([key, 0]);
    }
    expect(arrived.unpacked.dropped).toEqual(['what it wrote in the section QA report']);
  });

  test('start options looser than the default there are not taken along; the effort is', () => {
    expect(arrived.unpacked.options).toEqual([
      {
        from: { permissionMode: 'bypassPermissions', effort: 'high' },
        to: { permissionMode: undefined, effort: 'high' },
        stricter: true,
      },
    ]);
    expect(getHosted(there.db, hosted)?.startOptions).toBe('{"effort":"high"}');
  });

  test('its wake-up waits until the session runs there', async () => {
    const wake = () =>
      there.db.sqlite.query('SELECT state, why FROM schedules WHERE id = ?').get('w-0000aaaa');
    expect(wake()).toEqual({ state: 'held', why: 'elsewhere' });
    await settleRecords(there.db, here.dir, pack);
    expect(wake()).toEqual({ state: 'active', why: null });
    expect(getHosted(there.db, hosted)?.sleptWhy).toBeNull();
  });

  test('are refused where the session is already, and where another session holds an id', async () => {
    expect(await codeOf(() => arrive(here, there, pack))).toBe('exists');
    const third = computer('third');
    createHosted(third.db, { cwd: '/x', claudeSessionId: OTHER, state: 'exited', origin: 'new' });
    third.db.sqlite.query('UPDATE hosted_sessions SET id = ?').run(hosted);
    expect(await codeOf(() => arrive(here, third, pack))).toBe('exists');
  });

  test('are undone: the store and the files are as they were, twice is once', async () => {
    await undoRecords(there.db, arrived.arrival);
    await undoRecords(there.db, arrived.arrival);
    const now = everything(there.db);
    // The ticket and the pull request stay, as a mention makes them; so does a folder's project.
    const known = ['work_items', 'pull_requests', 'work_item_pull_requests'];
    for (const table of [...known, 'projects', 'project_roots']) {
      delete now[table];
      delete empty[table];
    }
    expect(now).toEqual(empty);
    expect(existsSync(join(there.home, 'files', SID))).toBe(false);
    expect(existsSync(join(there.home, 'attachments', hosted))).toBe(false);
  });

  test('a failure in the middle leaves no row and no file', async () => {
    const { db, home, work, aside } = at(there);
    const before = everything(db);
    const arrival = await placeRecords({ db, home, dir: here.dir, pack, folder: work, aside });
    db.sqlite.exec(
      "CREATE TRIGGER no BEFORE INSERT ON chat_drafts BEGIN SELECT RAISE(ABORT, 'full'); END",
    );
    await expect(unpackRecords({ db, dir: here.dir, pack, arrival })).rejects.toThrow('full');
    db.sqlite.exec('DROP TRIGGER no');
    expect(everything(db)).toEqual(before);
    expect(existsSync(join(home, 'files', SID))).toBe(false);
  });

  test('moved back: the records that stayed are replaced, and an undo puts them back exactly', async () => {
    await arrive(here, there, pack);
    await settleRecords(there.db, here.dir, pack);
    at(here);
    expect(leaveRecords(here.db, SID)).toEqual({ wakeUpsCancelled: 1 });
    for (const [key, word] of Object.entries(MOVE_COLUMNS)) {
      if (word === 'again') expect([key, count(here.db, key, [SID, hosted])]).toEqual([key, 0]);
    }
    at(there);
    await store.addItem(there.db, SID, { kind: 'note', title: 'Made there', body: 'new' });
    store.setSession(there.db, SID, { summary: 'And the header' });
    const home = await packed(there);
    const before = everything(here.db);
    const stays = footprint(here.db, [SID, hosted]);
    const back = await arrive(there, here, home, true);
    expect(store.getSession(here.db, SID)?.summary).toBe('And the header');
    expect(store.sessionItems(here.db, SID).map((i) => i.title)).toEqual([
      'Before',
      'After',
      'Made there',
    ]);
    const now = footprint(here.db, [SID, hosted]);
    for (const [key, word] of Object.entries(MOVE_COLUMNS)) {
      if (word === 'stays' && key !== 'work_record_versions.session_id') {
        expect([key, now[key]]).toEqual([key, stays[key]]);
      }
    }
    await undoRecords(here.db, back.arrival);
    const undone = everything(here.db);
    const sorted = (all: ReturnType<typeof everything>) =>
      Object.fromEntries(
        Object.entries(all).map(([k, rows]) => [k, rows.map((r) => JSON.stringify(r)).sort()]),
      );
    expect(sorted(undone)).toEqual(sorted(before));
    expect(existsSync(join(here.home, 'attachments', hosted, '20260110-100000-abcdefgh.png'))).toBe(
      true,
    );
  });

  test('a routine that goes on in it is named, for the person to decide', () => {
    expect(routinesOf(here.db, SID)).toHaveLength(1);
    expect(routinesOf(there.db, SID)).toEqual([]);
  });

  test('another version, another session’s row or a file outside its folder is refused', async () => {
    const good = exportRecords(here.db, SID);
    const say = (change: (d: typeof good) => void) => {
      const copy = structuredClone(good);
      change(copy);
      return codeOf(() => checkDocument(copy, pack));
    };
    expect(await say(() => {})).toMatchObject({ sessionId: SID });
    expect(await say((d) => (d.version = 2))).toBe('version');
    expect(await say((d) => (d.rows.settings = [{ key: 'x' }]))).toBe('damaged');
    const change = (table: string, column: string, value: string) => (d: typeof good) => {
      const [row] = d.rows[table] ?? [];
      if (row) row[column] = value;
    };
    expect(await say(change('items', 'session_id', OTHER))).toBe('damaged');
    expect(await say(change('sessions', 'id', OTHER))).toBe('damaged');
    expect(await say(change('objects', 'key', `${SID}/../../vitrine.db`))).toBe('damaged');
    expect(await say(change('work_record_versions', 'record_id', 'another'))).toBe('damaged');
    expect(await say(change('long_texts', 'memory_id', 'another'))).toBe('damaged');
    expect(await say(change('long_lesson_versions', 'lesson_id', 'another'))).toBe('damaged');
  });
});

describe('what the other store has of its own', () => {
  test('a stricter mode of the session stays, other folders do not go, a section is found by its title', async () => {
    const [here, there] = [computer('here-2'), computer('there-2')];
    const hosted = await seeded(here);
    const startOptions = JSON.stringify({ permissionMode: 'plan', addDirs: ['/Users/me/lib'] });
    here.db.sqlite.query('UPDATE hosted_sessions SET start_options = ?').run(startOptions);
    const pack = await packed(here);
    setSettings(there.db, { startPermissionMode: 'manual' });
    at(there);
    store.ensureSession(there.db, OTHER, { cwd: there.work });
    section(there.db, 's-there');
    const { unpacked } = await arrive(here, there, pack);
    expect(unpacked.options[0]).toMatchObject({ to: { permissionMode: 'plan', addDirs: [] } });
    expect(getHosted(there.db, hosted)?.startOptions).toBe('{"permissionMode":"plan"}');
    expect(unpacked.dropped).toEqual([]);
    expect(there.db.sqlite.query('SELECT section_id, summary FROM session_sections').all()).toEqual(
      [{ section_id: 's-there', summary: 'All clicked' }],
    );
  });

  test('one through the Agent SDK stays so where such sessions are on, and is in a terminal elsewhere', async () => {
    const here = computer('here-sdk');
    const hosted = await seeded(here);
    here.db.sqlite.query("UPDATE hosted_sessions SET backing = 'chat'").run();
    const pack = await packed(here);
    const arrivesAs = async (name: string, sdkSessions: boolean) => {
      const there = computer(name);
      setSettings(there.db, { sdkSessions });
      await arrive(here, there, pack);
      return getHosted(there.db, hosted)?.backing;
    };
    expect(await arrivesAs('there-off', false)).toBe('terminal');
    expect(await arrivesAs('there-on', true)).toBe('chat');
  });
});
