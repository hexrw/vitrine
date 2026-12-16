// Backups: one tar archive holding manifest.json, a consistent snapshot of the
// database (VACUUM INTO: one read transaction, so writers are never blocked),
// every file the snapshot's objects table lists and the projects' folders
// (projects/: the project sections' instructions). Restore refuses a store
// that already holds sessions or files unless told to, keeps what it replaces
// in before-restore-<time>/, and migrates an older archive's database by
// opening it.
import { Database } from 'bun:sqlite';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import packageJson from '../../package.json' with { type: 'json' };
import type { BackupManifest } from '../shared/types.ts';
import { type Db, open, SCHEMA_VERSION } from './db.ts';
import { HOST } from './paths.ts';
import { projectFiles } from './project-sections.ts';
import { copyEntry, type TarEntry, TarError, tarChunks, tarEntries, tarSize } from './tar.ts';

export const BACKUP_DB = 'vitrine.db';
export const BACKUP_MANIFEST = 'manifest.json';

/** Bad input or a refused restore: the message says what to do. */
export class BackupError extends Error {}

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');

export const backupName = (at = Date.now()) => `vitrine-backup-${HOST}-${stamp(at)}.tar`;

export interface Snapshot {
  manifest: BackupManifest;
  entries: TarEntry[];
  /** The archive's size in bytes. */
  size: number;
  /** Removes the database snapshot; call it once the archive is written. */
  dispose(): void;
}

/**
 * Takes a snapshot of the store for an archive: the database copied with
 * VACUUM INTO next to it, and the files its objects table lists (those still
 * on disk).
 */
export function snapshot(db: Db, home: string): Snapshot {
  const at = Date.now();
  const copy = join(home, `.backup-${stamp(at)}-${process.pid}.db`);
  rmSync(copy, { force: true });
  db.sqlite.query('VACUUM INTO ?').run(copy);
  const dispose = () => rmSync(copy, { force: true });
  try {
    const snap = new Database(copy, { readonly: true });
    const count = (table: string) =>
      (snap.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    const keys = (
      snap.query('SELECT key FROM objects ORDER BY key').all() as { key: string }[]
    ).map((r) => r.key);
    const counts = {
      sessions: count('sessions'),
      items: count('items'),
      objects: keys.length,
      files: 0,
      fileBytes: 0,
      databaseBytes: statSync(copy).size,
    };
    const schemaVersion = (snap.query('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    snap.close();
    const files: TarEntry[] = [];
    for (const key of keys) {
      const path = join(home, 'files', key);
      if (normalize(key).startsWith('..') || key.includes('\0')) continue;
      try {
        const st = statSync(path);
        if (!st.isFile()) continue;
        files.push({
          path: `files/${key}`,
          size: st.size,
          mtime: st.mtimeMs,
          source: { file: path },
        });
        counts.files++;
        counts.fileBytes += st.size;
      } catch {
        // listed but gone: left out
      }
    }
    // The projects' folders: the owner's section instructions, read as they are now.
    let projectCount = 0;
    for (const rel of projectFiles(home)) {
      const path = join(home, rel);
      try {
        const st = statSync(path);
        files.push({ path: rel, size: st.size, mtime: st.mtimeMs, source: { file: path } });
        projectCount++;
      } catch {
        // gone meanwhile: left out
      }
    }
    const manifest: BackupManifest = {
      format: 'vitrine-backup',
      formatVersion: 1,
      createdAt: at,
      host: HOST,
      vitrineVersion: packageJson.version,
      schemaVersion,
      counts: { ...counts, projectFiles: projectCount },
    };
    const bytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
    const entries: TarEntry[] = [
      { path: BACKUP_MANIFEST, size: bytes.length, mtime: at, source: { bytes } },
      { path: BACKUP_DB, size: counts.databaseBytes, mtime: at, source: { file: copy } },
      ...files,
    ];
    return { manifest, entries, size: tarSize(entries), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Writes a backup archive to `out`. */
export async function writeBackup(db: Db, home: string, out: string): Promise<BackupManifest> {
  const snap = snapshot(db, home);
  const partial = `${out}.partial`;
  try {
    mkdirSync(dirname(out), { recursive: true });
    const fd = openSync(partial, 'w', 0o600);
    try {
      for await (const chunk of tarChunks(snap.entries)) writeSync(fd, chunk);
    } finally {
      closeSync(fd);
    }
    renameSync(partial, out);
    return snap.manifest;
  } finally {
    rmSync(partial, { force: true });
    snap.dispose();
  }
}

/** The archive as a stream, for a download; the snapshot is removed when it ends or is cancelled. */
export function backupStream(
  db: Db,
  home: string,
): { snap: Snapshot; stream: ReadableStream<Uint8Array> } {
  const snap = snapshot(db, home);
  const chunks = tarChunks(snap.entries);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    snap.dispose();
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done) {
          finish();
          controller.close();
        } else controller.enqueue(next.value);
      } catch (error) {
        finish();
        controller.error(error);
      }
    },
    async cancel() {
      finish();
      await chunks.return(undefined);
    },
  });
  return { snap, stream };
}

// ---------------------------------------------------------------- restore

/** True when the store holds a session, an item or any stored file. */
export function storeInUse(home: string): boolean {
  for (const folder of ['files', 'projects']) {
    const path = join(home, folder);
    if (existsSync(path) && readdirSync(path).length > 0) return true;
  }
  const path = join(home, BACKUP_DB);
  if (!existsSync(path)) return false;
  const db = new Database(path, { readonly: true });
  try {
    for (const table of ['sessions', 'items']) {
      const exists = db
        .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (exists && (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n > 0) {
        return true;
      }
    }
    return false;
  } finally {
    db.close();
  }
}

function readManifest(fd: number): BackupManifest {
  const first = tarEntries(fd).next();
  if (first.done || first.value.path !== BACKUP_MANIFEST || first.value.size > 1_000_000) {
    throw new BackupError('not a Vitrine backup: it does not start with manifest.json');
  }
  const chunks: Uint8Array[] = [];
  copyEntry(fd, first.value, (chunk) => chunks.push(Uint8Array.from(chunk)));
  let manifest: unknown;
  try {
    manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BackupError('not a Vitrine backup: manifest.json is not JSON');
  }
  const m = manifest as Partial<BackupManifest> | null;
  if (
    m?.format !== 'vitrine-backup' ||
    m.formatVersion !== 1 ||
    typeof m.schemaVersion !== 'number'
  ) {
    throw new BackupError('not a Vitrine backup this version can read');
  }
  return m as BackupManifest;
}

export interface Restored {
  manifest: BackupManifest;
  /** The migrations the archive's database had, and has now. */
  schemaFrom: number;
  schemaTo: number;
  files: number;
  /** Where the replaced store went (--force on a store in use); null when nothing was replaced. */
  keptIn: string | null;
}

/** Reads an archive's manifest without restoring anything. */
export function backupManifest(file: string): BackupManifest {
  const fd = openSync(file, 'r');
  try {
    return readManifest(fd);
  } catch (error) {
    if (error instanceof TarError) throw new BackupError(`not a Vitrine backup: ${error.message}`);
    throw error;
  } finally {
    closeSync(fd);
  }
}

/**
 * Restores an archive into the store at `home`. Refuses a store in use unless
 * `force`; then the old database and files move to before-restore-<time>/.
 */
export function restoreBackup(file: string, home: string, { force = false } = {}): Restored {
  const fd = openSync(file, 'r');
  const at = Date.now();
  const staging = join(home, `.restore-${stamp(at)}-${process.pid}`);
  try {
    const manifest = readManifest(fd);
    if (manifest.schemaVersion > SCHEMA_VERSION) {
      throw new BackupError(
        `the backup comes from a newer Vitrine (${manifest.vitrineVersion}, schema ` +
          `${manifest.schemaVersion}); update this one (schema ${SCHEMA_VERSION}) first`,
      );
    }
    if (storeInUse(home) && !force) {
      throw new BackupError(
        `the store in ${home} already holds sessions or files; --force replaces it ` +
          '(the current one is kept in before-restore-<time>/)',
      );
    }
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(join(staging, 'files'), { recursive: true });
    let files = 0;
    let sawDb = false;
    for (const entry of tarEntries(fd)) {
      if (entry.path === BACKUP_MANIFEST) continue;
      const clean = normalize(entry.path);
      const allowed =
        clean === BACKUP_DB ||
        ((clean.startsWith('files/') || clean.startsWith('projects/')) &&
          !clean.split('/').includes('..'));
      if (!allowed || clean.includes('\0')) {
        throw new BackupError(`not a Vitrine backup: unexpected entry ${entry.path}`);
      }
      const target = join(staging, clean);
      mkdirSync(dirname(target), { recursive: true });
      const out = openSync(target, 'w', 0o600);
      try {
        copyEntry(fd, entry, (chunk) => writeSync(out, chunk));
      } finally {
        closeSync(out);
      }
      if (clean === BACKUP_DB) sawDb = true;
      else if (clean.startsWith('files/')) files++;
    }
    if (!sawDb) throw new BackupError(`not a Vitrine backup: no ${BACKUP_DB} in it`);

    let keptIn: string | null = null;
    const current = [BACKUP_DB, `${BACKUP_DB}-wal`, `${BACKUP_DB}-shm`, 'files', 'projects'].filter(
      (name) => existsSync(join(home, name)),
    );
    if (current.length > 0) {
      keptIn = join(home, `before-restore-${stamp(at)}`);
      mkdirSync(keptIn, { recursive: true });
      for (const name of current) renameSync(join(home, name), join(keptIn, name));
    }
    renameSync(join(staging, BACKUP_DB), join(home, BACKUP_DB));
    renameSync(join(staging, 'files'), join(home, 'files'));
    if (existsSync(join(staging, 'projects'))) {
      renameSync(join(staging, 'projects'), join(home, 'projects'));
    }
    // Opening runs the migrations an older archive lacks.
    const db = open(join(home, BACKUP_DB));
    const schemaTo = (db.sqlite.query('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    db.sqlite.close();
    return { manifest, schemaFrom: manifest.schemaVersion, schemaTo, files, keptIn };
  } catch (error) {
    if (error instanceof TarError) throw new BackupError(`not a Vitrine backup: ${error.message}`);
    throw error;
  } finally {
    closeSync(fd);
    rmSync(staging, { recursive: true, force: true });
  }
}
