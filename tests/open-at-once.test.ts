// Two processes that open the same new store at the same moment (src/core/db.ts): the server and a
// hook on a fresh install. Each switches it to write-ahead logging and runs every migration, or
// finds that done; neither may meet "database is locked". Two processes in all, which open one new
// store after another, each at an agreed instant.
import { Database } from 'bun:sqlite';
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SCHEMA_VERSION } from '../src/core/db.ts';
import { child } from './run-cli.ts';

const ROUNDS = 6;
/** Until both processes have started, and between two stores. */
const START_MS = 1000;
const GAP_MS = 250;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-open-at-once-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const OPENER = `
import { open } from ${JSON.stringify(resolve(import.meta.dir, '../src/core/db.ts'))};
const { homes, start } = JSON.parse(process.env.OPEN_AT_ONCE);
const failed = [];
for (const [round, home] of homes.entries()) {
  const at = start + round * ${GAP_MS};
  Bun.sleepSync(Math.max(1, at - Date.now() - 5));
  while (Date.now() < at);
  process.env.VITRINE_HOME = home;
  try {
    open().sqlite.close();
  } catch (error) {
    failed.push(round + ': ' + error.message);
  }
}
console.log(JSON.stringify(failed));
`;

test('two processes open one new store at once, several times, and both succeed', async () => {
  const script = join(root, 'opener.ts');
  writeFileSync(script, OPENER);
  const homes = Array.from({ length: ROUNDS }, (_, round) => join(root, `store-${round}`));
  const env = {
    ...process.env,
    OPEN_AT_ONCE: JSON.stringify({ homes, start: Date.now() + START_MS }),
  };
  const run = () => child([process.execPath, script], { env });
  for (const ran of await Promise.all([run(), run()])) {
    expect(ran.err).toBe('');
    expect(JSON.parse(ran.out)).toEqual([]);
  }
  for (const home of homes) {
    const store = new Database(join(home, 'vitrine.db'));
    expect(store.query('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    store.close();
  }
}, 20_000);
