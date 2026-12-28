// Disk use, video retention through the trash, and backups: the archive, a
// round trip into an empty store, refusing a store in use, migrating an older
// archive, the download, and the two commands.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  BackupError,
  backupManifest,
  backupName,
  pruneBackups,
  restoreBackup,
  snapshot,
  storeInUse,
  vacuumInto,
  writeBackup,
} from '../src/core/backup.ts';
import { type Db, MIGRATIONS, open, SCHEMA_VERSION } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { applyVideoRetention, storageReport } from '../src/core/storage.ts';
import * as store from '../src/core/store.ts';
import { tarChunks } from '../src/core/tar.ts';
import { createEntry, listEntries } from '../src/core/vault/contents.ts';
import { VaultError } from '../src/core/vault/errors.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { serve } from '../src/server/serve.ts';
import type { StorageResponse } from '../src/shared/types.ts';
import { child, makeCli } from './run-cli.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-backup-'));
const HOME = join(ROOT, 'home');
mkdirSync(HOME, { recursive: true });
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
process.env.VITRINE_PROVIDER_SYNC = 'off';

const DAY = 86_400_000;
/** Long, so its stored names pass the hundred bytes a plain tar header holds. */
const SMALL = 'small-0000000000-1111-2222-3333-444444444444-55555';
let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
const ids: Record<string, number> = {};

function fixture(name: string, bytes: number): string {
  const path = join(ROOT, 'in', name);
  mkdirSync(join(ROOT, 'in'), { recursive: true });
  writeFileSync(path, 'x'.repeat(bytes));
  return path;
}

/** A row's id, or a failure naming what was not found. */
function idOf(name: string): number {
  const id = ids[name];
  if (id === undefined) throw new Error(`no item ${name}`);
  return id;
}

beforeAll(async () => {
  db = open();
  hub = new ChangeHub(1);
  app = createApp({ db, hub, webRoot: join(ROOT, 'web'), findSession: async () => null });
  store.ensureSession(db, 'big', { name: 'Big one' });
  store.ensureSession(db, SMALL, { name: 'Small one' });
  ids.log = await store.addItem(db, 'big', {
    kind: 'text',
    title: 'log',
    src: fixture('a.log', 5000),
  });
  ids.old = await store.addItem(db, 'big', {
    kind: 'video',
    title: 'old video',
    src: fixture('old.mp4', 20_000),
    poster: null,
    meta: { duration: 3 },
  });
  ids.pinned = await store.addItem(db, SMALL, {
    kind: 'video',
    title: 'pinned video',
    src: fixture('pinned.mp4', 1000),
    poster: null,
    meta: { duration: 1 },
  });
  ids.gone = await store.addItem(db, SMALL, {
    kind: 'text',
    title: 'gone',
    src: fixture('b.log', 300),
  });
  ids.long = await store.addItem(db, SMALL, {
    kind: 'text',
    title: `a title long enough to make a stored name past the hundred bytes of a plain tar header ${'x'.repeat(40)}`,
    src: fixture('long-name.log', 10),
  });
  store.trashItem(db, idOf('gone'));
  store.setPinned(db, SMALL, true);
  const longAgo = Date.now() - 40 * DAY;
  for (const name of ['old', 'pinned']) {
    db.update(t.items)
      .set({ createdAt: longAgo })
      .where(eq(t.items.id, idOf(name)))
      .run();
  }
  writeFileSync(join(HOME, 'files', 'stray.bin'), 'y'.repeat(70));
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

describe('storage', () => {
  test('disk use by session, project and kind, the largest items, the trash and orphans', () => {
    const report = storageReport(db);
    expect(report.bySession.map((g) => [g.key, g.label, g.bytes, g.items])).toEqual([
      ['big', 'Big one', 25_000, 2],
      [SMALL, 'Small one', 1010, 2],
    ]);
    expect(report.byKind.map((g) => [g.key, g.bytes])).toEqual([
      ['video', 21_000],
      ['text', 5010],
    ]);
    expect(report.byProject).toEqual([{ key: 'none', label: null, bytes: 26_010, items: 4 }]);
    expect(report.largest[0]).toMatchObject({ itemId: idOf('old'), bytes: 20_000, trashed: false });
    expect(report.trash).toEqual({ items: 1, bytes: 300, expiringItems: 0, expiringBytes: 0 });
    expect(report.orphanFiles).toBe(1);
    expect(report.orphanBytes).toBe(70);
    expect(report.filesBytes).toBe(26_010 + 300 + 70);
    expect(report.databaseBytes).toBeGreaterThan(0);
    expect(report.cleanup).toEqual({
      trashBytes: 300,
      videoRetentionDays: null,
      videos: 0,
      videoBytes: 0,
    });
  });

  test('video retention is off by default, then moves old videos to the trash, not pinned ones', () => {
    expect(applyVideoRetention(db)).toBe(0);
    setSettings(db, { videoRetentionDays: 30 });
    expect(storageReport(db).cleanup).toMatchObject({
      videoRetentionDays: 30,
      videos: 1,
      videoBytes: 20_000,
    });
    expect(applyVideoRetention(db)).toBe(1);
    const old = store.trashedItems(db).find((i) => i.id === idOf('old'));
    expect(old?.title).toBe('old video');
    // Moved, not deleted: its file is still there until the trash's own retention.
    expect(existsSync(store.objectPath(old?.objectKey ?? '') ?? '')).toBe(true);
    expect(store.sessionItems(db, SMALL).map((i) => i.id)).toContain(idOf('pinned'));
    store.restoreItem(db, idOf('old'));
    setSettings(db, { videoRetentionDays: null });
  });

  test('the setting is checked: null or 1 to 3650 days', async () => {
    const patch = (body: unknown) =>
      app.request(
        '/api/settings',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        // From this machine, as the settings' writes require.
        { requestIP: () => ({ address: '127.0.0.1' }) },
      );
    for (const bad of [0, 4000, 'week', 1.5]) {
      expect((await patch({ videoRetentionDays: bad })).status).toBe(400);
    }
    expect((await patch({ videoRetentionDays: 90 })).status).toBe(200);
    expect((await patch({ videoRetentionDays: null })).status).toBe(200);
  });

  test('GET /api/storage', async () => {
    const res = await app.request('/api/storage');
    const body = (await res.json()) as StorageResponse;
    expect(res.status).toBe(200);
    expect(body.bySession[0]?.key).toBe('big');
  });
});

describe('backup and restore', () => {
  const archive = join(ROOT, 'out', 'backup.tar');
  const LOCAL = { requestIP: () => ({ address: '127.0.0.1' }) };
  /** Snapshots left in the data folder. */
  const leftovers = () => readdirSync(HOME).filter((name) => name.startsWith('.backup-'));

  test('an archive holds the manifest, the database and every stored file', async () => {
    const manifest = await writeBackup(db, HOME, archive);
    expect(manifest).toMatchObject({
      format: 'vitrine-backup',
      formatVersion: 1,
      schemaVersion: SCHEMA_VERSION,
      counts: { sessions: 2, items: 5, objects: 5, files: 5, fileBytes: 26_310 },
    });
    expect(backupManifest(archive)).toEqual(manifest);
    // Any tar reads it, long names included.
    const listed = (await child(['tar', '-tf', archive])).out.trim().split('\n');
    expect(listed.slice(0, 2)).toEqual(['manifest.json', 'vitrine.db']);
    expect(listed.filter((p) => p.startsWith('files/'))).toHaveLength(5);
    expect(listed.some((p) => p.length > 100)).toBe(true);
    expect(listed).not.toContain('files/stray.bin');
    expect(existsSync(join(ROOT, 'out', 'backup.tar.partial'))).toBe(false);
  });

  test('restores into an empty store, files and all', () => {
    const other = join(ROOT, 'empty');
    mkdirSync(other, { recursive: true });
    const restored = restoreBackup(archive, other);
    expect(restored).toMatchObject({
      files: 5,
      keptIn: null,
      schemaFrom: SCHEMA_VERSION,
      schemaTo: SCHEMA_VERSION,
    });
    const copy = new Database(join(other, 'vitrine.db'), { readonly: true });
    const rows = 'SELECT id, title, object_key, trashed_at FROM items ORDER BY id';
    expect(copy.query(rows).all()).toEqual(db.sqlite.query(rows).all());
    copy.close();
    const key = store.sessionItems(db, 'big')[0]?.objectKey ?? '';
    expect(readFileSync(join(other, 'files', key), 'utf8')).toBe('x'.repeat(5000));
  });

  test('refuses a store in use unless forced, and keeps what it replaces', () => {
    expect(storeInUse(HOME)).toBe(true);
    expect(() => restoreBackup(archive, HOME)).toThrow(BackupError);
    const target = join(ROOT, 'used');
    mkdirSync(join(target, 'files', 's'), { recursive: true });
    writeFileSync(join(target, 'files', 's', 'mine.txt'), 'keep me');
    const restored = restoreBackup(archive, target, { force: true });
    expect(restored.keptIn).toBeTruthy();
    expect(readFileSync(join(restored.keptIn ?? '', 'files', 's', 'mine.txt'), 'utf8')).toBe(
      'keep me',
    );
    expect(existsSync(join(target, 'files', 's', 'mine.txt'))).toBe(false);
  });

  test('the vault’s file goes in as it is on disk and comes back locked, never opened', async () => {
    const home = join(ROOT, 'with-vault');
    mkdirSync(join(home, 'vault'), { recursive: true, mode: 0o700 });
    // Bytes only: the backup never reads what the file holds.
    const sealed = JSON.stringify({ version: 1, sealed: 'not a real vault' });
    writeFileSync(join(home, 'vault', 'vault.json'), sealed, { mode: 0o600 });
    const out = join(ROOT, 'with-vault.tar');
    const manifest = await writeBackup(db, home, out);
    expect(manifest.counts.vaultBytes).toBe(Buffer.byteLength(sealed));
    const listed = (await child(['tar', '-tf', out])).out.trim().split('\n');
    expect(listed).toContain('vault/vault.json');

    // Into an empty store: byte for byte, the folder 0700 and the file 0600.
    const target = join(ROOT, 'vault-target');
    mkdirSync(target, { recursive: true });
    expect(restoreBackup(out, target).vault).toBe(true);
    expect(readFileSync(join(target, 'vault', 'vault.json'), 'utf8')).toBe(sealed);
    expect(statSync(join(target, 'vault')).mode & 0o777).toBe(0o700);
    expect(statSync(join(target, 'vault', 'vault.json')).mode & 0o777).toBe(0o600);

    // A store with a vault is in use; forced, its own vault is kept with the rest it replaces.
    expect(storeInUse(target)).toBe(true);
    writeFileSync(join(target, 'vault', 'vault.json'), 'newer');
    const again = restoreBackup(out, target, { force: true });
    expect(readFileSync(join(again.keptIn ?? '', 'vault', 'vault.json'), 'utf8')).toBe('newer');
    expect(readFileSync(join(target, 'vault', 'vault.json'), 'utf8')).toBe(sealed);

    // An archive without a vault leaves the store's own vault where it is.
    const plain = restoreBackup(archive, target, { force: true });
    expect(plain.vault).toBe(false);
    expect(readFileSync(join(target, 'vault', 'vault.json'), 'utf8')).toBe(sealed);
    expect(existsSync(join(plain.keptIn ?? '', 'vault'))).toBe(false);
  });

  test('a vault written again during a backup: the archive holds the whole version it opened', async () => {
    const home = join(ROOT, 'vault-moving');
    mkdirSync(join(home, 'vault'), { recursive: true });
    writeFileSync(join(home, 'vault', 'vault.json'), 'first version');
    const snap = snapshot(db, home);
    // The vault writes a temporary file, then renames it over the old one.
    writeFileSync(join(home, 'vault', '.vault-next.json'), 'second, longer version');
    renameSync(join(home, 'vault', '.vault-next.json'), join(home, 'vault', 'vault.json'));
    const chunks: Uint8Array[] = [];
    try {
      for await (const chunk of tarChunks(snap.entries)) chunks.push(Uint8Array.from(chunk));
    } finally {
      snap.dispose();
    }
    const out = join(ROOT, 'vault-moving.tar');
    writeFileSync(out, Buffer.concat(chunks));
    const target = join(ROOT, 'vault-moving-target');
    mkdirSync(target, { recursive: true });
    restoreBackup(out, target);
    expect(readFileSync(join(target, 'vault', 'vault.json'), 'utf8')).toBe('first version');
  });

  test('a restore while the vault is unlocked: the open vault locks and never writes over it', async () => {
    const home = join(ROOT, 'vault-open');
    const dir = join(home, 'vault');
    const master = 'correct horse battery staple';
    const vault = new Vault({ dir, cost: { N: 2 ** 14, r: 8, p: 1 }, tickMs: 0 });
    await vault.setup(master);
    createEntry(vault, { name: 'Before the backup' });
    const out = join(ROOT, 'vault-open.tar');
    await writeBackup(db, home, out);
    const backedUp = readFileSync(join(dir, 'vault.json'), 'utf8');
    createEntry(vault, { name: 'After the backup' });

    restoreBackup(out, home, { force: true });
    expect(readFileSync(join(dir, 'vault.json'), 'utf8')).toBe(backedUp);
    // Its next save would have written its copy over the restored file: it locks instead.
    let refused = 'none';
    try {
      createEntry(vault, { name: 'Would overwrite' });
    } catch (error) {
      refused = error instanceof VaultError ? error.code : 'other';
    }
    expect(refused).toBe('changed');
    expect(readFileSync(join(dir, 'vault.json'), 'utf8')).toBe(backedUp);
    expect(vault.status()).toMatchObject({ unlocked: false, changedOnDisk: true });
    await vault.unlock({ password: master });
    expect(listEntries(vault).map((e) => e.name)).toEqual(['Before the backup']);
  });

  test('migrates an archive from an older Vitrine; refuses one from a newer', async () => {
    const oldDb = join(ROOT, 'old.db');
    const sqlite = new Database(oldDb, { create: true });
    for (const step of MIGRATIONS.slice(0, 3)) if (typeof step === 'string') sqlite.exec(step);
    sqlite.exec(
      "PRAGMA user_version = 3; INSERT INTO sessions (id, name, status, archived) VALUES ('s1', 'Old one', 'ended', 0);",
    );
    sqlite.close();
    const write = async (file: string, schemaVersion: number) => {
      const manifest = JSON.stringify({
        format: 'vitrine-backup',
        formatVersion: 1,
        createdAt: 1,
        host: 'old',
        vitrineVersion: '0.1.0',
        schemaVersion,
        counts: { sessions: 1, items: 0, objects: 0, files: 0, fileBytes: 0, databaseBytes: 0 },
      });
      const bytes = new TextEncoder().encode(manifest);
      const db = new Uint8Array(readFileSync(oldDb));
      const chunks: Uint8Array[] = [];
      for await (const chunk of tarChunks([
        { path: 'manifest.json', size: bytes.length, mtime: 0, source: { bytes } },
        { path: 'vitrine.db', size: db.length, mtime: 0, source: { bytes: db } },
      ])) {
        chunks.push(chunk);
      }
      writeFileSync(file, Buffer.concat(chunks));
    };
    await write(join(ROOT, 'old.tar'), 3);
    const target = join(ROOT, 'migrated');
    mkdirSync(target, { recursive: true });
    const restored = restoreBackup(join(ROOT, 'old.tar'), target);
    expect(restored).toMatchObject({ schemaFrom: 3, schemaTo: SCHEMA_VERSION });
    const copy = new Database(join(target, 'vitrine.db'), { readonly: true });
    expect(
      copy.query("SELECT name, viewed_at IS NOT NULL AS seen FROM sessions WHERE id = 's1'").get(),
    ).toEqual({
      name: 'Old one',
      seen: 1,
    });
    copy.close();
    await write(join(ROOT, 'new.tar'), SCHEMA_VERSION + 1);
    expect(() => restoreBackup(join(ROOT, 'new.tar'), join(ROOT, 'never'))).toThrow(
      /newer Vitrine/,
    );
    writeFileSync(join(ROOT, 'junk.tar'), 'not a tar at all'.repeat(100));
    expect(() => restoreBackup(join(ROOT, 'junk.tar'), join(ROOT, 'never'))).toThrow(BackupError);
  });

  test('GET /api/backup streams the archive, refused from another site or machine', async () => {
    const res = await app.request('/api/backup', {}, LOCAL);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/x-tar');
    expect(res.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="vitrine-backup-.+\.tar"$/,
    );
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body.length).toBe(Number(res.headers.get('Content-Length')));
    const file = join(ROOT, 'download.tar');
    writeFileSync(file, body);
    expect(backupManifest(file).counts.items).toBe(5);
    expect(existsSync(join(HOME, 'files', 'stray.bin'))).toBe(true);
    expect(leftovers()).toEqual([]);
    const evil = await app.request(
      '/api/backup',
      { headers: { Origin: 'http://evil.example', Host: 'localhost:4747' } },
      LOCAL,
    );
    expect(evil.status).toBe(403);
    const away = { requestIP: () => ({ address: '192.168.1.20' }) };
    expect((await app.request('/api/backup', {}, away)).status).toBe(403);
    expect((await app.request('/api/backup')).status).toBe(403);
  });

  test('HEAD /api/backup answers the headers and takes no snapshot', async () => {
    const queries = spyOn(db.sqlite, 'query');
    try {
      const res = await app.request('/api/backup', { method: 'HEAD' }, LOCAL);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/x-tar');
      expect(res.headers.get('Content-Disposition')).toMatch(
        /^attachment; filename="vitrine-backup-.+\.tar"$/,
      );
      expect(queries.mock.calls.filter(([sql]) => sql.includes('VACUUM'))).toEqual([]);
    } finally {
      queries.mockRestore();
    }
    expect(leftovers()).toEqual([]);
  });

  test('a download given up before or during its body leaves no snapshot behind', async () => {
    const asked = (signal: AbortSignal) =>
      app.request(new Request('http://localhost/api/backup', { signal }), undefined, LOCAL);
    // Gone before the body: nothing reads it, nothing cancels it.
    const gone = new AbortController();
    gone.abort();
    await asked(gone.signal);
    expect(leftovers()).toEqual([]);
    // Gone during the body: the stream ends with the request.
    const during = new AbortController();
    const res = await asked(during.signal);
    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    expect((await reader?.read())?.done).toBe(false);
    during.abort();
    expect(leftovers()).toEqual([]);
    let more = 0;
    while (reader && !(await reader.read()).done) more++;
    // At most the chunk read ahead before the abort.
    expect(more).toBeLessThanOrEqual(1);
  });

  test('the snapshot is written with mode 0600, and stale ones go as the server starts', async () => {
    const copy = join(ROOT, 'copy.db');
    vacuumInto(db, copy);
    expect(statSync(copy).mode & 0o777).toBe(0o600);
    const rows = new Database(copy, { readonly: true });
    expect(rows.query('SELECT count(*) AS n FROM items').get()).toEqual({ n: 5 });
    rows.close();
    // Left by a process that is gone (a crash mid-snapshot), and one still running.
    const gonePid = 99_999_999;
    const stale = [
      `.backup-20260101T000000-${gonePid}.db`,
      `.backup-20260101T000000-${gonePid}.db-journal`,
      `.restore-20260101T000000-${gonePid}`,
    ];
    const live = `.backup-20260101T000000-${process.pid}.db`;
    for (const name of stale.slice(0, 2)) writeFileSync(join(HOME, name), 'x');
    mkdirSync(join(HOME, stale[2] ?? '', 'files'), { recursive: true });
    writeFileSync(join(HOME, live), 'x');
    writeFileSync(join(HOME, '.backup-notes.txt'), 'not a snapshot');
    const running = serve({
      host: '127.0.0.1',
      port: 0,
      helper: {
        sdk: async () => {
          throw new Error('no helper runs in this test');
        },
        claude: async () => ({ ok: false, why: 'no claude in this test' }),
      },
    });
    try {
      const left = readdirSync(HOME).filter(
        (n) => n.startsWith('.backup-') || n.startsWith('.restore-'),
      );
      expect(left.sort()).toEqual([live, '.backup-notes.txt'].sort());
    } finally {
      await running.stop();
      rmSync(join(HOME, live), { force: true });
      rmSync(join(HOME, '.backup-notes.txt'), { force: true });
    }
  });
});

describe('a folder of backups', () => {
  test('keeps the newest of this computer’s archives and touches nothing else', () => {
    const dir = mkdtempSync(join(ROOT, 'kept-'));
    const now = Date.parse('2026-05-10T03:30:00Z');
    const night = (n: number) => backupName(now - n * DAY);
    const others = [
      'vitrine-backup-some-other-host-20200101T033000.tar',
      'vitrine-backup.tar',
      `${night(9)}.txt`,
      `${backupName(now - 60_000)}.partial`,
    ];
    // One stopped half-way two nights ago; the last one above may still be at work.
    const stopped = `${night(2)}.partial`;
    for (const name of [...others, stopped, ...[3, 0, 2, 1].map(night)]) {
      writeFileSync(join(dir, name), 'x');
    }
    expect(pruneBackups(dir, 2, now).sort()).toEqual([night(3), night(2), stopped].sort());
    expect(readdirSync(dir).sort()).toEqual([...others, night(1), night(0)].sort());
    expect(pruneBackups(dir, 2, now)).toEqual([]);
  });
});

describe('the commands', () => {
  test('vitrine backup --into a folder, keeping the last ones', async () => {
    const cli = makeCli('vitrine-backup-into-', 'one');
    try {
      const dir = join(cli.home, 'kept');
      mkdirSync(dir);
      const old = backupName(Date.parse('2026-01-01T03:30:00Z'));
      writeFileSync(join(dir, old), 'x');
      const made = await cli.run(['backup', '--into', dir, '--keep', '1']);
      expect([made.code, made.err]).toEqual([0, '']);
      expect(made.out).toContain(`removed ${old}`);
      const left = readdirSync(dir);
      expect(left).toHaveLength(1);
      expect(backupManifest(join(dir, left[0] ?? '')).format).toBe('vitrine-backup');
      expect((await cli.run(['backup', '--keep', '1'])).err).toContain('--keep goes with --into');
      expect((await cli.run(['backup', '--into', dir, '--keep', '0'])).err).toContain('1 or more');
      // Not into the data folder itself, whatever it is called.
      const link = join(cli.home, 'link');
      symlinkSync(cli.home, link);
      for (const at of [cli.home, link]) {
        const refused = await cli.run(['backup', '--into', at, '--keep', '1']);
        expect([refused.code, refused.out]).toEqual([2, '']);
        expect(refused.err).toContain('data folder');
      }
      expect(readdirSync(dir)).toEqual(left);
    } finally {
      rmSync(cli.home, { recursive: true, force: true });
    }
  }, 30_000);

  test('vitrine backup, then vitrine restore into an empty store, then a refusal', async () => {
    // restore asks whether this machine's server is up (paths.ts localUrl): at a port nothing answers.
    const QUIET = { env: { VITRINE_PORT: '9' } };
    const from = makeCli('vitrine-backup-cli-', 'one');
    const to = makeCli('vitrine-restore-cli-', 'two');
    try {
      expect((await from.run(['note', 'hello', '-t', 'A note'])).code).toBe(0);
      const file = join(from.home, 'b.tar');
      const made = await from.run(['backup', file]);
      expect(made.code).toBe(0);
      expect(made.out).toContain(`wrote ${file}: 1 sessions, 1 items`);
      const restored = await to.run(['restore', file], QUIET);
      expect(restored.err).toBe('');
      expect(restored.out).toContain('restored 1 sessions, 1 items and 0 files');
      const again = await to.run(['restore', file], QUIET);
      expect(again.code).toBe(1);
      expect(again.err).toContain('--force');
    } finally {
      rmSync(from.home, { recursive: true, force: true });
      rmSync(to.home, { recursive: true, force: true });
    }
    // Four commands as child processes: more than the default 5 s on a slow machine.
  }, 30_000);
});
