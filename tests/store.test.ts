import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { atomic, type Db, open, SCHEMA_VERSION, StoreTooNewError } from '../src/core/db.ts';
import {
  imageSize,
  imageThumbnail,
  thumbnailSize,
  videoDuration,
  videoPoster,
} from '../src/core/media.ts';
import { dbPath } from '../src/core/paths.ts';
import * as store from '../src/core/store.ts';
import type { ItemKind } from '../src/shared/types.ts';
import { child } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-store-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

// The media tests await ffmpeg and ffprobe as child processes, several per test.
setDefaultTimeout(30_000);

const SID = '11111111-2222-3333-4444-555555555555';
const HAVE_FFMPEG = Bun.which('ffmpeg') !== null && Bun.which('ffprobe') !== null;
let db: Db;

beforeAll(() => {
  db = open();
  store.ensureSession(db, SID, { cwd: '/Users/me/Work/acme/shop', name: 'Shop work' });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

function fixture(name: string, content: string | Uint8Array): string {
  const path = join(HOME, 'in', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

async function ffmpeg(...args: string[]): Promise<void> {
  const run = await child(['ffmpeg', '-y', '-loglevel', 'error', ...args], { deadlineMs: 60_000 });
  if (run.code !== 0) throw new Error(run.err);
}

function objectRow(key: string) {
  return db.sqlite.query('SELECT * FROM objects WHERE key = ?').get(key) as {
    sha256: string;
    size: number;
    mime: string;
  } | null;
}

describe('project and ticket', () => {
  test('come from the working directory and the session name', () => {
    const cwd = '/Users/me/Work/acme/shop/.claude/worktrees/shop-1176';
    expect(store.deriveProject(cwd)).toBe('shop');
    expect(store.deriveProject('/Users/me/Work/acme/shop/worktrees/shop-9/')).toBe('shop');
    expect(store.deriveProject('/Users/me/Work/vitrine')).toBe('vitrine');
    expect(store.deriveProject(null)).toBeNull();
    expect(store.deriveTicket(null, cwd)).toBe('SHOP-1176');
    expect(store.deriveTicket('WEB-768 fix(api): thing', '/x')).toBe('WEB-768');
    expect(store.deriveTicket('work-08', '/Users/me/Work')).toBeNull();
  });
});

describe('kinds and mime types', () => {
  test.each<[string, string, ItemKind]>([
    ['flow.mmd', 'text/plain', 'diagram'],
    ['clip.mp4', 'video/mp4', 'video'],
    ['clip.webm', 'video/webm', 'video'],
    ['shot.png', 'image/png', 'image'],
    ['logo.svg', 'image/svg+xml', 'image'],
    ['spec.pdf', 'application/pdf', 'pdf'],
    ['page.html', 'text/html', 'html'],
    ['run.log', 'text/plain', 'text'],
    ['data.json', 'application/json', 'text'],
    ['events.jsonl', 'text/plain', 'text'],
    ['app.ts', 'text/plain', 'text'],
    ['notes.md', 'text/plain', 'text'],
    ['bundle.zip', 'application/zip', 'file'],
    ['blob.bin', 'application/octet-stream', 'file'],
  ])('%s is %s, kind %s', (name, mime, kind) => {
    expect(store.guessMime(name)).toBe(mime);
    expect(store.kindFor(name, store.guessMime(name))).toBe(kind);
  });
});

describe('putObject', () => {
  test('copies the file under files/<session>/ with a stamped, slugged name and indexes it', () => {
    const src = fixture('Run Log.log', '0123456789'.repeat(10));
    const key = store.putObject(db, SID, src, 'Run log');
    expect(key).toMatch(new RegExp(`^${SID}/\\d{8}-\\d{6}-run-log\\.log$`));
    const path = store.objectPath(key);
    expect(path).not.toBeNull();
    expect(readFileSync(path!, 'utf8')).toBe('0123456789'.repeat(10));
    const row = objectRow(key);
    expect(row?.size).toBe(100);
    expect(row?.mime).toBe('text/plain');
    expect(row?.sha256).toBe(createHash('sha256').update('0123456789'.repeat(10)).digest('hex'));
  });

  test('never overwrites: a second file with the same name in the same second gets a number', () => {
    const src = fixture('same.txt', 'one');
    const keys = [1, 2, 3].map(() => store.putObject(db, SID, src, 'Same'));
    expect(new Set(keys).size).toBe(3);
    const stamp = basename(keys[0]!).slice(0, 15);
    // Two calls can straddle a second boundary; within one second the names count up.
    if (keys.every((k) => basename(k).startsWith(stamp))) {
      expect(basename(keys[1]!)).toBe(`${stamp}-same-2.txt`);
      expect(basename(keys[2]!)).toBe(`${stamp}-same-3.txt`);
    }
  });

  test('a title cut at 48 characters leaves no dash before the number or extension', () => {
    const title = `${'a'.repeat(47)} b`; // the cut lands on the space
    expect(store.slugify(title)).toBe('a'.repeat(47));
    const src = fixture('long.txt', 'long');
    const keys = [1, 2].map(() => store.putObject(db, SID, src, title));
    for (const key of keys) expect(basename(key)).not.toMatch(/--|-\./);
  });

  test('refuses a session id that would leave files/', () => {
    const src = fixture('x.txt', 'x');
    expect(() => store.putObject(db, '../escape', src)).toThrow();
    expect(() => store.putObject(db, '..', src)).toThrow();
  });
});

describe('objectPath', () => {
  test('refuses keys that escape files/', () => {
    expect(store.objectPath('../vitrine.db')).toBeNull();
    expect(store.objectPath(`${SID}/../../vitrine.db`)).toBeNull();
    expect(store.objectPath('/etc/passwd')).toBeNull();
    expect(store.objectPath('')).toBeNull();
    expect(store.objectPath('.')).toBeNull();
    expect(store.objectPath('a\0b')).toBeNull();
    expect(store.objectPath(`${SID}/x.txt`)).toBe(
      join(realpathSync(join(HOME, 'files')), SID, 'x.txt'),
    );
  });
});

describe('items', () => {
  test('addItem stores a file with its size, section and meta', async () => {
    const src = fixture('run.log', '0123456789'.repeat(10));
    const id = await store.addItem(db, SID, {
      kind: 'text',
      title: 'Run log',
      caption: 'ten digits, ten times',
      section: 'Before',
      src,
      meta: { source: src },
    });
    const item = store.sessionItems(db, SID).find((i) => i.id === id);
    expect(item).toMatchObject({
      id,
      sessionId: SID,
      kind: 'text',
      title: 'Run log',
      caption: 'ten digits, ten times',
      section: 'Before',
      size: 100,
      meta: { source: src },
      posterKey: null,
      thumbKey: null,
      width: null,
      height: null,
    });
    expect(item?.objectKey).toMatch(/-run-log(-\d+)?\.log$/);
    expect(typeof item?.createdAt).toBe('number');
  });

  test('notes, links and diagrams carry no file', async () => {
    const note = await store.addItem(db, SID, { kind: 'note', body: 'hello' });
    const link = await store.addItem(db, SID, {
      kind: 'link',
      title: 'Ex',
      url: 'https://example.com',
    });
    const diagram = await store.addItem(db, SID, {
      kind: 'diagram',
      body: 'flowchart LR\n A-->B\n',
    });
    const items = store.sessionItems(db, SID);
    for (const id of [note, link, diagram]) {
      const item = items.find((i) => i.id === id);
      expect(item?.objectKey).toBeNull();
      expect(item?.size).toBeNull();
      expect(item?.meta).toEqual({});
    }
    expect(items.find((i) => i.id === link)?.url).toBe('https://example.com');
  });

  test('items come back oldest first', () => {
    const ids = store.sessionItems(db, SID).map((i) => i.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  test('addItem refuses an unknown kind', () => {
    expect(() =>
      store.addItem(db, SID, { kind: 'movie' as unknown as 'video', title: 'x' }),
    ).toThrow();
  });

  test('patchItem changes title, caption and section, and clears with null', async () => {
    const id = await store.addItem(db, SID, { kind: 'note', title: 'Old', body: 'b' });
    expect(store.patchItem(db, id, { title: 'New', caption: 'Why', section: 'After' })).toBe(true);
    let item = store.sessionItems(db, SID).find((i) => i.id === id);
    expect(item).toMatchObject({ title: 'New', caption: 'Why', section: 'After' });
    expect(store.patchItem(db, id, { section: null })).toBe(true);
    item = store.sessionItems(db, SID).find((i) => i.id === id);
    expect(item).toMatchObject({ title: 'New', caption: 'Why', section: null });
    expect(store.patchItem(db, 999_999, { title: 'x' })).toBe(false);
  });

  test('deleteItem removes the rows and every file it owns', async () => {
    const src = fixture('gone.txt', 'bye');
    const id = await store.addItem(db, SID, { kind: 'text', src });
    const keys = ['poster', 'thumb'].map((n) => store.putObject(db, SID, fixture(`${n}.jpg`, n)));
    db.sqlite
      .query('UPDATE items SET poster_key = ?, thumb_key = ? WHERE id = ?')
      .run(keys[0]!, keys[1]!, id);
    const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
    const all = [item.objectKey!, ...keys];
    for (const key of all) expect(existsSync(store.objectPath(key)!)).toBe(true);
    expect(store.deleteItem(db, id)).toBe(true);
    for (const key of all) {
      expect(existsSync(store.objectPath(key)!)).toBe(false);
      expect(objectRow(key)).toBeNull();
    }
    expect(store.sessionItems(db, SID).some((i) => i.id === id)).toBe(false);
    expect(store.deleteItem(db, id)).toBe(false);
  });
});

describe('sessions', () => {
  test('ensureSession creates once and fills only what is missing', () => {
    const id = 'ensure-1';
    store.ensureSession(db, id, { cwd: '/Users/me/Work/acme/shop/worktrees/shop-7' });
    let s = store.getSession(db, id);
    expect(s).toMatchObject({ id, status: 'idle', project: 'shop', ticket: 'SHOP-7', name: null });
    store.ensureSession(db, id, { cwd: '/elsewhere', name: 'Named later' });
    s = store.getSession(db, id);
    expect(s).toMatchObject({
      cwd: '/Users/me/Work/acme/shop/worktrees/shop-7',
      name: 'Named later',
    });
  });

  test('setSession writes the given fields and leaves the rest', () => {
    const id = 'set-1';
    store.ensureSession(db, id, { name: 'First' });
    expect(
      store.setSession(db, id, { summary: 'It works.', ticket: 'ABC-12', archived: true }),
    ).toBe(true);
    expect(store.getSession(db, id)).toMatchObject({
      name: 'First',
      summary: 'It works.',
      ticket: 'ABC-12',
      archived: true,
    });
    store.setSession(db, id, { archived: false, prUrl: 'https://github.com/o/r/pull/1' });
    expect(store.getSession(db, id)).toMatchObject({
      archived: false,
      prUrl: 'https://github.com/o/r/pull/1',
      summary: 'It works.',
    });
    expect(store.setSession(db, 'no-such-session', { summary: 'x' })).toBe(false);
  });
});

describe('listSessions', () => {
  test('counts items per kind and picks up to four covers, newest first', () => {
    const id = 'covers-1';
    store.ensureSession(db, id);
    const rows: [string, string | null, string | null, string | null, number][] = [
      ['image', 'a.png', null, 'a-thumb.jpg', 1],
      ['image', 'b.svg', null, null, 2],
      ['video', 'c.mp4', 'c-poster.jpg', null, 3],
      ['video', 'd.mp4', null, null, 4],
      ['note', null, null, null, 5],
      ['image', 'e.png', null, 'e-thumb.jpg', 6],
      ['image', 'f.png', null, 'f-thumb.jpg', 7],
    ];
    const insert = db.sqlite.query(
      'INSERT INTO items (session_id, kind, object_key, poster_key, thumb_key, created_at) VALUES (?,?,?,?,?,?)',
    );
    for (const [kind, obj, poster, thumb, at] of rows) {
      insert.run(
        id,
        kind,
        obj && `${id}/${obj}`,
        poster && `${id}/${poster}`,
        thumb && `${id}/${thumb}`,
        at,
      );
    }
    const card = store.listSessions(db).find((s) => s.id === id)!;
    expect(card.counts).toEqual({ image: 4, video: 2, note: 1 });
    expect(card.lastItemAt).toBe(7);
    expect(card.covers).toEqual([
      `${id}/f-thumb.jpg`,
      `${id}/e-thumb.jpg`,
      `${id}/c-poster.jpg`,
      `${id}/b.svg`,
    ]);
  });

  test('a session without items has empty counts and no covers', () => {
    store.ensureSession(db, 'empty-1');
    const card = store.listSessions(db).find((s) => s.id === 'empty-1')!;
    expect(card).toMatchObject({ counts: {}, lastItemAt: 0, covers: [], archived: false });
    expect(Object.keys(card)).not.toContain('pid');
  });
});

describe('transactions', () => {
  test('one that reads, then writes holds the write lock from its start: another process waits', () => {
    // Another process on the same store (the session daemon keeps it open), not waiting for a lock.
    const other = new Database(dbPath());
    other.exec('PRAGMA busy_timeout = 0');
    const saw: string[] = [];
    try {
      atomic(db, () => {
        db.sqlite.query('SELECT name FROM sessions WHERE id = ?').get(SID);
        try {
          other.query('UPDATE sessions SET name = ? WHERE id = ?').run('Written elsewhere', SID);
          saw.push('the other wrote in between');
        } catch {
          saw.push('the other waits');
        }
        // A transaction begun as a reader would fail here: "database is locked" (a stale snapshot).
        db.sqlite.query('UPDATE sessions SET name = ? WHERE id = ?').run('Written here', SID);
      });
    } finally {
      other.close();
    }
    expect(saw).toEqual(['the other waits']);
    expect(store.getSession(db, SID)?.name).toBe('Written here');
    store.setSession(db, SID, { name: 'Shop work' });
  });
});

describe('migrations', () => {
  const FIRST = `CREATE TABLE sessions (
     id TEXT PRIMARY KEY, name TEXT, cwd TEXT, project TEXT, ticket TEXT, status TEXT,
     waiting_for TEXT, pid INTEGER, host TEXT, branch TEXT, pr_url TEXT, summary TEXT,
     started_at INTEGER, updated_at INTEGER, ended_at INTEGER, archived INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE objects (key TEXT PRIMARY KEY, sha256 TEXT, size INTEGER, mime TEXT, created_at INTEGER);
   CREATE TABLE items (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, kind TEXT NOT NULL,
     title TEXT, caption TEXT, object_key TEXT, poster_key TEXT, url TEXT, body TEXT, meta TEXT,
     created_at INTEGER);
   CREATE INDEX items_session ON items (session_id, created_at);
   CREATE TABLE history_files (path TEXT PRIMARY KEY, mtime INTEGER, size INTEGER);`;

  test('a store from a newer Vitrine is refused and left as it was; equal and lower open', () => {
    const at = (name: string, version: number) => {
      const path = join(HOME, name);
      open(path).sqlite.close();
      const file = new Database(path);
      file.exec(`PRAGMA user_version = ${version}`);
      file.close();
      return path;
    };
    const versionOf = (path: string) => {
      const file = new Database(path);
      const row = file.query('PRAGMA user_version').get() as { user_version: number };
      file.close();
      return row.user_version;
    };
    const newer = at('newer.db', SCHEMA_VERSION + 2);
    let said = '';
    try {
      open(newer);
    } catch (error) {
      expect(error).toBeInstanceOf(StoreTooNewError);
      said = (error as Error).message;
    }
    // One line: the store's schema, this build's, what to do and where the copies are.
    expect(said).toContain(`${newer} is at schema ${SCHEMA_VERSION + 2}`);
    expect(said).toContain(`this one knows ${SCHEMA_VERSION}`);
    expect(said).toContain('./install.sh');
    expect(said).toContain(join(HOME, 'backups'));
    expect(said).not.toContain('\n');
    expect(versionOf(newer)).toBe(SCHEMA_VERSION + 2);

    const equal = at('equal.db', SCHEMA_VERSION);
    open(equal).sqlite.close();
    expect(versionOf(equal)).toBe(SCHEMA_VERSION);
  });

  test.each([0, 1])(
    'a database with only the first tables (user_version %d) is upgraded and keeps its rows',
    (version) => {
      const path = join(HOME, `old-${version}.db`);
      const old = new Database(path, { create: true });
      old.exec(FIRST);
      old.exec(`PRAGMA user_version = ${version}`);
      old.exec(
        `INSERT INTO sessions (id, status, host) VALUES ('old', 'idle', 'box');
         INSERT INTO items (session_id, kind, title, meta, created_at)
           VALUES ('old', 'note', 'kept', '{"source": "/tmp/x"}', 1);`,
      );
      old.close();

      const upgraded = open(path);
      const pragma = upgraded.sqlite.query('PRAGMA user_version').get() as { user_version: number };
      expect(pragma.user_version).toBe(SCHEMA_VERSION);
      expect(store.sessionItems(upgraded, 'old')).toEqual([
        expect.objectContaining({
          title: 'kept',
          section: null,
          thumbKey: null,
          width: null,
          height: null,
          meta: { source: '/tmp/x' },
        }),
      ]);
      upgraded.sqlite.close();
      open(path).sqlite.close(); // a second open is a no-op
    },
  );
});

describe.skipIf(!HAVE_FFMPEG)('media', () => {
  test('helpers answer null for files they cannot read', async () => {
    const junk = fixture('junk.png', 'not an image');
    const missing = join(HOME, 'missing.mp4');
    expect(await imageSize(junk)).toBeNull();
    expect(await imageThumbnail(junk, join(HOME, 'in', 't.jpg'))).toBeNull();
    expect(await videoDuration(missing)).toBeNull();
    expect(await videoPoster(missing, join(HOME, 'in', 'p.jpg'))).toBeNull();
  });

  test('a tall image gets its size and a JPEG thumbnail cropped to the top', async () => {
    const src = join(HOME, 'in', 'tall.png');
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=1000x3000', '-frames:v', '1', src);
    const id = await store.addItem(db, SID, { kind: 'image', title: 'Tall page', src });
    const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
    expect(item).toMatchObject({ width: 1000, height: 3000 });
    expect(item.thumbKey).toMatch(/-thumb\.jpg$/);
    const thumb = store.objectPath(item.thumbKey!)!;
    expect(await imageSize(thumb)).toEqual({ width: 800, height: 1000 });
    expect(item).toMatchObject({ thumbWidth: 800, thumbHeight: 1000 });
    expect(objectRow(item.thumbKey!)?.mime).toBe('image/jpeg');
  });

  test('the thumbnail size worked out for older items is the size ffmpeg makes', async () => {
    for (const [w, h] of [
      [333, 777],
      [1001, 99],
      [2560, 1600],
    ] as const) {
      const src = join(HOME, 'in', `odd-${w}x${h}.png`);
      // RGB from the source on: where the lavfi input hands out yuv420p (Ubuntu 24.04's ffmpeg
      // 6.1 on arm64), the color source rounds an odd size down to an even one.
      const color = `color=c=green:s=${w}x${h},format=rgb24`;
      await ffmpeg('-f', 'lavfi', '-i', color, '-frames:v', '1', src);
      expect(await imageSize(src)).toEqual({ width: w, height: h });
      const thumb = await imageThumbnail(src, join(HOME, 'in', `odd-${w}x${h}-thumb.jpg`));
      expect(await imageSize(thumb!)).toEqual(thumbnailSize(w, h));
    }
  });

  test('a transparent PNG gets a thumbnail on white, not on black', async () => {
    const src = join(HOME, 'in', 'clear.png');
    await ffmpeg(
      '-f',
      'lavfi',
      '-i',
      'color=c=black@0.0:s=200x100,format=rgba',
      '-frames:v',
      '1',
      src,
    );
    const thumb = await imageThumbnail(src, join(HOME, 'in', 'clear-thumb.jpg'));
    expect(thumb).not.toBeNull();
    const rgb = (
      await child(
        ['ffmpeg', '-loglevel', 'error', '-i', thumb!, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
        { stderr: 'ignore' },
      )
    ).stdout;
    expect(rgb.length).toBe(200 * 100 * 3);
    expect(rgb.reduce((low, value) => Math.min(low, value), 255)).toBeGreaterThan(240);
  });

  test('a wide image is only scaled', async () => {
    const src = join(HOME, 'in', 'wide.png');
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=1600x400', '-frames:v', '1', src);
    const id = await store.addItem(db, SID, { kind: 'image', src });
    const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
    expect(await imageSize(store.objectPath(item.thumbKey!)!)).toEqual({ width: 800, height: 200 });
    expect(item).toMatchObject({ thumbWidth: 800, thumbHeight: 200 });
  });

  test('a video gets a poster and a duration', async () => {
    const src = join(HOME, 'in', 'clip.mp4');
    await ffmpeg('-f', 'lavfi', '-i', 'testsrc=d=2:s=320x240:r=10', '-pix_fmt', 'yuv420p', src);
    const id = await store.addItem(db, SID, { kind: 'video', title: 'Clip', src });
    const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
    expect(item.posterKey).not.toBeNull();
    expect(existsSync(store.objectPath(item.posterKey!)!)).toBe(true);
    expect(item.meta.duration).toBeCloseTo(2, 0);
    expect(await imageSize(store.objectPath(item.posterKey!)!)).toEqual({
      width: 320,
      height: 240,
    });
  });

  test('deleteItem also removes the thumbnail', async () => {
    const src = join(HOME, 'in', 'tall.png');
    const id = await store.addItem(db, SID, { kind: 'image', src });
    const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
    const thumb = store.objectPath(item.thumbKey!)!;
    expect(existsSync(thumb)).toBe(true);
    store.deleteItem(db, id);
    expect(existsSync(thumb)).toBe(false);
  });

  test('reindex backfills thumbnails and sizes for images stored before them, once', async () => {
    const src = join(HOME, 'in', 'tall.png');
    const key = store.putObject(db, SID, src, 'from python');
    const { lastInsertRowid } = db.sqlite
      .query(
        'INSERT INTO items (session_id, kind, title, object_key, created_at) VALUES (?,?,?,?,?)',
      )
      .run(SID, 'image', 'from python', key, Date.now());
    const first = await store.reindex(db);
    expect(first.thumbnails).toBeGreaterThanOrEqual(1);
    expect(first.dimensions).toBeGreaterThanOrEqual(1);
    const item = store.sessionItems(db, SID).find((i) => i.id === Number(lastInsertRowid))!;
    expect(item).toMatchObject({ width: 1000, height: 3000, thumbWidth: 800, thumbHeight: 1000 });
    expect(item.thumbKey).toBe(key.replace(/\.png$/, '-thumb.jpg'));
    expect(existsSync(store.objectPath(item.thumbKey!)!)).toBe(true);
    expect(await store.reindex(db)).toMatchObject({ thumbnails: 0, dimensions: 0 });
  });
});

describe('media tools that hang', () => {
  test('are stopped at their deadline: the video is stored without poster or length', async () => {
    // An ffmpeg and an ffprobe that never answer, first on PATH; each notes its process id.
    const bin = join(HOME, 'hung-bin');
    mkdirSync(bin, { recursive: true });
    const pids = join(bin, 'pids');
    for (const tool of ['ffmpeg', 'ffprobe']) {
      writeFileSync(join(bin, tool), `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 600\n`);
      chmodSync(join(bin, tool), 0o755);
    }
    const src = fixture('hung.mp4', 'a video ffprobe never reads');
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    process.env.VITRINE_MEDIA_TIMEOUT_MS = '1500';
    try {
      const id = await store.addItem(db, SID, { kind: 'video', title: 'Hung', src });
      const item = store.sessionItems(db, SID).find((i) => i.id === id)!;
      expect(item.objectKey).not.toBeNull();
      expect(item.posterKey).toBeNull();
      expect(item.meta.duration).toBeNull();
    } finally {
      process.env.PATH = path;
      delete process.env.VITRINE_MEDIA_TIMEOUT_MS;
    }
    // Two poster tries and one length: each was stopped, none is left running.
    const started = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
    expect(started).toHaveLength(3);
    for (const pid of started) expect(() => process.kill(pid, 0)).toThrow();
  });
});
