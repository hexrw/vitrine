import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, newId, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import {
  createSearch,
  FILE_BYTES,
  ftsQuery,
  indexPath,
  type SearchEngine,
  searchEngine,
  unmark,
} from '../src/core/search.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { SearchHit, SearchResponse } from '../src/shared/types.ts';
import { jsonl, lines } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-search-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const SHOP = '/Users/me/Work/shop';
const CART = 'aaaaaaaa-5555-4000-8000-000000000001';
const BLOG = 'bbbbbbbb-5555-4000-8000-000000000002';
const REPORT = `I moved the checkout to a single rounding step. ${'Padding words. '.repeat(20)}The migration runs on deploy.`;

const C = lines({ sessionId: CART, cwd: SHOP });
const CART_LINES = [
  C.typed(0, 'Fix the cart totals at the café checkout'),
  C.said(1, 'm1', REPORT),
  C.turn(2, 1000),
];

let db: Db;
let app: ReturnType<typeof createApp>;
let engine: SearchEngine;
let noteId = 0;
let fileId = 0;
let bigId = 0;

beforeAll(async () => {
  db = open();
  const dir = join(CLAUDE, 'projects', encodeCwd(SHOP));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${CART}.jsonl`), jsonl(CART_LINES));
  store.ensureSession(db, CART, { cwd: SHOP, name: 'SHOP-42 rounding' });
  store.ensureSession(db, BLOG, { cwd: '/Users/me/Work/blog', name: 'Blog post about otters' });
  store.setSession(db, BLOG, { summary: 'A post on river otters and their habits' });
  indexSession(db, CART, SHOP);
  noteId = await store.addItem(db, CART, {
    kind: 'note',
    title: 'Tax note',
    body: 'VAT is added before rounding',
  });
  await store.addItem(db, CART, {
    kind: 'link',
    title: 'Staging',
    caption: 'The pelican deploy',
    url: 'https://x.example',
  });
  const files = join(HOME, 'in');
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, 'log.txt'), 'step 1\nthe zeppelin message appears here\n');
  fileId = await store.addItem(db, CART, {
    kind: 'text',
    title: 'Server log',
    src: join(files, 'log.txt'),
  });
  writeFileSync(join(files, 'big.txt'), `${'a'.repeat(FILE_BYTES + 100)}\nquokka\n`);
  bigId = await store.addItem(db, CART, {
    kind: 'text',
    title: 'Big log',
    src: join(files, 'big.txt'),
  });
  const now = Date.now();
  db.insert(t.workRecords)
    .values({
      id: newId(),
      sessionId: CART,
      kind: 'decision',
      state: 'made',
      text: 'Round once at checkout',
      data: JSON.stringify({
        why: 'avoids the penny drift',
        rejected: [{ option: 'per line', why: 'drift' }],
      }),
      position: 1,
      createdBy: 'agent',
      updatedBy: 'agent',
      createdAt: now,
      updatedAt: now,
    })
    .run();
  engine = searchEngine(db);
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});

afterAll(() => {
  engine.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const kinds = (hits: SearchHit[]) => hits.map((h) => h.kind).sort();
const marked = (h: SearchHit) => h.highlights.map(([a, b]) => h.snippet.slice(a, b));

describe('full-text search', () => {
  test('uses FTS5 in a file of its own next to the store', () => {
    expect(engine.engine).toBe('fts5');
    expect(indexPath(db)).toBe(join(HOME, 'search.db'));
    engine.sync(true);
    expect(existsSync(join(HOME, 'search.db'))).toBe(true);
  });

  test('finds every kind of place, each hit saying where it lives', () => {
    expect(kinds(engine.search('rounding'))).toEqual(['note', 'report', 'session']);
    const report = engine.search('migration').find((h) => h.kind === 'report')!;
    expect(report).toMatchObject({ sessionId: CART, title: 'SHOP-42 rounding', inTitle: false });
    expect(marked(report)).toEqual(['migration']);
    expect(engine.search('otters')[0]).toMatchObject({ kind: 'session', sessionId: BLOG });
    expect(engine.search('pelican')[0]).toMatchObject({ kind: 'item', title: 'Staging' });
    expect(engine.search('zeppelin')[0]).toMatchObject({ kind: 'file', itemId: fileId });
    expect(engine.search('VAT')[0]).toMatchObject({ kind: 'note', itemId: noteId });
  });

  test('a work record is named by its own words, its kind beside them and never searched', () => {
    const [byField] = engine.search('penny drift');
    expect(byField).toMatchObject({
      kind: 'record',
      recordKind: 'decision',
      title: 'Round once at checkout',
      inTitle: false,
    });
    expect(new Set(marked(byField!))).toEqual(new Set(['penny', 'drift']));
    // Found by its words: they are shown once, marked.
    const byWords = engine.search('round once').find((h) => h.kind === 'record')!;
    expect(byWords).toMatchObject({ inTitle: true, snippet: 'Round once at checkout' });
    expect(engine.search('decision')).toEqual([]);
    // Anything else says no record's kind.
    expect(engine.search('zeppelin')[0]?.recordKind).toBeNull();
  });

  test('work item keys, prefixes, accents; every word must match', () => {
    const key = engine.search('SHOP-42');
    expect(kinds(key)).toContain('workItem');
    expect(key.find((h) => h.kind === 'workItem')).toMatchObject({
      title: 'SHOP-42',
      inTitle: true,
    });
    expect(engine.search('migra').length).toBeGreaterThan(0);
    expect(engine.search('cafe')[0]).toMatchObject({ kind: 'prompt' });
    expect(engine.search('otters checkout')).toEqual([]);
    expect(engine.search('"   ')).toEqual([]);
    expect(engine.search('rounding', { kind: 'note' }).map((h) => h.kind)).toEqual(['note']);
  });

  test('a text file is read up to the cap', () => {
    expect(engine.search('quokka')).toEqual([]);
    expect(engine.search('Big log')[0]).toMatchObject({ itemId: bigId, inTitle: true });
  });

  test('keeps up incrementally: renamed, trashed, unchanged', () => {
    expect(engine.sync(true)).toEqual({ written: 0, removed: 0 });
    store.setSession(db, BLOG, { name: 'Notes on beavers' });
    store.trashItem(db, noteId);
    expect(engine.sync(true)).toEqual({ written: 1, removed: 1 });
    expect(engine.search('beavers')[0]).toMatchObject({ sessionId: BLOG, inTitle: true });
    expect(engine.search('VAT')).toEqual([]);
  });
});

describe('the plain fallback', () => {
  test('substring search when FTS5 is missing', () => {
    const plain = createSearch(db, join(HOME, 'plain.db'), { fts5: false });
    expect(plain.engine).toBe('like');
    const hits = plain.search('zeppelin');
    expect(hits[0]).toMatchObject({ kind: 'file', itemId: fileId });
    expect(marked(hits[0]!)).toEqual(['zeppelin']);
    expect(plain.search('100%')).toEqual([]);
    plain.close();
  });
});

describe('helpers', () => {
  test('queries are quoted words, the last one a prefix', () => {
    expect(ftsQuery('SHOP-42 cart')).toBe('"SHOP-42" "cart"*');
    expect(ftsQuery('say "hi" -- ')).toBe('"say" "hi"*');
    expect(ftsQuery(' -- ')).toBeNull();
  });

  test('match markers become plain text and ranges', () => {
    expect(unmark('a big   cart')).toEqual({ snippet: 'a big cart', highlights: [[2, 5]] });
  });
});

describe('GET /api/search', () => {
  test('answers ranked hits; an empty query finds nothing; a bad kind is a 400', async () => {
    const res = await app.request(`/api/search?q=${encodeURIComponent('beavers')}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as SearchResponse;
    expect(body).toMatchObject({ query: 'beavers', engine: 'fts5' });
    expect(body.hits[0]?.sessionId).toBe(BLOG);
    const empty = (await (await app.request('/api/search?q=')).json()) as SearchResponse;
    expect(empty.hits).toEqual([]);
    expect((await app.request('/api/search?q=x&kind=planet')).status).toBe(400);
    const limited = (await (
      await app.request('/api/search?q=SHOP&limit=1')
    ).json()) as SearchResponse;
    expect(limited.hits).toHaveLength(1);
  });
});
