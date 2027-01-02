// Vitrine's own records of a session, as a move between two computers carries them: the rows that
// go as one JSON document with a version, and the files of its page and of its prompts as one
// archive. Every column that names a session has a word here for a move, as it has a rule for a
// removal (SESSION_COLUMNS in src/core/removal.ts), and a test fails for one without: a table goes,
// is read again there, or stays because of its word, not because somebody remembered it.
//
// There the rows arrive in one transaction, marked `arriving` until the session runs. Ids are kept.
// Items are numbered per store, so they get new numbers and what names them (evidence, the cover, a
// question's attachments) is pointed at those. What belongs to the store and not to the session (a
// ticket, a pull request, a project's section, a group) is found there by what it is, or made.
//
// No vault entry, token, login or connection is in the document: only the tables below are read.
import type { SQLQueryBindings } from 'bun:sqlite';
import { writeFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import {
  readStartOptions,
  remoteStartRefusal,
  startDefaults,
  startOptionsRecord,
} from '../../shared/start-options.ts';
import type { HostedStartOptions } from '../../shared/types.ts';
import { atomic, type Db, SCHEMA_VERSION } from '../db.ts';
import { forgetKeptUsage } from '../history.ts';
import { HOST } from '../paths.ts';
import { liftRemovedSession, workItemRemoved } from '../removed.ts';
import { cancelEntry, OPEN_STATES } from '../schedule-store.ts';
import * as t from '../schema.ts';
import { createGroup, listGroups, setMembers } from '../session-groups.ts';
import { getSettings } from '../settings.ts';
import { waitMoved } from '../wake-when.ts';
import {
  linkSessionPullRequest,
  linkSessionWorkItem,
  syncSession,
  upsertPullRequest,
  upsertWorkItem,
} from '../work.ts';
import {
  checkId,
  checkPart,
  insidePath,
  MoveError,
  type Part,
  packTree,
  partOf,
  present,
  readJson,
  relocate,
  type TreeSource,
  unpackTree,
} from './parts.ts';

// ------------------------------------------------------------------ the words

/**
 * What a move does with the rows a column finds: they go along; they are read again there from the
 * transcript, and dropped here once the session has arrived; they stay, a record of what was done
 * here; or the person is asked.
 */
export type MoveWord = 'goes' | 'again' | 'stays' | 'asked';

/** The word for every column of SESSION_COLUMNS; tests/move-records.test.ts fails without one. */
export const MOVE_COLUMNS: Readonly<Record<string, MoveWord>> = {
  // Read from its transcripts, usage and time too: adding the computers up counts nothing twice.
  'transcripts.session_id': 'again',
  'activity.session_id': 'again',
  'activity_reports.session_id': 'again',
  'activity_tasks.session_id': 'again',
  'activity_decisions.session_id': 'again',
  'activity_events.session_id': 'again',
  'activity_skills.session_id': 'again',
  'activity_files.session_id': 'again',
  'activity_refs.session_id': 'again',
  'activity_usage.session_id': 'again',
  'activity_days.session_id': 'again',
  'usage_history.session_id': 'again',
  'usage_agents.session_id': 'again',
  'usage_flags.session_id': 'again',
  'lineage_reads.session_id': 'again',
  // The session itself: its record, its card, its page, its place in the person's lists.
  'hosted_sessions.claude_session_id': 'goes',
  'session_work_items.session_id': 'goes',
  'session_pull_requests.session_id': 'goes',
  'work_records.session_id': 'goes',
  'items.session_id': 'goes',
  'session_sections.session_id': 'goes',
  'session_group_members.hosted_id': 'goes',
  'session_links.session_id': 'goes',
  'session_asks.session_id': 'goes',
  'session_sends.session_id': 'goes',
  'session_sends.hosted_id': 'goes',
  'read_marks.hosted_id': 'goes',
  'chat_drafts.hosted_id': 'goes',
  // A long-living session's memory, its texts and lessons with it (OWN_MEMORY).
  'long_memories.session_id': 'goes',
  'long_memories.hosted_id': 'goes',
  // Its wake-ups that are still to come; one that was, and any other entry, stays.
  'schedules.session_id': 'goes',
  // A version it wrote on another session's record stays with that record; its own records' go.
  'work_record_versions.session_id': 'stays',
  // What it sent to a session of this computer stays with that one.
  'session_sends.from_session_id': 'stays',
  'session_sends.from_hosted_id': 'stays',
  // Notices given here, and what was sent to other sessions' pages.
  'notifications.session_id': 'stays',
  'notifications.from_session_id': 'stays',
  // A team is of this computer's sessions: the one that moves leaves it (leaveTeam, on arrival there).
  'team_members.hosted_id': 'stays',
  'teams.made_by_hosted_id': 'stays',
  'team_messages.to_hosted_id': 'stays',
  'team_messages.from_hosted_id': 'stays',
  // Each computer has a map of its own.
  'map_places.hosted_id': 'stays',
  // Comments name versions of files kept on this computer (reviews/).
  'reviews.session_id': 'stays',
  // Given to the session by now: its ticket goes along with its own row.
  'start_tickets.hosted_id': 'stays',
  // What was done on this computer.
  'compact_reminders.session_id': 'stays',
  'compact_requests.session_id': 'stays',
  'auto_accepts.session_id': 'stays',
  'auto_accepts.hosted_id': 'stays',
  'auto_accept_changes.session_id': 'stays',
  // What was refused here: another computer has its own permissions, guards and logins.
  'blockers.session_id': 'stays',
  'blockers.hosted_id': 'stays',
  'blocked_events.session_id': 'stays',
  'blocked_events.hosted_id': 'stays',
  'blocked_reads.session_id': 'stays',
  'auto_accept_changes.hosted_id': 'stays',
  // Accepting prompts by itself is allowed for one computer: there the person allows it anew.
  'auto_accept_switches.hosted_id': 'stays',
  'schedules.created_by_ref': 'stays',
  'schedule_runs.session_id': 'stays',
  'schedule_runs.hosted_id': 'stays',
  'routine_runs.session_id': 'stays',
  'routine_runs.hosted_id': 'stays',
  'routines.created_by_ref': 'stays',
  'vault_uses.session_id': 'stays',
  'vault_uses.hosted_id': 'stays',
  'composio_calls.session_id': 'stays',
  'composio_calls.hosted_id': 'stays',
  'device_actions.session_id': 'stays',
  'computer_actions.session_id': 'stays',
  // What it had the desktop app do here, what it was let do on this computer, and where it started
  // here: none of it says anything of the other one.
  'system_requests.session_id': 'stays',
  'system_rules.session_id': 'stays',
  'session_starts.session_id': 'stays',
  // Each of the two computers writes its own.
  'moves.session_id': 'stays',
  // The master of this computer's, and what it did.
  'master_actions.session_id': 'stays',
  'master_actions.hosted_id': 'stays',
  'master_sends.session_id': 'stays',
  'master_sends.hosted_id': 'stays',
  'master_watches.hosted_id': 'stays',
  'master_digests.session_id': 'stays',
  'master_digests.hosted_id': 'stays',
  'master_events.hosted_id': 'stays',
  // The person's own, with a link to it that leads to the signpost.
  'reminders.link_session_id': 'stays',
  'reminders.link_hosted_id': 'stays',
  'reminders.created_by_ref': 'stays',
  'suggestions.session_id': 'stays',
  'suggestions.hosted_id': 'stays',
  // Not a board session's id.
  'composio_sessions.session_id': 'stays',
  'helper_conversations.claude_session_id': 'stays',
  'master_conversations.claude_session_id': 'stays',
  'improve_runs.claude_session_id': 'stays',
  // A routine that goes on in this session: along with it, or paused (routinesOf).
  'routines.continue_hosted_id': 'asked',
};

/** The tables with a column of this word, each with those columns. */
function tablesOf(word: MoveWord): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [key, own] of Object.entries(MOVE_COLUMNS)) {
    if (own !== word) continue;
    const [table = '', column = ''] = key.split('.');
    found.set(table, [...(found.get(table) ?? []), column]);
  }
  return found;
}

// ------------------------------------------------------------------ the document

type Value = string | number | null;
export type Row = Record<string, Value>;

export const RECORDS_FORMAT = 'vitrine-session';
export const RECORDS_VERSION = 1;

export interface RecordsDocument {
  format: typeof RECORDS_FORMAT;
  version: number;
  /** The migrations the store had: for the words of a refusal only, a newer store's rows are read. */
  schema: number;
  sessionId: string;
  hosted: string[];
  exportedAt: number;
  /** The rows by table, a column named as the store names it. */
  rows: Record<string, Row[]>;
  /** What the rows name by ids that mean nothing elsewhere: by what they are. */
  workItems: Row[];
  pullRequests: Row[];
  sections: { id: string; title: string }[];
  /** The group each of its records is in, by name: a group is a project's of one computer. */
  groups: { hostedId: string; name: string }[];
}

/** What is of a running process, or of this computer, and is no part of the session. */
const CLEARED: Readonly<Record<string, readonly string[]>> = {
  sessions: ['pid', 'process_started_at', 'waiting_for', 'host', 'project_id'],
  hosted_sessions: ['pid', 'exit_code', 'last_attached_at', 'restart_resumed_at', 'cut_busy'],
  session_asks: ['runner_pid'],
  // A routine's and a project's ids mean nothing there.
  long_memories: ['routine_id'],
  long_lessons: ['project_id'],
};

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

interface Ids {
  session: string;
  hosted: readonly string[];
}

/** `a IN (...) OR b IN (...)` for the columns that hold its ids. */
function holds(columns: readonly string[], ids: Ids): { text: string; params: SQLQueryBindings[] } {
  const of = (column: string) => (column.endsWith('hosted_id') ? ids.hosted : [ids.session]);
  return {
    text: columns.map((c) => `${c} IN (${marks(of(c))})`).join(' OR ') || '0',
    params: columns.flatMap((c) => [...of(c)]),
  };
}

const WAKE_UPS = (hosted: readonly string[]) =>
  `((target_kind = 'hosted' AND target_id IN (${marks(hosted)})) OR (kind = 'wake' AND session_id = ?))`;

/** Which rows of a table that goes are the session's; `open`: only what still has to happen. */
function rowsThatGo(table: string, columns: readonly string[], ids: Ids, open: boolean) {
  if (table === 'schedules') {
    const states = open ? ` AND state IN (${marks(OPEN_STATES)})` : '';
    return {
      text: WAKE_UPS(ids.hosted) + states,
      params: [...ids.hosted, ids.session, ...(open ? OPEN_STATES : [])],
    };
  }
  const where = holds(columns, ids);
  // One that is being answered is a running process here.
  if (table === 'session_asks' && open) where.text = `(${where.text}) AND state <> 'running'`;
  return where;
}

const OWN_OBJECTS = `instr(key, '/') > 0 AND substr(key, 1, instr(key, '/') - 1) = ?`;
const OWN_RECORDS = 'record_id IN (SELECT id FROM work_records WHERE session_id = ?)';

/** What hangs on a long-living session's memory by its id, children of children last. */
const MEMORY_TABLES = [
  'long_texts',
  'long_queue',
  'long_events',
  'long_days',
  'long_lessons',
  'long_lesson_versions',
] as const;
type MemoryTable = (typeof MEMORY_TABLES)[number];

/** Which rows of such a table are the session's. */
function ofMemory(table: MemoryTable, ids: Ids): { text: string; params: SQLQueryBindings[] } {
  const { text, params } = holds(['session_id', 'hosted_id'], ids);
  const own = `memory_id IN (SELECT id FROM long_memories WHERE ${text})`;
  return {
    text:
      table === 'long_lesson_versions'
        ? `lesson_id IN (SELECT id FROM long_lessons WHERE ${own})`
        : own,
    params,
  };
}

const read = (db: Db, table: string, where: string, params: SQLQueryBindings[]): Row[] =>
  db.sqlite.query(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`).all(...params) as Row[];

const hostedOf = (db: Db, sessionId: string): string[] =>
  (
    db.sqlite
      .query('SELECT id FROM hosted_sessions WHERE claude_session_id = ? ORDER BY rowid')
      .all(sessionId) as { id: string }[]
  ).map((r) => r.id);

/**
 * The session's rows that go, as one document. `exact`: as they stand, every id and number of this
 * store and what has already happened included: what an undo puts back (never sent anywhere).
 */
export function exportRecords(
  db: Db,
  sessionId: string,
  { exact = false, now = Date.now() }: { exact?: boolean; now?: number } = {},
): RecordsDocument {
  const ids: Ids = { session: checkId(sessionId), hosted: hostedOf(db, sessionId) };
  const rows: Record<string, Row[]> = {
    sessions: read(db, 'sessions', 'id = ?', [sessionId]),
    objects: read(db, 'objects', OWN_OBJECTS, [sessionId]),
    work_record_versions: read(db, 'work_record_versions', OWN_RECORDS, [sessionId]),
    work_record_evidence: read(db, 'work_record_evidence', OWN_RECORDS, [sessionId]),
  };
  if (rows.sessions?.length === 0) {
    throw new MoveError('no-conversation', `no session ${sessionId} in Vitrine here`);
  }
  for (const [table, columns] of tablesOf('goes')) {
    const { text, params } = rowsThatGo(table, columns, ids, !exact);
    rows[table] = read(db, table, text, params);
  }
  // Named only when there is one: a computer that does not know long-living sessions yet still takes
  // every other session.
  if (rows.long_memories?.length === 0) delete rows.long_memories;
  else {
    for (const table of MEMORY_TABLES) {
      const { text, params } = ofMemory(table, ids);
      rows[table] = read(db, table, text, params);
    }
  }
  const named = (table: string, column: string): Row[] => {
    const wanted = [...new Set((rows[table] ?? []).map((r) => r[column] ?? null))];
    const from = { work_item_id: 'work_items', pull_request_id: 'pull_requests' }[column];
    return read(db, from ?? 'project_sections', `id IN (${marks(wanted)})`, wanted);
  };
  const groups = new Map(listGroups(db).map((g) => [g.id, g]));
  const document: RecordsDocument = {
    format: RECORDS_FORMAT,
    version: RECORDS_VERSION,
    schema: SCHEMA_VERSION,
    sessionId,
    hosted: [...ids.hosted],
    exportedAt: now,
    rows,
    workItems: named('session_work_items', 'work_item_id'),
    pullRequests: named('session_pull_requests', 'pull_request_id'),
    sections: named('session_sections', 'section_id').map((s) => ({
      id: String(s.id),
      title: String(s.title),
    })),
    groups: (rows.session_group_members ?? []).map((m) => ({
      hostedId: String(m.hosted_id),
      name: groups.get(String(m.group_id))?.name ?? '',
    })),
  };
  if (exact) return document;
  for (const [table, columns] of Object.entries(CLEARED)) {
    for (const row of rows[table] ?? []) for (const c of columns) if (c in row) row[c] = null;
  }
  return document;
}

/** Routines of this computer that go on in the session: along with it, or paused, as asked. */
export function routinesOf(db: Db, sessionId: string): { id: string; name: string }[] {
  const [columns] = [...tablesOf('asked').values()];
  const ids = { session: sessionId, hosted: hostedOf(db, sessionId) };
  const { text, params } = holds(columns ?? [], ids);
  return db.sqlite
    .query(`SELECT id, name FROM routines WHERE deleted_at IS NULL AND (${text}) ORDER BY name`)
    .all(...params) as { id: string; name: string }[];
}

// ------------------------------------------------------------------ pack

export const RECORDS_PART = 'records.json';
export const RECORD_FILES_PART = 'record-files.tar';

export interface RecordsPack {
  sessionId: string;
  hosted: string[];
  document: Part;
  /** The files of its page and of its prompts; null when it has none. */
  files: Part | null;
}

/** The folders of the data folder that are the session's own, by their name in the archive. */
const foldersOf = (home: string, ids: Ids): TreeSource[] => [
  { from: join(home, 'files', ids.session), as: 'files' },
  ...ids.hosted.map((id) => ({ from: join(home, 'attachments', id), as: `attachments/${id}` })),
];

/** Packs the session's records and their files into `dir`. `home`: this Vitrine's data folder. */
export async function packRecords({
  db,
  home,
  sessionId,
  dir,
}: {
  db: Db;
  home: string;
  sessionId: string;
  dir: string;
}): Promise<RecordsPack> {
  const document = exportRecords(db, sessionId);
  writeFileSync(join(dir, RECORDS_PART), JSON.stringify(document), { flag: 'wx', mode: 0o600 });
  const ids = { session: sessionId, hosted: document.hosted };
  const sources = foldersOf(home, ids).filter((s) => present(s.from));
  const files = sources.length > 0 ? await packTree(dir, RECORD_FILES_PART, sources) : null;
  return {
    sessionId,
    hosted: document.hosted,
    document: await partOf(dir, RECORDS_PART),
    files: files?.part ?? null,
  };
}

/** The document as it arrived: its version, and that it speaks of its own session alone. */
export function checkDocument(document: RecordsDocument, pack: RecordsPack): RecordsDocument {
  const bad = (what: string) => new MoveError('damaged', `the session’s records: ${what}`);
  if (document?.format !== RECORDS_FORMAT) throw bad('not such a document');
  if (document.version !== RECORDS_VERSION) {
    throw new MoveError(
      'version',
      'The other computer’s Vitrine writes a session’s records in a way this one does not know: update this one',
    );
  }
  const session = checkId(document.sessionId);
  const hosted = document.hosted.map(checkId);
  if (session !== pack.sessionId || hosted.join() !== pack.hosted.join()) throw bad('of another');
  const allowed = new Map([
    ...tablesOf('goes'),
    ['sessions', ['id']],
    ['objects', []],
    ['work_record_versions', []],
    ['work_record_evidence', []],
    ...MEMORY_TABLES.map((table) => [table, []]),
  ] as [string, string[]][]);
  const idsOf = (table: string) =>
    new Set<Value | undefined>((document.rows[table] ?? []).map((r) => r.id));
  const own = idsOf('work_records');
  const memories = idsOf('long_memories');
  const lessons = idsOf('long_lessons');
  for (const [table, rows] of Object.entries(document.rows)) {
    const columns = allowed.get(table);
    if (!columns) throw bad(`rows of ${table}`);
    for (const row of rows) {
      const named = columns.map((c) => row[c]).filter((v) => v !== null && v !== '');
      const ours = named.every((v) => v === session || hosted.includes(String(v)));
      if (!ours) throw bad(`a row of ${table} is another session’s`);
      if ('record_id' in row && !own.has(row.record_id)) throw bad(`a row of ${table}`);
      if ('memory_id' in row && !memories.has(row.memory_id)) throw bad(`a row of ${table}`);
      if ('lesson_id' in row && !lessons.has(row.lesson_id)) throw bad(`a row of ${table}`);
      const keys = ['key', 'object_key', 'poster_key', 'thumb_key'];
      for (const key of table === 'objects' || table === 'items' ? keys : []) {
        const value = row[key] ?? null;
        if (value !== null && !(insidePath(value) && value.startsWith(`${session}/`))) {
          throw bad(`a file outside its folder: ${value}`);
        }
      }
    }
  }
  return document;
}

// ------------------------------------------------------------------ where they go there

/** Where a session's records go there, written down before anything is done. */
export interface RecordsArrival {
  sessionId: string;
  hosted: string[];
  /** The session's folder there, and the branch its work is on. */
  folder: string;
  branch: string | null;
  /** The records this store had of it (a session that moves back), in a file; null: none. */
  before: string | null;
  /** Its folders of files, and where what lies there now goes. */
  files: { as: string; to: string; before: string | null }[];
  /** When this store removed the session for good, if it did: it is one again. */
  removedAt: number | null;
  /** The names of its groups, and when this was written: an undo takes away one made for it. */
  groups: string[];
  at: number;
}

/**
 * Works out where packed records go in this store. `exists` when it has the session already,
 * unless it comes back (`back`): then the rows it has are written to a file of `aside` first, and
 * replaced. Changes nothing but that file.
 */
export async function placeRecords({
  db,
  home,
  dir,
  pack,
  folder,
  branch = null,
  aside,
  back = false,
  now = Date.now(),
}: {
  db: Db;
  home: string;
  dir: string;
  pack: RecordsPack;
  folder: string;
  branch?: string | null;
  aside: string;
  back?: boolean;
  now?: number;
}): Promise<RecordsArrival> {
  const document = checkDocument(
    readJson<RecordsDocument>(await checkPart(dir, pack.document)),
    pack,
  );
  const ids: Ids = { session: document.sessionId, hosted: document.hosted };
  const known = db
    .select({ id: t.sessions.id })
    .from(t.sessions)
    .where(eq(t.sessions.id, ids.session))
    .get();
  const taken = db.sqlite
    .query(
      `SELECT id FROM hosted_sessions
       WHERE id IN (${marks(ids.hosted)}) AND claude_session_id IS NOT ?`,
    )
    .get(...ids.hosted, ids.session);
  if (taken || (known && !back)) {
    throw new MoveError('exists', `Vitrine has the session ${ids.session} there already`);
  }
  const files = foldersOf(home, ids).map(({ from, as }) => ({
    as,
    to: from,
    before: present(from) ? join(aside, as) : null,
  }));
  let before: string | null = null;
  if (known) {
    before = join(aside, 'records-before.json');
    await mkdir(aside, { recursive: true, mode: 0o700 });
    const old = exportRecords(db, ids.session, { exact: true });
    writeFileSync(before, JSON.stringify(old), { mode: 0o600 });
  }
  const removedAt =
    db
      .select({ at: t.removedSessions.removedAt })
      .from(t.removedSessions)
      .where(eq(t.removedSessions.id, ids.session))
      .get()?.at ?? null;
  return {
    sessionId: ids.session,
    hosted: [...ids.hosted],
    folder,
    branch,
    before,
    files,
    removedAt,
    groups: document.groups.map((g) => g.name),
    at: now,
  };
}

// ------------------------------------------------------------------ unpack

/** The mark of a session whose move is not over, in its record's sleep reason. */
export const ARRIVING = 'arriving';

export interface RecordsUnpacked {
  /** Each item's number here for the one it had. */
  items: [from: number, to: number][];
  /** What it starts with there, and whether that is stricter than it was here. */
  options: { from: HostedStartOptions; to: HostedStartOptions; stricter: boolean }[];
  /** What had nothing to go to there, in words. */
  dropped: string[];
}

/** The columns this store's table has: a newer store's others are left out. */
const columnsOf = (db: Db, table: string): Set<string> =>
  new Set(
    (db.sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  );

/** Inserts rows as they are; `over`: one with the same id is written over. Answers the row's id. */
function put(db: Db, table: string, rows: readonly Row[], over = false): number[] {
  const known = columnsOf(db, table);
  return rows.map((row) => {
    const names = Object.keys(row).filter((name) => known.has(name));
    const set = names.filter((name) => name !== 'id').map((name) => `${name} = excluded.${name}`);
    const done = db.sqlite
      .query(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${marks(names)})
         ${over ? `ON CONFLICT(id) DO UPDATE SET ${set.join(', ')}` : ''}`,
      )
      .run(...names.map((name) => row[name] ?? null));
    return Number(done.lastInsertRowid);
  });
}

/** Rows that are written over rather than taken away: others point at them, or the daemon reads them. */
const OVER = new Set(['sessions', 'hosted_sessions', 'schedules']);

/** Takes away the rows of the tables that go, those of OVER left. */
function clearGone(db: Db, ids: Ids): void {
  const run = (sql: string, ...params: SQLQueryBindings[]) => db.sqlite.query(sql).run(...params);
  run('UPDATE sessions SET cover_item_id = NULL WHERE id = ?', ids.session);
  run(`DELETE FROM work_record_evidence WHERE ${OWN_RECORDS}`, ids.session);
  run(`DELETE FROM work_record_versions WHERE ${OWN_RECORDS}`, ids.session);
  run(`DELETE FROM objects WHERE ${OWN_OBJECTS}`, ids.session);
  for (const table of [...MEMORY_TABLES].reverse()) {
    const { text, params } = ofMemory(table, ids);
    run(`DELETE FROM ${table} WHERE ${text}`, ...params);
  }
  for (const [table, columns] of tablesOf('goes')) {
    if (OVER.has(table)) continue;
    const { text, params } = holds(columns, ids);
    run(`DELETE FROM ${table} WHERE ${text}`, ...params);
  }
}

/** The numbers of items a record's JSON names (a question's attachments), pointed at the new ones. */
function renumber(json: Value | undefined, numbers: ReadonlyMap<number, number>): string | null {
  if (typeof json !== 'string') return null;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== 'object') return value;
    const from = value as Record<string, unknown>;
    const out = Object.fromEntries(Object.entries(from).map(([k, v]) => [k, walk(v)]));
    const to = from.kind === 'item' ? numbers.get(Number(from.itemId)) : undefined;
    return to === undefined ? out : { ...out, itemId: to };
  };
  try {
    return JSON.stringify(walk(JSON.parse(json)));
  } catch {
    return json;
  }
}

/** The options as this store lets a session from another computer start: never looser than its own. */
function optionsHere(
  record: Value | undefined,
  defaults: HostedStartOptions,
): RecordsUnpacked['options'][number] {
  const from = readStartOptions(typeof record === 'string' ? record : null);
  const to: HostedStartOptions = { ...from };
  const { permissionMode } = from;
  if (remoteStartRefusal({ permissionMode }, defaults)) to.permissionMode = defaults.permissionMode;
  const allowed = new Set(defaults.addDirs ?? []);
  if (from.addDirs) to.addDirs = from.addDirs.filter((folder) => allowed.has(folder));
  return { from, to, stricter: startOptionsRecord(from) !== startOptionsRecord(to) };
}

/** The rows of a document put into this store, inside the caller's transaction. */
function importRows(
  db: Db,
  document: RecordsDocument,
  arrival: RecordsArrival,
  now: number,
): RecordsUnpacked {
  const { sessionId, hosted } = document;
  const ids: Ids = { session: sessionId, hosted };
  const dropped: string[] = [];
  const of = (table: string): Row[] => document.rows[table] ?? [];
  const settings = getSettings(db);
  const defaults = startDefaults(settings);
  liftRemovedSession(db, sessionId, null);
  if (arrival.before) clearGone(db, ids);

  const [session] = of('sessions');
  if (!session) throw new MoveError('damaged', 'the session’s records name no session');
  put(
    db,
    'sessions',
    [
      {
        ...session,
        cwd: arrival.folder,
        branch: arrival.branch ?? session.branch ?? null,
        host: HOST,
        status: 'ended',
        project: null,
        project_id: null,
        cover_item_id: null,
        updated_at: now,
      },
    ],
    true,
  );
  const options: RecordsUnpacked['options'] = [];
  const last = db.sqlite.query('SELECT max(position) AS at FROM hosted_sessions').get() as {
    at: number | null;
  };
  let position = last.at ?? -1;
  for (const row of of('hosted_sessions')) {
    const own = optionsHere(row.start_options, defaults);
    options.push(own);
    put(
      db,
      'hosted_sessions',
      [
        {
          ...row,
          cwd: arrival.folder,
          backing: settings.sdkSessions ? (row.backing ?? 'terminal') : 'terminal',
          state: 'sleeping',
          position: ++position,
          slept_at: now,
          slept_why: ARRIVING,
          start_options: startOptionsRecord(own.to),
          updated_at: now,
        },
      ],
      true,
    );
  }

  put(db, 'objects', of('objects'));
  const numbers = new Map<number, number>();
  for (const { id, ...row } of of('items')) {
    const [to = 0] = put(db, 'items', [row]);
    numbers.set(Number(id), to);
  }
  const cover = numbers.get(Number(session.cover_item_id));
  if (cover !== undefined) {
    db.update(t.sessions).set({ coverItemId: cover }).where(eq(t.sessions.id, sessionId)).run();
  }
  const withData = (rows: Row[]) =>
    rows.map((row) => ({ ...row, data: renumber(row.data, numbers) }));
  put(db, 'work_records', withData(of('work_records')));
  const here = (id: Value | undefined): Value =>
    typeof id === 'string' &&
    db.select({ id: t.sessions.id }).from(t.sessions).where(eq(t.sessions.id, id)).get()
      ? id
      : null;
  put(
    db,
    'work_record_versions',
    withData(of('work_record_versions')).map((row) => ({
      ...row,
      session_id: here((row as Row).session_id),
    })),
  );
  put(
    db,
    'work_record_evidence',
    of('work_record_evidence').flatMap((row) => {
      const to = numbers.get(Number(row.item_id));
      return to === undefined ? [] : [{ ...row, item_id: to }];
    }),
  );
  // They wait until the session runs here (settleRecords).
  put(
    db,
    'schedules',
    of('schedules').map((row) => {
      const { condition } = row;
      const over = waitMoved({ condition: typeof condition === 'string' ? condition : null }, now);
      return {
        ...row,
        state: 'held',
        why: 'elsewhere',
        updated_at: now,
        ...(over && { condition: over.condition, next_at: over.at, rule: String(over.at) }),
      };
    }),
    true,
  );
  for (const table of [
    'session_links',
    'session_asks',
    'session_sends',
    'read_marks',
    'chat_drafts',
    'long_memories',
    ...MEMORY_TABLES,
  ]) {
    put(db, table, of(table));
  }

  // Its folder says which project it is of here; then what is found by its name or address.
  syncSession(db, sessionId);
  linkWork(db, document, dropped);
  const placed = db.select().from(t.sessions).where(eq(t.sessions.id, sessionId)).get();
  const sections = placed?.projectId
    ? db
        .select({ id: t.projectSections.id, title: t.projectSections.title })
        .from(t.projectSections)
        .where(
          and(
            eq(t.projectSections.projectId, placed.projectId),
            isNull(t.projectSections.removedAt),
          ),
        )
        .all()
    : [];
  for (const row of of('session_sections')) {
    const title = document.sections.find((s) => s.id === row.section_id)?.title ?? '';
    const to = sections.find((s) => s.title.trim().toLowerCase() === title.trim().toLowerCase());
    if (to) put(db, 'session_sections', [{ ...row, section_id: to.id }]);
    else if (row.summary || row.na || row.steps)
      dropped.push(`what it wrote in the section ${title}`);
  }
  const key = placed?.projectId
    ? `p:${placed.projectId}`
    : `f:${arrival.folder.split('/').filter(Boolean).at(-1) ?? arrival.folder}`;
  for (const { hostedId, name } of document.groups) {
    if (name) joinGroup(db, key, hostedId, name, now);
  }
  return { items: [...numbers], options, dropped };
}

/** Its links to tickets and pull requests, each found here by its address or made. */
function linkWork(db: Db, document: RecordsDocument, dropped: string[]): void {
  const { sessionId } = document;
  const text = (value: Value | undefined) => (typeof value === 'string' ? value : null);
  for (const link of document.rows.session_work_items ?? []) {
    const item = document.workItems.find((w) => w.id === link.work_item_id);
    const [ref, tracker, key] = [text(item?.ref), text(item?.tracker), text(item?.key)];
    if (!item || !ref || !tracker || !key) continue;
    if (workItemRemoved(db, ref)) {
      dropped.push(`its link to ${key}, which was removed there`);
      continue;
    }
    const row = upsertWorkItem(db, {
      ref,
      tracker: tracker as Parameters<typeof upsertWorkItem>[1]['tracker'],
      host: text(item.host),
      scope: text(item.scope),
      key,
      number: typeof item.number === 'number' ? item.number : null,
      url: text(item.url),
    });
    // What the provider says of it there wins; until it is read there, this computer's word.
    if (row.title === null && row.fetchedAt === null) {
      const { title, state, state_category, type } = item;
      db.update(t.workItems)
        .set({
          title: text(title),
          state: text(state),
          stateCategory: text(state_category),
          type: text(type),
        })
        .where(eq(t.workItems.id, row.id))
        .run();
    }
    const source = (text(link.source) ?? 'session') as Parameters<typeof linkSessionWorkItem>[3];
    linkSessionWorkItem(db, sessionId, row.id, source, link.main === 1);
  }
  for (const link of document.rows.session_pull_requests ?? []) {
    const pull = document.pullRequests.find((p) => p.id === link.pull_request_id);
    const [host, repoPath, url] = [text(pull?.host), text(pull?.repo_path), text(pull?.url)];
    if (!pull || !host || !repoPath || !url || typeof pull.number !== 'number') continue;
    const forge = pull.forge as Parameters<typeof upsertPullRequest>[1]['forge'];
    const address = { forge, host, repoPath, number: pull.number, url };
    const row = upsertPullRequest(db, address, text(pull.title));
    const source = (text(link.source) ?? 'session') as Parameters<typeof linkSessionPullRequest>[3];
    linkSessionPullRequest(db, sessionId, row.id, source, {
      main: link.main === 1,
      created: link.created === 1,
    });
  }
}

/** Puts a hosted session into the project's group of this name, made when it is not there. */
function joinGroup(db: Db, projectKey: string, hostedId: string, name: string, now: number): void {
  const found = listGroups(db).find((g) => g.projectKey === projectKey && g.name === name);
  if (found) setMembers(db, [hostedId], found.id, now);
  else createGroup(db, { projectKey, name, sessions: [hostedId] }, now);
}

/**
 * Puts packed records where `arrival` says: the files first, then every row in one transaction,
 * the session marked `arriving`. A failure leaves the store and the files as they were.
 */
export async function unpackRecords({
  db,
  dir,
  pack,
  arrival,
  now = Date.now(),
}: {
  db: Db;
  dir: string;
  pack: RecordsPack;
  arrival: RecordsArrival;
  now?: number;
}): Promise<RecordsUnpacked> {
  const document = checkDocument(
    readJson<RecordsDocument>(await checkPart(dir, pack.document)),
    pack,
  );
  const archive = pack.files ? await checkPart(dir, pack.files) : null;
  try {
    for (const { to, before } of arrival.files) {
      if (!before) continue;
      await mkdir(dirname(before), { recursive: true, mode: 0o700 });
      await relocate(to, before);
    }
    if (archive) {
      for (const { as, to } of arrival.files) {
        const under = `${as}/`;
        await mkdir(dirname(to), { recursive: true });
        await unpackTree(archive, to, (path) =>
          path.startsWith(under) ? path.slice(under.length) : null,
        );
      }
    }
    return atomic(db, () => importRows(db, document, arrival, now));
  } catch (error) {
    await undoFiles(arrival);
    throw error;
  }
}

async function undoFiles(arrival: RecordsArrival): Promise<void> {
  for (const { to, before } of arrival.files) {
    // Not put aside yet, or put back already: what is there is the old one.
    if (before && !present(before)) continue;
    await rm(to, { recursive: true, force: true });
    if (before) await relocate(before, to);
  }
}

/** Takes away what was read here from the session's transcripts, its usage with its days. */
function forgetRead(db: Db, ids: Ids): void {
  forgetKeptUsage(db, ids.session);
  for (const [table, columns] of tablesOf('again')) {
    const { text, params } = holds(columns, ids);
    db.sqlite.query(`DELETE FROM ${table} WHERE ${text}`).run(...params);
  }
}

/**
 * Takes arrived records out again: the rows and files that came go, and what this store had of the
 * session before is put back as it was. Done twice it does nothing more.
 */
export async function undoRecords(db: Db, arrival: RecordsArrival): Promise<void> {
  const ids: Ids = { session: arrival.sessionId, hosted: arrival.hosted };
  const old = arrival.before ? readJson<RecordsDocument>(arrival.before) : null;
  const dropGroups = () =>
    db.sqlite
      .query(
        `DELETE FROM session_groups WHERE created_at >= ? AND name IN (${marks(arrival.groups)})
         AND id NOT IN (SELECT group_id FROM session_group_members)
         AND id NOT IN (SELECT parent_id FROM session_groups WHERE parent_id IS NOT NULL)`,
      )
      .run(arrival.at, ...arrival.groups);
  atomic(db, () => {
    if (old) {
      clearGone(db, ids);
      const [session] = old.rows.sessions ?? [];
      const evidence = old.rows.work_record_evidence ?? [];
      const first = ['hosted_sessions', 'objects', 'items', 'work_records', 'work_record_versions'];
      if (session) put(db, 'sessions', [{ ...session, cover_item_id: null }], true);
      const rest = [...tablesOf('goes').keys()].filter((table) => !first.includes(table));
      for (const table of [...first, ...rest]) {
        put(db, table, old.rows[table] ?? [], OVER.has(table));
      }
      put(db, 'work_record_evidence', evidence);
      for (const table of MEMORY_TABLES) put(db, table, old.rows[table] ?? []);
      if (session) put(db, 'sessions', [session], true);
      dropGroups();
      return;
    }
    const known = db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(eq(t.sessions.id, ids.session))
      .get();
    if (!known) return;
    forgetRead(db, ids);
    clearGone(db, ids);
    const run = (sql: string, ...params: SQLQueryBindings[]) => db.sqlite.query(sql).run(...params);
    run(`DELETE FROM schedules WHERE ${WAKE_UPS(ids.hosted)}`, ...ids.hosted, ids.session);
    run('DELETE FROM hosted_sessions WHERE claude_session_id = ?', ids.session);
    run('DELETE FROM sessions WHERE id = ?', ids.session);
    dropGroups();
    if (arrival.removedAt !== null) {
      db.insert(t.removedSessions)
        .values({ id: ids.session, removedAt: arrival.removedAt })
        .onConflictDoNothing()
        .run();
    }
  });
  await undoFiles(arrival);
}

/** The session runs here: its mark goes, and its wake-ups are what they were. */
export async function settleRecords(db: Db, dir: string, pack: RecordsPack): Promise<void> {
  const document = readJson<RecordsDocument>(await checkPart(dir, pack.document));
  atomic(db, () => {
    db.update(t.hostedSessions)
      .set({ sleptWhy: null })
      .where(
        and(
          eq(t.hostedSessions.claudeSessionId, document.sessionId),
          eq(t.hostedSessions.sleptWhy, ARRIVING),
        ),
      )
      .run();
    for (const { id, state, why } of document.rows.schedules ?? []) {
      db.sqlite
        .query(
          `UPDATE schedules SET state = ?, why = ?
           WHERE id = ? AND state = 'held' AND why = 'elsewhere'`,
        )
        .run(state ?? 'active', why ?? null, id ?? null);
    }
  });
}

/**
 * What the computer a session has left does once it has arrived: its own copy of the wake-ups is
 * cancelled and what was read from the transcript goes, usage too, so the two computers added up
 * count nothing twice. The transcript stays, so whoever calls this writes the signpost with it, in
 * one transaction: an importer that does not know of the move would read it all again.
 */
export function leaveRecords(
  db: Db,
  sessionId: string,
  now = Date.now(),
): { wakeUpsCancelled: number } {
  return atomic(db, () => {
    const ids: Ids = { session: sessionId, hosted: hostedOf(db, sessionId) };
    const { text, params } = rowsThatGo('schedules', [], ids, true);
    const open = read(db, 'schedules', text, params);
    const cancelled = open.filter((row) =>
      cancelEntry(db, String(row.id), 'vitrine', 'moved', now),
    );
    forgetRead(db, ids);
    return { wakeUpsCancelled: cancelled.length };
  });
}
