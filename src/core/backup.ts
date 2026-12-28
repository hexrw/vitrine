// Backups: one tar archive holding manifest.json, a consistent snapshot of the
// database (VACUUM INTO: one read transaction, so writers are never blocked),
// every file the snapshot's objects table lists and the projects' folders
// (projects/: the project sections' instructions), the applied improvements' backups
// (improvements/backups/), and the vault's file as it is
// on disk, encrypted (vault/vault.json, docs/vault.md). Restore refuses a store
// that already holds sessions or files unless told to, keeps what it replaces
// in before-restore-<time>/, and migrates an older archive's database by
// opening it.
import { Database } from 'bun:sqlite';
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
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
import { backupFiles } from './improve-apply.ts';
import { HOST } from './paths.ts';
import { projectFiles } from './project-sections.ts';
import { copyEntry, type TarEntry, TarError, tarChunks, tarEntries, tarSize } from './tar.ts';

export const BACKUP_DB = 'vitrine.db';
export const BACKUP_MANIFEST = 'manifest.json';
/**
 * The vault's file in the data folder and in an archive (src/core/vault/file.ts writes it). It is
 * taken as it is, sealed: never opened, never decrypted, and a restore puts it back locked.
 */
export const BACKUP_VAULT = 'vault/vault.json';

/** Bad input or a refused restore: the message says what to do. */
export class BackupError extends Error {}

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');

/**
 * A new, empty folder at `path`, or at `path-2`, `path-3`… when one is there already: two
 * restores in the same second must not put what they keep into one folder.
 */
function freshFolder(path: string): string {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? path : `${path}-${n}`;
    try {
      mkdirSync(candidate);
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

const ARCHIVES = `vitrine-backup-${HOST}-`;
export const backupName = (at = Date.now()) => `${ARCHIVES}${stamp(at)}.tar`;

/**
 * Removes this computer's archives in `dir` but the `keep` newest, by the time in their names, and
 * what a backup stopped half-way left there more than a day ago. Only files named as backupName
 * names them: another computer's archives and anything else in the folder stay. Returns the names.
 */
export function pruneBackups(dir: string, keep: number, now = Date.now()): string[] {
  const ours = readdirSync(dir).filter(
    (name) =>
      name.startsWith(ARCHIVES) &&
      /^\d{8}T\d{6}\.tar(\.partial)?$/.test(name.slice(ARCHIVES.length)),
  );
  const whole = ours.filter((name) => name.endsWith('.tar')).sort();
  const yesterday = `${backupName(now - 86_400_000)}.partial`;
  const old = [
    ...whole.slice(0, Math.max(0, whole.length - keep)),
    ...ours.filter((name) => name.endsWith('.partial') && name < yesterday),
  ];
  for (const name of old) rmSync(join(dir, name), { force: true });
  return old;
}

export interface Snapshot {
  manifest: BackupManifest;
  entries: TarEntry[];
  /** The archive's size in bytes. */
  size: number;
  /** Closes the database snapshot; call it once the archive is written. Safe to call twice. */
  dispose(): void;
}

/** A snapshot's temporary copy in the data folder, or a restore's staging folder: `<stamp>-<pid>`. */
const TEMPORARY = /^\.(backup|restore)-\d{8}T\d{6}-(\d+)(\.db(-journal|-wal|-shm)?)?$/;

/** The copy and the files SQLite may keep beside it. */
const removeCopy = (copy: string) => {
  for (const suffix of ['', '-journal', '-wal', '-shm'])
    rmSync(`${copy}${suffix}`, { force: true });
};

/**
 * Copies the database into `copy` with VACUUM INTO (one read transaction: writers are never
 * blocked), readable by its owner only. SQLite makes a new database 0644 less the umask, and
 * refuses a file that already exists, even an empty one made 0600 first; so the umask is narrowed
 * for the statement, which runs synchronously.
 */
export function vacuumInto(db: Pick<Db, 'sqlite'>, copy: string): void {
  const umask = process.umask(0o077);
  try {
    db.sqlite.query('VACUUM INTO ?').run(copy);
  } finally {
    process.umask(umask);
  }
}

/** What a snapshot's database holds, read from its copy. */
function readCopy(copy: string) {
  const snap = new Database(copy, { readonly: true });
  try {
    const count = (table: string) =>
      (snap.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    const keys = (
      snap.query('SELECT key FROM objects ORDER BY key').all() as { key: string }[]
    ).map((r) => r.key);
    const schemaVersion = (snap.query('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    return { sessions: count('sessions'), items: count('items'), keys, schemaVersion };
  } finally {
    snap.close();
  }
}

/**
 * Takes a snapshot of the store for an archive: the database copied with VACUUM INTO, and the
 * files its objects table lists (those still on disk). The copy is opened and removed from the
 * data folder at once: the open file keeps its bytes until dispose(), and nothing is left behind
 * however the archive ends (a download given up, a HEAD request, the process stopped).
 */
export function snapshot(db: Db, home: string): Snapshot {
  const at = Date.now();
  const copy = join(home, `.backup-${stamp(at)}-${process.pid}.db`);
  removeCopy(copy);
  let fd: number;
  let read: ReturnType<typeof readCopy>;
  try {
    vacuumInto(db, copy);
    read = readCopy(copy);
    fd = openSync(copy, 'r');
  } finally {
    removeCopy(copy);
  }
  // The vault's file, opened now: it is only ever replaced whole (a temporary file renamed over
  // it), so the open descriptor holds one complete version even if it is written again meanwhile.
  let vaultFd: number | null = null;
  try {
    vaultFd = openSync(join(home, BACKUP_VAULT), 'r');
  } catch {
    // no vault set up: nothing to take
  }
  let open = true;
  const dispose = () => {
    if (!open) return;
    open = false;
    closeSync(fd);
    if (vaultFd !== null) closeSync(vaultFd);
  };
  try {
    const counts = {
      sessions: read.sessions,
      items: read.items,
      objects: read.keys.length,
      files: 0,
      fileBytes: 0,
      databaseBytes: fstatSync(fd).size,
    };
    const files: TarEntry[] = [];
    for (const key of read.keys) {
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
    for (const rel of [...projectFiles(home), ...backupFiles(home)]) {
      const path = join(home, rel);
      try {
        const st = statSync(path);
        files.push({ path: rel, size: st.size, mtime: st.mtimeMs, source: { file: path } });
        projectCount++;
      } catch {
        // gone meanwhile: left out
      }
    }
    let vaultBytes = 0;
    if (vaultFd !== null) {
      vaultBytes = fstatSync(vaultFd).size;
      files.push({ path: BACKUP_VAULT, size: vaultBytes, mtime: at, source: { fd: vaultFd } });
    }
    const manifest: BackupManifest = {
      format: 'vitrine-backup',
      formatVersion: 1,
      createdAt: at,
      host: HOST,
      vitrineVersion: packageJson.version,
      schemaVersion: read.schemaVersion,
      counts: { ...counts, projectFiles: projectCount, vaultBytes },
    };
    const bytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
    const entries: TarEntry[] = [
      { path: BACKUP_MANIFEST, size: bytes.length, mtime: at, source: { bytes } },
      { path: BACKUP_DB, size: counts.databaseBytes, mtime: at, source: { fd } },
      ...files,
    ];
    return { manifest, entries, size: tarSize(entries), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/**
 * Removes what a snapshot or a restore left in the data folder when its process stopped before
 * cleaning up (the server calls it as it starts). A process that still runs keeps its own.
 */
export function sweepTemporary(home: string): string[] {
  let names: string[];
  try {
    names = readdirSync(home);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    const pid = Number(TEMPORARY.exec(name)?.[2]);
    if (!pid || alive(pid)) continue;
    rmSync(join(home, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/** Whether a process runs by this id (one of another user's counts). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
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

/**
 * The archive as a stream, for a download. The snapshot is closed when the stream ends, when it
 * is cancelled, or when `signal` aborts (the client went away: Bun does not always cancel a body
 * it has stopped sending).
 */
export function backupStream(
  db: Db,
  home: string,
  signal?: AbortSignal,
): { snap: Snapshot; stream: ReadableStream<Uint8Array> } {
  const snap = snapshot(db, home);
  const chunks = tarChunks(snap.entries);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    signal?.removeEventListener('abort', finish);
    // The archive ends before its file is closed, so nothing reads the closed descriptor.
    void chunks.return(undefined);
    snap.dispose();
  };
  if (signal?.aborted) finish();
  else signal?.addEventListener('abort', finish, { once: true });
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
    cancel() {
      finish();
    },
  });
  return { snap, stream };
}

// ---------------------------------------------------------------- restore

/** True when the store holds a session, an item, any stored file or a vault. */
export function storeInUse(home: string): boolean {
  if (existsSync(join(home, BACKUP_VAULT))) return true;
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
  /** The archive held the vault's file and it is back in place, locked. */
  vault: boolean;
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
    let sawVault = false;
    for (const entry of tarEntries(fd)) {
      if (entry.path === BACKUP_MANIFEST) continue;
      const clean = normalize(entry.path);
      const allowed =
        clean === BACKUP_DB ||
        clean === BACKUP_VAULT ||
        ((clean.startsWith('files/') ||
          clean.startsWith('projects/') ||
          clean.startsWith('improvements/backups/')) &&
          !clean.split('/').includes('..'));
      if (!allowed || clean.includes('\0')) {
        throw new BackupError(`not a Vitrine backup: unexpected entry ${entry.path}`);
      }
      const target = join(staging, clean);
      // The vault's folder as the vault makes it: 0700.
      mkdirSync(dirname(target), {
        recursive: true,
        ...(clean === BACKUP_VAULT || clean.startsWith('improvements/') ? { mode: 0o700 } : {}),
      });
      const out = openSync(target, 'w', 0o600);
      try {
        copyEntry(fd, entry, (chunk) => writeSync(out, chunk));
      } finally {
        closeSync(out);
      }
      if (clean === BACKUP_DB) sawDb = true;
      else if (clean === BACKUP_VAULT) sawVault = true;
      else if (clean.startsWith('files/')) files++;
    }
    if (!sawDb) throw new BackupError(`not a Vitrine backup: no ${BACKUP_DB} in it`);

    let keptIn: string | null = null;
    // The vault's folder is replaced only by an archive that holds a vault; otherwise it stays.
    const current = [
      BACKUP_DB,
      `${BACKUP_DB}-wal`,
      `${BACKUP_DB}-shm`,
      'files',
      'projects',
      'improvements',
      ...(sawVault ? ['vault'] : []),
    ].filter((name) => existsSync(join(home, name)));
    if (current.length > 0) {
      keptIn = freshFolder(join(home, `before-restore-${stamp(at)}`));
      for (const name of current) renameSync(join(home, name), join(keptIn, name));
    }
    renameSync(join(staging, BACKUP_DB), join(home, BACKUP_DB));
    renameSync(join(staging, 'files'), join(home, 'files'));
    if (existsSync(join(staging, 'projects'))) {
      renameSync(join(staging, 'projects'), join(home, 'projects'));
    }
    // The applied improvements' backups (src/core/improve-apply.ts): folders 0700, files 0600.
    if (existsSync(join(staging, 'improvements'))) {
      renameSync(join(staging, 'improvements'), join(home, 'improvements'));
    }
    if (sawVault) {
      // As the vault writes it: folder 0700, file 0600. It stays locked until the master
      // password or the recovery key opens it; nothing here reads it.
      renameSync(join(staging, 'vault'), join(home, 'vault'));
      chmodSync(join(home, 'vault'), 0o700);
    }
    // Opening runs the migrations an older archive lacks.
    const db = open(join(home, BACKUP_DB));
    const schemaTo = (db.sqlite.query('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    db.sqlite.close();
    return {
      manifest,
      schemaFrom: manifest.schemaVersion,
      schemaTo,
      files,
      keptIn,
      vault: sawVault,
    };
  } catch (error) {
    if (error instanceof TarError) throw new BackupError(`not a Vitrine backup: ${error.message}`);
    throw error;
  } finally {
    closeSync(fd);
    rmSync(staging, { recursive: true, force: true });
  }
}
