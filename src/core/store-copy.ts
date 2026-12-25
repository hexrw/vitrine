// The copy of the database an update keeps before the new build moves its schema on: a migration
// only goes forward, so the copy is the way back to the data as it was (an older build runs on the
// newer schema without it: docs/releasing.md, "Rolling back"). `vitrine backup --before-update` makes it, and install.sh runs
// that with the new code before the new binary is in place: from then on any hook or command of any
// session opens the store with it, and so migrates it.
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { vacuumInto } from './backup.ts';
import { SCHEMA_VERSION, userVersion } from './db.ts';
import { copiesDir, dbPath } from './paths.ts';

/** How many copies stay in <data>/backups/: the newest. */
export const COPIES_KEPT = 3;

/** `vitrine-schema-<the schema it has>-<UTC time>.db`; `-2`, `-3`… for more in one second. */
const COPY = /^vitrine-schema-\d+-(\d{8}T\d{6})(?:-(\d+))?\.db$/;

export interface StoreCopy {
  path: string;
  /** The schema the copy has. */
  from: number;
  /** The schema the new build moves the database to. */
  to: number;
}

/** The copies in the folder, oldest first; nothing else that is there. */
export function storeCopies(dir = copiesDir()): string[] {
  if (!existsSync(dir)) return [];
  const found: { name: string; at: string; n: number }[] = [];
  for (const name of readdirSync(dir)) {
    const m = COPY.exec(name);
    const at = m?.[1];
    if (at) found.push({ name, at, n: Number(m?.[2] ?? 1) });
  }
  return found
    .sort((a, b) => (a.at === b.at ? a.n - b.n : a.at < b.at ? -1 : 1))
    .map((c) => c.name);
}

function freeName(dir: string, from: number, now: number): string {
  const time = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  for (let n = 1; ; n++) {
    const name = `vitrine-schema-${from}-${time}${n === 1 ? '' : `-${n}`}.db`;
    if (!existsSync(join(dir, name))) return name;
  }
}

/** Writes the copy under a name of its own first, so one cut short never passes for a copy. */
function writeCopy(sqlite: Database, dir: string, name: string): void {
  const part = join(dir, `.${name}.part`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    rmSync(part, { force: true });
    vacuumInto({ sqlite }, part);
    renameSync(part, join(dir, name));
  } catch (error) {
    try {
      rmSync(part, { force: true });
      rmSync(`${part}-journal`, { force: true });
    } catch {
      // Nothing to remove where nothing could be written: the first error says why.
    }
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`the database could not be copied to ${dir} before the update: ${why}`);
  }
}

/**
 * Copies the database when a build of schema `to` would migrate it, and drops all but the newest
 * three copies; null when there is nothing to copy: no store yet, or one at `to` or newer. Throws
 * when the copy fails. It never migrates: the file is opened here, not through open(). A dry run
 * writes nothing and says what it would make.
 */
export function copyBeforeUpdate({
  dryRun = false,
  to = SCHEMA_VERSION,
  now = Date.now(),
}: {
  dryRun?: boolean;
  to?: number;
  now?: number;
} = {}): StoreCopy | null {
  const path = dbPath();
  if (!existsSync(path)) return null;
  // Not `readonly`: SQLite cannot always open a WAL database so while no process has it open.
  const sqlite = new Database(path, { readwrite: true });
  try {
    sqlite.exec('PRAGMA busy_timeout = 15000');
    const from = userVersion(sqlite);
    if (from >= to) return null;
    const dir = copiesDir();
    const name = freeName(dir, from, now);
    if (!dryRun) {
      writeCopy(sqlite, dir, name);
      for (const old of storeCopies(dir).slice(0, -COPIES_KEPT)) rmSync(join(dir, old));
    }
    return { path: join(dir, name), from, to };
  } finally {
    sqlite.close();
  }
}

/** The installer's line about it, after its own "changed: " or "would change: ". */
export const copyLine = ({ path, from, to }: StoreCopy): string =>
  `a copy of the database, ${path}, before its schema moves from ${from} to ${to}`;
