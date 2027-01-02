// Search over what the sessions said and what Vitrine keeps: session names,
// summaries and tickets, first prompts, final reports, work items, items'
// titles and captions, notes and diagrams, attached text files (the first
// 64 KB) and work records.
//
// The New session dialog's Resume list keeps documents of its own in the same index, under keys
// starting `resume:` (kind `resume`): what Claude Code's own files say of every session it could
// resume, the board's or not (src/core/resume-search.ts). Search on the board leaves them out.
//
// This module is the only one that knows how: SQLite FTS5 in a database file
// of its own next to the store (a cache, rebuilt when its version changes,
// never migrated, safe to delete), with a plain substring search when this
// SQLite lacks FTS5. A Postgres store would implement SearchEngine with a
// tsvector column instead. The index is brought up to date on each search
// (at most every couple of seconds): every source row is fingerprinted, and
// only documents whose fingerprint changed are written again; a text file is
// read only when its item is new.
import { Database } from 'bun:sqlite';
import { closeSync, openSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isNull } from 'drizzle-orm';
import type { RecordKind, SearchHit, SearchKind } from '../shared/types.ts';
import { type Db, dataVersion } from './db.ts';
import { givenTitles } from './given-titles.ts';
import * as t from './schema.ts';
import { objectPath } from './store.ts';

/** Bump when documents change shape: the index is rebuilt. */
const SEARCH_VERSION = 2;
export const FILE_BYTES = 64 << 10;
const BODY_CHARS = 100_000;
const SYNC_EVERY_MS = 2000;
export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 100;

export interface SearchOptions {
  kind?: SearchKind;
  limit?: number;
}

/** The kind, and key prefix, of the documents the Resume list keeps in the index. */
export const RESUME_KIND = 'resume';
const RESUME_PREFIX = `${RESUME_KIND}:`;

/** A document another part of Vitrine writes into the index itself (the Resume list's). */
export interface OwnDoc {
  /** Starts with `resume:`. */
  key: string;
  sessionId: string;
  /** What the text is (its source); kept with it, never searched. */
  heading: string;
  body: string;
  at: number | null;
}

/** One document a match found, with where in it. */
export interface DocMatch {
  key: string;
  kind: string;
  sessionId: string | null;
  heading: string | null;
  /** The words were found in its title. */
  inTitle: boolean;
  /** Lower is better. */
  rank: number;
  /**
   * The text around the words found, when asked for, as written (line breaks kept, up to 64
   * words, an ellipsis where it is cut); the words marked by `highlights`.
   */
  snippet: string | null;
  highlights: [number, number][];
}

export interface SearchEngine {
  readonly engine: 'fts5' | 'like';
  /** Brings the index up to date; returns how many documents were written and removed. */
  sync(force?: boolean): { written: number; removed: number };
  search(query: string, options?: SearchOptions): SearchHit[];
  /** Writes the Resume list's documents that changed and removes those it no longer has. */
  syncOwn(docs: readonly OwnDoc[]): { written: number; removed: number };
  /**
   * The documents of some kinds an FTS5 query matches (`match`, see resumeQuery), every one, or
   * only those with the keys given; with snippets when asked.
   */
  matchDocs(
    match: string,
    options: { kinds: readonly string[]; keys?: readonly string[]; snippets?: boolean },
  ): DocMatch[];
  close(): void;
}

interface Doc {
  key: string;
  kind: SearchKind;
  sessionId: string | null;
  itemId: number | null;
  recordId: string | null;
  /** A work record's kind: said beside its words, never searched. */
  recordKind: RecordKind | null;
  workItemId: string | null;
  /** Shown with the hit. */
  title: string | null;
  /** Whether the title is searched too (not for a session's prompt, report or an item's file, whose titles live elsewhere). */
  titled: boolean;
  at: number | null;
  fingerprint: string;
  body: () => string;
}

const hash = (text: string) => Bun.hash(text).toString(36);

/** The first bytes of a stored text file, as text. */
function readHead(key: string): string {
  const path = objectPath(key);
  if (!path) return '';
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return '';
  }
  try {
    const buffer = Buffer.alloc(FILE_BYTES);
    const n = readSync(fd, buffer, 0, FILE_BYTES, 0);
    const head = buffer.subarray(0, n);
    return head.includes(0) ? '' : head.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** The words in a record's own fields (why, how, what was rejected), beside its line of text. */
function fieldWords(data: string | null): string {
  const parts: string[] = [];
  if (data) {
    try {
      const value: unknown = JSON.parse(data);
      const walk = (v: unknown) => {
        if (typeof v === 'string') parts.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
      };
      walk(value);
    } catch {}
  }
  return parts.join('\n');
}

/** Every document the sources hold now, with a fingerprint of its text. */
function collect(db: Db): Doc[] {
  const docs: Doc[] = [];
  const plain = (
    d: Omit<
      Doc,
      | 'fingerprint'
      | 'body'
      | 'titled'
      | 'sessionId'
      | 'itemId'
      | 'recordId'
      | 'recordKind'
      | 'workItemId'
    > &
      Partial<
        Pick<Doc, 'titled' | 'sessionId' | 'itemId' | 'recordId' | 'recordKind' | 'workItemId'>
      >,
    body: string,
  ) => {
    const text = body.length > BODY_CHARS ? body.slice(0, BODY_CHARS) : body;
    docs.push({
      sessionId: null,
      itemId: null,
      recordId: null,
      recordKind: null,
      workItemId: null,
      titled: true,
      ...d,
      fingerprint: hash(`${d.title ?? ''}\0${text}`),
      body: () => text,
    });
  };
  const names = new Map<string, string | null>();
  // Named as every page names it (src/shared/session-title.ts); Claude's title stays findable.
  const given = givenTitles(db);
  for (const s of db
    .select({
      id: t.sessions.id,
      name: t.sessions.name,
      summary: t.sessions.summary,
      ticket: t.sessions.ticket,
      project: t.sessions.project,
      branch: t.sessions.branch,
      updatedAt: t.sessions.updatedAt,
    })
    .from(t.sessions)
    .all()) {
    const own = given.get(s.id);
    const title = own ?? s.name ?? s.project ?? s.id.slice(0, 8);
    names.set(s.id, title);
    const body = [own ? s.name : null, s.summary, s.ticket, s.project, s.branch]
      .filter(Boolean)
      .join('\n');
    plain(
      { key: `session:${s.id}`, kind: 'session', sessionId: s.id, title, at: s.updatedAt },
      body,
    );
  }
  for (const a of db
    .select({
      sessionId: t.activity.sessionId,
      firstPrompt: t.activity.firstPrompt,
      firstPromptAt: t.activity.firstPromptAt,
      report: t.activity.report,
      reportAt: t.activity.reportAt,
    })
    .from(t.activity)
    .all()) {
    const base = { sessionId: a.sessionId, title: names.get(a.sessionId) ?? null, titled: false };
    if (a.firstPrompt) {
      plain(
        { ...base, key: `prompt:${a.sessionId}`, kind: 'prompt', at: a.firstPromptAt },
        a.firstPrompt,
      );
    }
    if (a.report) {
      plain({ ...base, key: `report:${a.sessionId}`, kind: 'report', at: a.reportAt }, a.report);
    }
  }
  for (const w of db.select().from(t.workItems).all()) {
    const title = [w.key, w.title].filter(Boolean).join(' ');
    plain(
      { key: `workItem:${w.id}`, kind: 'workItem', workItemId: w.id, title, at: w.updatedAt },
      [w.type, w.state, w.scope].filter(Boolean).join('\n'),
    );
  }
  for (const i of db
    .select({
      id: t.items.id,
      sessionId: t.items.sessionId,
      kind: t.items.kind,
      title: t.items.title,
      caption: t.items.caption,
      body: t.items.body,
      objectKey: t.items.objectKey,
      createdAt: t.items.createdAt,
    })
    .from(t.items)
    .where(isNull(t.items.trashedAt))
    .all()) {
    const base = { sessionId: i.sessionId, itemId: i.id, title: i.title, at: i.createdAt };
    const kind: SearchKind = i.kind === 'note' ? 'note' : 'item';
    plain(
      { ...base, key: `${kind}:${i.id}`, kind },
      [i.caption, i.body].filter(Boolean).join('\n'),
    );
    if (i.kind === 'text' && i.objectKey) {
      const objectKey = i.objectKey;
      docs.push({
        ...base,
        key: `file:${i.id}`,
        kind: 'file',
        recordId: null,
        recordKind: null,
        workItemId: null,
        titled: false,
        // Stored objects never change: the key is the fingerprint.
        fingerprint: hash(`${i.title ?? ''}\0${objectKey}`),
        body: () => readHead(objectKey),
      });
    }
  }
  for (const r of db.select().from(t.workRecords).all()) {
    plain(
      {
        key: `record:${r.id}`,
        kind: 'record',
        sessionId: r.sessionId,
        recordId: r.id,
        recordKind: r.kind as RecordKind,
        title: r.text,
        at: r.updatedAt,
      },
      fieldWords(r.data),
    );
  }
  return docs;
}

// ---------------------------------------------------------------- the index

const MARK_OPEN = '\uE000';
const MARK_CLOSE = '\uE001';

/**
 * Text with match markers into plain text and the ranges that matched; its whitespace collapsed
 * unless it is kept as written (`asWritten`).
 */
export function unmark(
  marked: string,
  asWritten = false,
): { snippet: string; highlights: [number, number][] } {
  let snippet = '';
  const highlights: [number, number][] = [];
  let open = -1;
  for (const ch of marked) {
    if (ch === MARK_OPEN) open = snippet.length;
    else if (ch === MARK_CLOSE) {
      if (open >= 0 && snippet.length > open) highlights.push([open, snippet.length]);
      open = -1;
    } else snippet += ch;
  }
  if (asWritten) return { snippet, highlights };
  return { snippet: snippet.replace(/\s+/g, ' '), highlights: normalise(snippet, highlights) };
}

/** Ranges kept right after whitespace runs collapse. */
function normalise(text: string, ranges: [number, number][]): [number, number][] {
  const map: number[] = [];
  let out = 0;
  let space = false;
  for (let i = 0; i <= text.length; i++) {
    map[i] = out;
    const ch = text[i];
    if (ch === undefined) break;
    const ws = /\s/.test(ch);
    if (!(ws && space)) out++;
    space = ws;
  }
  return ranges.map(([a, b]) => [map[a] ?? 0, map[b] ?? out]);
}

/** The person's words as an FTS5 query: every word must appear, the last one as a prefix. */
export function ftsQuery(query: string): string | null {
  const terms = query
    .split(/\s+/)
    .map((term) => term.replace(/"/g, ''))
    .filter((term) => /[\p{L}\p{N}]/u.test(term))
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((term, i) => `"${term}"${i === terms.length - 1 ? '*' : ''}`).join(' ');
}

const KINDS = new Set<string>([
  'session',
  'prompt',
  'report',
  'workItem',
  'item',
  'note',
  'file',
  'record',
]);

interface DocRow {
  id: number;
  key: string;
  kind: string;
  session_id: string | null;
  item_id: number | null;
  record_id: string | null;
  record_kind: string | null;
  work_item_id: string | null;
  heading: string | null;
  title: string | null;
  body: string;
  at: number | null;
  fp: string;
}

function toHit(row: DocRow, score: number, marked: string, titleMarked: string | null): SearchHit {
  const inTitle = titleMarked?.includes(MARK_OPEN) ?? false;
  const body = unmark(marked);
  const shown = body.highlights.length === 0 && inTitle && titleMarked ? unmark(titleMarked) : body;
  return {
    kind: (KINDS.has(row.kind) ? row.kind : 'item') as SearchKind,
    sessionId: row.session_id,
    itemId: row.item_id,
    recordId: row.record_id,
    recordKind: row.record_kind as RecordKind | null,
    workItemId: row.work_item_id,
    title: row.heading,
    snippet: shown.snippet,
    highlights: shown.highlights,
    inTitle,
    score,
    at: row.at,
  };
}

function hasFts5(sqlite: Database): boolean {
  try {
    sqlite.exec('CREATE VIRTUAL TABLE temp.fts5_probe USING fts5(x); DROP TABLE temp.fts5_probe;');
    return true;
  } catch {
    return false;
  }
}

class SqliteSearch implements SearchEngine {
  readonly engine: 'fts5' | 'like';
  readonly #db: Db;
  readonly #index: Database;
  #syncedAt = 0;
  #version = -1;

  constructor(db: Db, path: string, fts5: boolean) {
    this.#db = db;
    this.#index = new Database(path, { create: true });
    this.#index.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.engine = fts5 && hasFts5(this.#index) ? 'fts5' : 'like';
    this.#prepare();
  }

  #prepare(): void {
    const sqlite = this.#index;
    const version = (sqlite.query('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    const wanted = SEARCH_VERSION * 10 + (this.engine === 'fts5' ? 1 : 0);
    if (version === wanted) return;
    sqlite.exec(`
      DROP TRIGGER IF EXISTS docs_ai; DROP TRIGGER IF EXISTS docs_ad;
      DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS docs;
      CREATE TABLE docs (
        id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, session_id TEXT,
        item_id INTEGER, record_id TEXT, record_kind TEXT, work_item_id TEXT, heading TEXT,
        title TEXT, body TEXT NOT NULL, at INTEGER, fp TEXT NOT NULL);`);
    if (this.engine === 'fts5') {
      sqlite.exec(`
        CREATE VIRTUAL TABLE fts USING fts5(title, body, content='docs', content_rowid='id',
          tokenize="unicode61 remove_diacritics 2");
        CREATE TRIGGER docs_ai AFTER INSERT ON docs BEGIN
          INSERT INTO fts(rowid, title, body) VALUES (new.id, new.title, new.body); END;
        CREATE TRIGGER docs_ad AFTER DELETE ON docs BEGIN
          INSERT INTO fts(fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body); END;`);
    }
    sqlite.exec(`PRAGMA user_version = ${wanted}`);
  }

  sync(force = false): { written: number; removed: number } {
    const version = dataVersion(this.#db);
    if (!force && version === this.#version && Date.now() - this.#syncedAt < SYNC_EVERY_MS) {
      return { written: 0, removed: 0 };
    }
    const docs = collect(this.#db);
    const have = new Map(
      (this.#index.query('SELECT key, fp FROM docs').all() as { key: string; fp: string }[]).map(
        (r) => [r.key, r.fp],
      ),
    );
    const wanted = new Set(docs.map((d) => d.key));
    let written = 0;
    let removed = 0;
    const drop = this.#index.query('DELETE FROM docs WHERE key = ?');
    const insert = this.#index.query(
      `INSERT INTO docs (key, kind, session_id, item_id, record_id, record_kind, work_item_id,
         heading, title, body, at, fp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#index.transaction(() => {
      for (const d of docs) {
        if (have.get(d.key) === d.fingerprint) continue;
        drop.run(d.key);
        const body = d.body();
        const title = d.titled ? d.title : null;
        insert.run(
          d.key,
          d.kind,
          d.sessionId,
          d.itemId,
          d.recordId,
          d.recordKind,
          d.workItemId,
          d.title,
          title,
          body,
          d.at,
          d.fingerprint,
        );
        written++;
      }
      for (const key of have.keys()) {
        if (wanted.has(key) || key.startsWith(RESUME_PREFIX)) continue;
        drop.run(key);
        removed++;
      }
    })();
    this.#version = version;
    this.#syncedAt = Date.now();
    return { written, removed };
  }

  search(query: string, { kind, limit = DEFAULT_LIMIT }: SearchOptions = {}): SearchHit[] {
    this.sync();
    const n = Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
    const byKind = kind ? 'AND d.kind = ?' : `AND d.kind != '${RESUME_KIND}'`;
    const params = kind ? [kind] : [];
    if (this.engine === 'fts5') {
      const match = ftsQuery(query);
      if (!match) return [];
      const rows = this.#index
        .query(
          `SELECT d.*, bm25(fts, 5.0, 1.0) AS rank,
             snippet(fts, 1, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 24) AS marked,
             highlight(fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}') AS title_marked
           FROM fts JOIN docs d ON d.id = fts.rowid
           WHERE fts MATCH ? ${byKind} ORDER BY rank LIMIT ?`,
        )
        .all(match, ...params, n) as (DocRow & {
        rank: number;
        marked: string;
        title_marked: string | null;
      })[];
      return rows.map((r) => toHit(r, -r.rank, r.marked, r.title_marked));
    }
    const words = query.trim();
    if (!words) return [];
    const like = `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.#index
      .query(
        `SELECT d.* FROM docs d WHERE (d.title LIKE ? ESCAPE '\\' OR d.body LIKE ? ESCAPE '\\') ${byKind}
         ORDER BY d.at DESC LIMIT ?`,
      )
      .all(like, like, ...params, n) as DocRow[];
    const lower = words.toLowerCase();
    return rows.map((r) => {
      const inBody = r.body.toLowerCase().indexOf(lower);
      const source = inBody >= 0 ? r.body : (r.title ?? '');
      const at = Math.max(0, inBody >= 0 ? inBody : (r.title ?? '').toLowerCase().indexOf(lower));
      const from = Math.max(0, at - 80);
      const piece = `${from > 0 ? '…' : ''}${source.slice(from, at)}${MARK_OPEN}${source.slice(at, at + words.length)}${MARK_CLOSE}${source.slice(at + words.length, at + words.length + 120)}`;
      return toHit(r, 0, piece, inBody < 0 ? `${MARK_OPEN}${r.title ?? ''}${MARK_CLOSE}` : null);
    });
  }

  syncOwn(docs: readonly OwnDoc[]): { written: number; removed: number } {
    const have = new Map(
      (
        this.#index.query('SELECT key, fp FROM docs WHERE kind = ?').all(RESUME_KIND) as {
          key: string;
          fp: string;
        }[]
      ).map((r) => [r.key, r.fp]),
    );
    const wanted = new Set<string>();
    let written = 0;
    let removed = 0;
    const drop = this.#index.query('DELETE FROM docs WHERE key = ?');
    const insert = this.#index.query(
      `INSERT INTO docs (key, kind, session_id, heading, title, body, at, fp)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
    );
    this.#index.transaction(() => {
      for (const d of docs) {
        if (!d.key.startsWith(RESUME_PREFIX)) continue;
        wanted.add(d.key);
        const body = d.body.length > BODY_CHARS ? d.body.slice(0, BODY_CHARS) : d.body;
        const fp = hash(`${d.heading}\0${body}`);
        if (have.get(d.key) === fp) continue;
        drop.run(d.key);
        insert.run(d.key, RESUME_KIND, d.sessionId, d.heading, body, d.at, fp);
        written++;
      }
      for (const key of have.keys()) {
        if (wanted.has(key)) continue;
        drop.run(key);
        removed++;
      }
    })();
    return { written, removed };
  }

  matchDocs(
    match: string,
    {
      kinds,
      keys,
      snippets = false,
    }: { kinds: readonly string[]; keys?: readonly string[]; snippets?: boolean },
  ): DocMatch[] {
    if (kinds.length === 0 || (keys && keys.length === 0)) return [];
    const inKinds = `d.kind IN (${kinds.map(() => '?').join(', ')})`;
    const inKeys = keys ? `AND d.key IN (${keys.map(() => '?').join(', ')})` : '';
    const params = [...kinds, ...(keys ?? [])];
    if (this.engine === 'fts5') {
      const rows = this.#index
        .query(
          `SELECT d.key, d.kind, d.session_id, d.heading, bm25(fts, 5.0, 1.0) AS rank,
             highlight(fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}') AS title_marked
             ${snippets ? `, snippet(fts, 1, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 64) AS marked` : ''}
           FROM fts JOIN docs d ON d.id = fts.rowid
           WHERE fts MATCH ? AND ${inKinds} ${inKeys} ORDER BY rank LIMIT 5000`,
        )
        .all(match, ...params) as {
        key: string;
        kind: string;
        session_id: string | null;
        heading: string | null;
        rank: number;
        title_marked: string | null;
        marked?: string;
      }[];
      return rows.map((r) => {
        const shown = r.marked === undefined ? null : unmark(r.marked, true);
        return {
          key: r.key,
          kind: r.kind,
          sessionId: r.session_id,
          heading: r.heading,
          inTitle: r.title_marked?.includes(MARK_OPEN) ?? false,
          rank: r.rank,
          snippet: shown?.snippet ?? null,
          highlights: shown?.highlights ?? [],
        };
      });
    }
    // Without FTS5: each phrase of the query (its quotes and prefix star dropped) as a substring.
    const phrases = [...match.matchAll(/"((?:[^"]|"")*)"/g)].map((m) =>
      (m[1] ?? '').replace(/""/g, '"').toLowerCase(),
    );
    const any = / OR /.test(match);
    const rows = this.#index
      .query(
        `SELECT d.key, d.kind, d.session_id, d.heading, d.title, d.body FROM docs d
          WHERE ${inKinds} ${inKeys}`,
      )
      .all(...params) as {
      key: string;
      kind: string;
      session_id: string | null;
      heading: string | null;
      title: string | null;
      body: string;
    }[];
    const found: DocMatch[] = [];
    for (const r of rows) {
      const title = (r.title ?? '').toLowerCase();
      const body = r.body.toLowerCase();
      const hit = (p: string) => title.includes(p) || body.includes(p);
      if (phrases.length === 0 || !(any ? phrases.some(hit) : phrases.every(hit))) continue;
      const first = phrases.find((p) => body.includes(p));
      let snippet: string | null = null;
      let highlights: [number, number][] = [];
      if (snippets && first) {
        const at = body.indexOf(first);
        const from = Math.max(0, at - 200);
        const to = at + first.length + 200;
        const lead = from > 0 ? '…' : '';
        snippet = `${lead}${r.body.slice(from, to)}${to < r.body.length ? '…' : ''}`;
        const start = lead.length + (at - from);
        highlights = [[start, start + first.length]];
      }
      found.push({
        key: r.key,
        kind: r.kind,
        sessionId: r.session_id,
        heading: r.heading,
        inTitle: phrases.some((p) => title.includes(p)),
        rank: 0,
        snippet,
        highlights,
      });
    }
    return found;
  }

  close(): void {
    this.#index.close();
  }
}

const engines = new WeakMap<Db, SearchEngine>();

/** Where the index lives: next to the store, or in memory for an in-memory store. */
export function indexPath(db: Db): string {
  const file = db.sqlite.filename;
  return !file || file === ':memory:' ? ':memory:' : join(dirname(file), 'search.db');
}

/** A search engine over a store, its index at `path`; `fts5: false` forces the plain search. */
export function createSearch(db: Db, path: string, { fts5 = true } = {}): SearchEngine {
  return new SqliteSearch(db, path, fts5);
}

/** The search engine for a store, opened once. */
export function searchEngine(db: Db): SearchEngine {
  let engine = engines.get(db);
  if (!engine) {
    engine = createSearch(db, indexPath(db));
    engines.set(db, engine);
  }
  return engine;
}
