// The copy of the database an update keeps (src/core/store-copy.ts), through the command
// install.sh runs, `vitrine backup --before-update`: made only when this build would migrate the
// store, the last three kept, nothing without a store. A store from a newer Vitrine opens, and
// `vitrine doctor` warns of it in one line.
import { Database } from 'bun:sqlite';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open, SCHEMA_VERSION } from '../src/core/db.ts';
import { copyBeforeUpdate, copyLine, storeCopies } from '../src/core/store-copy.ts';
import { makeCli } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-copy-'));
const was = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;
const db = join(HOME, 'vitrine.db');
const backups = join(HOME, 'backups');
const T0 = Date.UTC(2026, 11, 3, 10, 15, 0);

afterAll(() => {
  if (was === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = was;
  rmSync(HOME, { recursive: true, force: true });
});

const versionOf = (path: string): number => {
  const file = new Database(path);
  const row = file.query('PRAGMA user_version').get() as { user_version: number };
  file.close();
  return row.user_version;
};

/** A store at `version`, with one session in it. */
const storeAt = (path: string, version: number) => {
  const made = open(path);
  made.sqlite.exec("INSERT INTO sessions (id, name) VALUES ('s1', 'Kept')");
  made.sqlite.exec(`PRAGMA user_version = ${version}`);
  made.sqlite.close();
};

describe('copyBeforeUpdate', () => {
  beforeEach(() => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${db}${suffix}`, { force: true });
    rmSync(backups, { recursive: true, force: true });
  });

  test('without a store, or with one at this schema, there is nothing to copy', () => {
    expect(copyBeforeUpdate()).toBeNull();
    storeAt(db, SCHEMA_VERSION);
    expect(copyBeforeUpdate()).toBeNull();
    expect(existsSync(backups)).toBe(false);
  });

  test('an older store is copied as it is, named by its schema and the time, for its owner only', () => {
    storeAt(db, SCHEMA_VERSION - 1);
    const made = copyBeforeUpdate({ now: T0 });
    const path = join(backups, `vitrine-schema-${SCHEMA_VERSION - 1}-20261203T101500.db`);
    expect(made).toEqual({ path, from: SCHEMA_VERSION - 1, to: SCHEMA_VERSION });
    expect(versionOf(path)).toBe(SCHEMA_VERSION - 1);
    const copy = new Database(path);
    expect(copy.query('SELECT name FROM sessions').all()).toEqual([{ name: 'Kept' }]);
    copy.close();
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(backups).mode & 0o777).toBe(0o700);
    // The store itself is not migrated by it.
    expect(versionOf(db)).toBe(SCHEMA_VERSION - 1);
    expect(made && copyLine(made)).toBe(
      `a copy of the database, ${path}, before its schema moves from ${SCHEMA_VERSION - 1} to ${SCHEMA_VERSION}`,
    );
  });

  test('the last three are kept, two in one second apart, and nothing else there is touched', () => {
    storeAt(db, SCHEMA_VERSION - 1);
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, 'mine.db'), 'not ours');
    for (const at of [T0, T0 + 1000, T0 + 2000, T0 + 2000]) copyBeforeUpdate({ now: at });
    const name = (time: string) => `vitrine-schema-${SCHEMA_VERSION - 1}-${time}.db`;
    expect(storeCopies()).toEqual([
      name('20261203T101501'),
      name('20261203T101502'),
      name('20261203T101502-2'),
    ]);
    expect(readdirSync(backups).sort()).toEqual(['mine.db', ...storeCopies()].sort());
  });

  test('a dry run names the copy and writes nothing', () => {
    storeAt(db, SCHEMA_VERSION - 1);
    expect(copyBeforeUpdate({ dryRun: true, now: T0 })?.path).toContain('20261203T101500.db');
    expect(existsSync(backups)).toBe(false);
  });

  test('a copy that cannot be written throws, saying where; a newer store needs none', () => {
    storeAt(db, SCHEMA_VERSION - 1);
    writeFileSync(backups, 'a file where the folder should be');
    expect(() => copyBeforeUpdate()).toThrow(`could not be copied to ${backups}`);
    rmSync(backups);
    expect(copyBeforeUpdate({ to: SCHEMA_VERSION - 2 })).toBeNull();
    expect(existsSync(backups)).toBe(false);
  });
});

describe('the commands', () => {
  const cli = makeCli('vitrine-copy-cli-', 'copy-1');
  afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
  const move = (version: number) => {
    const file = new Database(join(cli.home, 'vitrine.db'));
    file.exec(`PRAGMA user_version = ${version}`);
    file.close();
  };

  test('backup --before-update prints one line for a copy and none when none is due', async () => {
    const none = await cli.run(['backup', '--before-update']);
    expect(none).toMatchObject({ code: 0, out: '', err: '' });
    expect(existsSync(join(cli.home, 'vitrine.db'))).toBe(false);
    expect((await cli.run(['note', 'hello', '-t', 'A note'])).code).toBe(0);
    expect(await cli.run(['backup', '--before-update'])).toMatchObject({ code: 0, out: '' });
    move(SCHEMA_VERSION - 1);
    const made = await cli.run(['backup', '--before-update']);
    expect(made.code).toBe(0);
    expect(made.out.trim().split('\n')).toHaveLength(1);
    expect(made.out).toContain(join(cli.home, 'backups', `vitrine-schema-${SCHEMA_VERSION - 1}-`));
    expect((await cli.run(['backup', 'x.tar', '--before-update'])).code).toBe(2);
    expect((await cli.run(['backup', '--dry-run'])).code).toBe(2);
    // Six commands as child processes: more than the default 5 s on a slow machine.
  }, 30_000);

  test('a store from a newer Vitrine opens; the doctor warns in one line and still exits 0', async () => {
    move(SCHEMA_VERSION + 1);
    expect(await cli.run(['backup', '--before-update'])).toMatchObject({ code: 0, out: '' });
    expect((await cli.run(['card'])).code).toBe(0);
    // A port nothing answers: never this machine's own board.
    const doctor = () => cli.run(['doctor'], { env: { VITRINE_PORT: '9' } });
    const newer = await doctor();
    expect(newer.code).toBe(0);
    const warned = newer.out.split('\n').filter((l) => l.includes('from a newer Vitrine'));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain(`warning: the store is at schema ${SCHEMA_VERSION + 1}`);
    expect(warned[0]).toContain(`this build knows ${SCHEMA_VERSION}`);
    expect(warned[0]).toContain(join(cli.home, 'backups'));
    move(SCHEMA_VERSION);
    const own = await doctor();
    expect(own.code).toBe(0);
    expect(own.out).not.toContain('from a newer Vitrine');
  }, 30_000);
});
