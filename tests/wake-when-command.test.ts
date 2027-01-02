// `vitrine wake --when-...` and `vitrine wake-check` as a session runs them (src/cli/wake-when.ts):
// what is set and said, what is refused with why, something that has happened already, a check run in
// the session's folder with its markers and no other variable, a forge's tool found, missing and
// refusing, --list and --cancel. The forge's tool is a fake `gh` on the PATH; no network.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from 'bun:test';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { getSchedule, openWakes } from '../src/core/schedule-store.ts';
import { ensureSession } from '../src/core/store.ts';
import { readWait } from '../src/core/wake-when.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const SID = 'wait-session-0001';
const cli = makeCli('vitrine-wake-when-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const HOUR = 3_600_000;
const work = join(cli.home, 'work', 'shop');
const bin = join(cli.home, 'bin');
let db: Db;
let hostedId = '';

const as =
  (command: string) =>
  (args: string[], env: Record<string, string> = {}) =>
    cli.run([command, ...args], {
      cwd: work,
      env: { VITRINE_TERMINAL: hostedId, PATH: `${bin}:${process.env.PATH ?? ''}`, ...env },
    });
const wake = as('wake');
const check = as('wake-check');
const only = () => {
  const rows = openWakes(db, null);
  expect(rows).toHaveLength(1);
  return rows[0] as NonNullable<(typeof rows)[0]>;
};
/** A gh that prints this and exits so. */
function gh(stdout: string, code = 0, stderr = '') {
  const file = join(bin, 'gh');
  writeFileSync(join(bin, 'answer'), stdout);
  writeFileSync(
    file,
    `#!/bin/sh\necho "$@" > "${bin}/asked"\ncat "${bin}/answer"\necho "${stderr}" >&2\nexit ${code}\n`,
  );
  chmodSync(file, 0o755);
}
/** A PATH with git alone: the folder git is in may hold a gh as well. */
function gitOnly(): string {
  const dir = join(cli.home, 'git-only');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nexec '${Bun.which('git')}' "$@"\n`, { mode: 0o755 });
  return dir;
}

beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const args of [
    ['init', '-q'],
    ['remote', 'add', 'origin', 'https://github.com/example/shop.git'],
  ]) {
    await Bun.spawn(['git', '-C', work, ...args], { stdout: 'ignore', stderr: 'ignore' }).exited;
  }
  db = open();
  ensureSession(db, SID, { cwd: work });
  hostedId = createHosted(db, {
    cwd: work,
    title: 'Shop',
    origin: 'new',
    state: 'running',
    claudeSessionId: SID,
  }).id;
});
beforeEach(() => db.sqlite.exec('DELETE FROM schedules'));
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

describe('a file', () => {
  test('is waited for until it appears, twelve hours at most', async () => {
    const r = await wake(['--when-file', 'out/report.csv', 'Read the report']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('waits for out/report.csv to appear, until ');
    expect(r.out).toContain('(12 h at most), as it is. Now: it is not there yet.');
    expect(r.out).toContain('Vitrine looks by itself, no model running.');
    const row = only();
    expect(row).toMatchObject({ action: 'wake', targetId: hostedId, note: 'Read the report' });
    expect(readWait(row)).toMatchObject({ on: { kind: 'file', mark: null }, result: null });
    expect(Math.abs((row.nextAt ?? 0) - Date.now() - 12 * HOUR)).toBeLessThan(60_000);

    const listed = await wake(['--list']);
    expect(listed.out).toContain('waits for out/report.csv to appear, until ');
    const gone = await wake(['--cancel', row.id]);
    expect(gone.out).toContain(`cancelled ${row.id} (waited for out/report.csv to appear)`);
    expect(getSchedule(db, row.id)?.state).toBe('cancelled');
  });

  test('outside the session’s folder is refused', async () => {
    for (const path of ['../elsewhere', '/etc/hosts']) {
      const r = await wake(['--when-file', path, 'x']);
      expect(r.code).toBe(1);
      expect(r.err).toContain('is not inside this session’s folder or its worktree');
    }
    expect(openWakes(db, null)).toEqual([]);
  });
});

describe('a pull request', () => {
  test('its checks while they run; ended already sets nothing and says how they ended', async () => {
    const checks = (conclusion: string) =>
      JSON.stringify({
        state: 'OPEN',
        statusCheckRollup: [
          { name: 'unit', status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion },
        ],
      });
    gh(checks(''));
    const r = await wake(['--when-pr', '12', '--by', '6h', 'Fix what failed']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('waits for the checks of pull request 12, until ');
    expect(r.out).toContain('Now: 1 of 1 checks still run.');
    expect(await Bun.file(join(bin, 'asked')).text()).toBe(
      'pr view 12 --json state,statusCheckRollup\n',
    );
    db.sqlite.exec('DELETE FROM schedules');
    gh(checks('FAILURE'));
    const done = await wake(['--when-pr', '#12', 'Fix what failed']);
    expect(done.code).toBe(4);
    expect(done.out).toContain(
      'Nothing set, for it has happened already: the checks ended: 1 failed (unit). Go on now.',
    );
    expect(openWakes(db, null)).toEqual([]);
  });

  test('refused with why: no such state, closed, the tool’s own words, no tool', async () => {
    gh(JSON.stringify({ state: 'CLOSED' }));
    expect((await wake(['--when-pr', '12', 'eaten', 'x'])).err).toContain(
      '--when-pr: one of checks, merged, comment, got ',
    );
    const closed = await wake(['--when-pr', '12', 'merged', 'Deploy']);
    expect(closed.err).toContain('it cannot happen: it was closed without being merged');
    gh('', 1, 'gh auth login first');
    const out = await wake(['--when-pr', '12', 'Deploy']);
    expect(out.code).toBe(1);
    expect(out.err).toContain('refused, for it cannot be looked at: gh: gh auth login first');
    const none = await wake(['--when-pr', '12', 'Deploy'], { PATH: gitOnly() });
    expect(none.err).toContain('the GitHub CLI (gh) is not installed');
    expect((await wake(['--when-pr', '--web', 'x'])).code).not.toBe(0);
    expect(openWakes(db, null)).toEqual([]);
  });
});

describe('a check command', () => {
  test('vitrine wake never takes one: it says which command does', async () => {
    const r = await wake(['--when-exit', 'touch ran', 'x']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('vitrine wake-check "<command>" "<note>"');
    expect(await Bun.file(join(work, 'ran')).exists()).toBe(false);
  });

  test('runs in the folder with the session’s markers and nothing else, its last lines kept', async () => {
    const command = 'env | grep -E "VITRINE|TOKEN"; pwd; exit 3';
    const r = await check([command, 'Go on', '--every', '2m'], { API_TOKEN: 'secret' });
    expect(r.code).toBe(0);
    expect(r.out).toContain(`waits for “${command}” to succeed, until `);
    const wait = readWait(only());
    expect(wait).toMatchObject({ on: { kind: 'command', everyMs: 120_000 }, trouble: false });
    expect(wait?.said).toStartWith('it exited 3\n');
    expect(wait?.said).toContain('work/shop');
    expect(wait?.said).toContain(`VITRINE_TERMINAL=${hostedId}`);
    expect(JSON.stringify(wait)).not.toContain('secret');
  });

  test('0 already sets nothing; one that cannot run, or may not, is refused', async () => {
    expect((await check(['true', 'Go on'])).code).toBe(4);
    const missing = await check(['no-such-tool --done', 'Go on']);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('the shell could not run it (exit 127)');
    const never = await check(['rm -rf build', 'Go on']);
    expect(never.err).toContain('which Vitrine never runs by itself');
    const model = await check(['claude -p "done?"', 'Go on']);
    expect(model.err).toContain('it starts Claude');
    expect((await check(['false', 'Go on', '--every', '5s'])).err).toContain('at least 30 seconds');
    expect(openWakes(db, null)).toEqual([]);
  });
});

test('one thing at a time, a last moment within seven days, and never itself', async () => {
  const both = await wake(['--when-file', 'a', '--when-run', '7', 'x']);
  expect(both.err).toContain('give one of --when-file and --when-run, not both');
  const timed = await wake(['--in', '2h', '--when-file', 'a', 'x']);
  expect(timed.err).toContain('its last moment is --by');
  expect((await wake(['--in', '2h', '--by', '3h', 'x'])).err).toContain('--by is the last moment');
  expect((await wake(['--when-file', 'a', '--by', '8d', 'x'])).err).toContain('at most 7 days');
  expect((await wake(['--when-session', hostedId, 'x'])).err).toContain('cannot wait for itself');
  expect((await wake(['--when-session', 'nobody-here', 'x'])).err).toContain('no session');
  expect(openWakes(db, null)).toEqual([]);
});
