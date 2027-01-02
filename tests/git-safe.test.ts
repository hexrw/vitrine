// The git the server runs in a folder a session works in (src/core/git.ts): the programs a
// repository's own configuration names are not started by a command that only reads. Each case
// first shows that plain git does start it, so that a git which no longer would is noticed.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Db } from '../src/core/db.ts';
import { git } from '../src/core/diff.ts';
import { configEntries, filtersOff, gitRead, gitTreeEnv, hooksOff } from '../src/core/git.ts';
import { uncommitted } from '../src/core/lifecycle.ts';
import { provenBy } from '../src/core/long/proof.ts';
import { gitTracked } from '../src/server/improve/apply.ts';
import { child } from './run-cli.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-git-safe-')));
const REPO = join(ROOT, 'repo');
const MARK = join(ROOT, 'ran');
const PROGRAM = join(ROOT, 'program.sh');

const AUTHOR = {
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@example.org',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@example.org',
};
const plain = (...args: string[]) =>
  child(['git', ...args], { cwd: REPO, env: { ...process.env, ...AUTHOR } });

/** The file as it was, with another time: git has to read it to tell. */
let minutes = 0;
function touched(name: string) {
  minutes += 1;
  const at = new Date(Date.now() + minutes * 60_000);
  utimesSync(join(REPO, name), at, at);
}

/** Whether the program ran since the last look. */
function ran(): boolean {
  const did = existsSync(MARK);
  rmSync(MARK, { force: true });
  return did;
}

beforeAll(async () => {
  writeFileSync(PROGRAM, `#!/bin/sh\ntouch '${MARK}'\ncat\n`);
  chmodSync(PROGRAM, 0o755);
});
beforeEach(async () => {
  rmSync(REPO, { recursive: true, force: true });
  mkdirSync(REPO);
  await plain('init', '-q', '-b', 'main');
  writeFileSync(join(REPO, 'a.txt'), 'one\n');
  await plain('add', '-A');
  await plain('commit', '-q', '-m', 'first');
  ran();
});
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('a repository whose configuration names a program', () => {
  test('a file watcher is not started', async () => {
    await plain('config', 'core.fsmonitor', PROGRAM);
    await plain('status', '--porcelain');
    expect(ran()).toBe(true);
    expect(await uncommitted(REPO)).toEqual({ lines: [], count: 0 });
    expect((await git(REPO, ['diff', '--numstat', 'HEAD'])).code).toBe(0);
    expect(await gitTracked(join(REPO, 'a.txt'))).toBe(true);
    expect(ran()).toBe(false);
  });

  // A name with a `=` would be cut there on the command line.
  for (const name of ['x', 'a=b']) {
    for (const kind of ['clean', 'process']) {
      test(`a filter named ${name} is not started (${kind})`, async () => {
        await plain('config', `filter.${name}.${kind}`, PROGRAM);
        mkdirSync(join(REPO, '.git', 'info'), { recursive: true });
        writeFileSync(join(REPO, '.git', 'info', 'attributes'), `* filter=${name}\n`);
        touched('a.txt');
        await plain('--no-optional-locks', 'status', '--porcelain');
        expect(ran()).toBe(true);
        await plain('config', `filter.${name}.required`, 'true');
        expect(await uncommitted(REPO)).toEqual({ lines: [], count: 0 });
        writeFileSync(join(REPO, 'a.txt'), 'one\ntwo\n');
        const numbers = await git(REPO, ['diff', '--numstat', 'HEAD']);
        expect(numbers.out.toString('utf8')).toBe('1\t0\ta.txt\n');
        expect(ran()).toBe(false);
      });
    }
  }

  test('a hook is not started, whatever the command writes', async () => {
    mkdirSync(join(REPO, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(REPO, '.git', 'hooks', 'post-index-change'), `#!/bin/sh\ntouch '${MARK}'\n`);
    chmodSync(join(REPO, '.git', 'hooks', 'post-index-change'), 0o755);
    touched('a.txt');
    await plain('status');
    expect(ran()).toBe(true);
    touched('a.txt');
    await child(gitRead(['status']), { cwd: REPO, env: { ...process.env } });
    expect(ran()).toBe(false);
  });

  // git starts such a hook from 2.54 on; what it is told is looked at with any.
  test('nor one the configuration names, by each command that writes an index', async () => {
    await plain('config', 'hook.x.command', PROGRAM);
    await plain('config', 'hook.x.event', 'post-index-change');
    // Stands before the real git and notes the first setting each command is given.
    const bin = join(ROOT, 'bin');
    const log = join(ROOT, 'told');
    mkdirSync(bin);
    writeFileSync(log, '');
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\necho "$* $GIT_CONFIG_KEY_0=$GIT_CONFIG_VALUE_0" >> '${log}'\nexec '${Bun.which('git')}' "$@"\n`,
      { mode: 0o755 },
    );
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    writeFileSync(join(REPO, 'a.txt'), 'one\ntwo\n');
    try {
      const env = { GIT_INDEX_FILE: join(ROOT, 'index') };
      for (const args of [
        ['read-tree', 'HEAD'],
        ['update-index', '--add', 'a.txt'],
        ['write-tree', '--missing-ok'],
      ]) {
        expect([args[0], (await git(REPO, args, { env })).code]).toEqual([args[0], 0]);
        const last = readFileSync(log, 'utf8').trim().split('\n').at(-1);
        expect(last).toEndWith(`${args.join(' ')} hook.x.enabled=false`);
      }
    } finally {
      process.env.PATH = path;
    }
    expect(ran()).toBe(false);
  });

  test('a commit given as proof is looked for here alone, never at a remote', async () => {
    // One that ends at once: git would wait for an answer of one that reads.
    const remote = join(ROOT, 'remote.sh');
    writeFileSync(remote, `#!/bin/sh\ntouch '${MARK}'\n`, { mode: 0o755 });
    await plain('config', 'remote.origin.url', join(ROOT, 'none'));
    await plain('config', 'remote.origin.promisor', 'true');
    await plain('config', 'remote.origin.uploadpack', remote);
    const missing = 'a'.repeat(40);
    await plain('rev-parse', '--verify', '--quiet', `${missing}^{commit}`);
    expect(ran()).toBe(true);
    // Not asked about a commit.
    const db = {} as Db;
    expect(await provenBy(db, 's1', missing, REPO)).toEqual({
      wrong: `no commit ${missing} in ${REPO}`,
    });
    expect(ran()).toBe(false);
    const head = (await plain('rev-parse', 'HEAD')).out.trim();
    expect(await provenBy(db, 's1', head, REPO)).toEqual({ proof: head.slice(0, 12) });
  });
});

test('what changed is still told', async () => {
  writeFileSync(join(REPO, 'a.txt'), 'two\n');
  writeFileSync(join(REPO, 'b.txt'), 'new\n');
  expect(await uncommitted(REPO)).toEqual({ lines: [' M a.txt', '?? b.txt'], count: 2 });
  expect(await uncommitted(ROOT)).toBeNull();
  expect(await uncommitted(join(ROOT, 'none'))).toBeNull();
});

test('a repository whose configuration cannot be read is not read', async () => {
  writeFileSync(join(REPO, '.git', 'config'), '[core\n');
  expect(await gitTreeEnv(REPO)).toBeNull();
  expect(await uncommitted(REPO)).toBeNull();
  expect((await git(REPO, ['diff', 'HEAD'])).code).not.toBe(0);
});

describe('the filters put out of use', () => {
  test('git’s list is read by its scopes', () => {
    expect(
      configEntries(
        'global\0filter.lfs.clean\ngit-lfs clean -- %f\0local\0filter.x.required\0local\0filter.y.clean\na\nb\0',
      ),
    ).toEqual([
      { scope: 'global', key: 'filter.lfs.clean', value: 'git-lfs clean -- %f' },
      { scope: 'local', key: 'filter.x.required', value: '' },
      { scope: 'local', key: 'filter.y.clean', value: 'a\nb' },
    ]);
    expect(configEntries('')).toEqual([]);
  });

  test('the repository’s own go, the owner’s stay', () => {
    const lfs = [
      { scope: 'global', key: 'filter.lfs.clean', value: 'git-lfs clean -- %f' },
      { scope: 'global', key: 'filter.lfs.process', value: 'git-lfs filter-process' },
      { scope: 'global', key: 'filter.lfs.required', value: 'true' },
    ];
    expect(filtersOff(lfs)).toEqual([]);
    expect(filtersOff([...lfs, { scope: 'local', key: 'filter.x.clean', value: './x' }])).toEqual([
      ['filter.x.clean', ''],
      ['filter.x.process', ''],
      ['filter.x.required', 'false'],
    ]);
  });

  test('hooks a configuration names go, whoever set them', () => {
    expect(
      hooksOff([
        { scope: 'global', key: 'hook.lint.command', value: 'lint' },
        { scope: 'local', key: 'hook.a.b.command', value: './x' },
        { scope: 'local', key: 'hook.a.b.event', value: 'post-index-change' },
      ]),
    ).toEqual([
      ['hook.lint.enabled', 'false'],
      ['hook.a.b.enabled', 'false'],
    ]);
  });

  test('they go in beside the filters', async () => {
    await plain('config', 'hook.x.command', `touch '${MARK}'`);
    await plain('config', 'filter.y.clean', './y');
    const env = (await gitTreeEnv(REPO)) ?? {};
    const all = Object.keys(env)
      .filter((k) => k.startsWith('GIT_CONFIG_KEY_'))
      .map((k) => `${env[k]}=${env[k.replace('KEY', 'VALUE')]}`);
    expect(all).toContain('hook.x.enabled=false');
    expect(all).toContain('filter.y.clean=');
  });

  test('one of the owner’s that the repository changed is the owner’s again', () => {
    expect(
      filtersOff([
        { scope: 'global', key: 'filter.lfs.clean', value: 'git-lfs clean -- %f' },
        { scope: 'worktree', key: 'filter.lfs.clean', value: './x' },
      ]),
    ).toEqual([
      ['filter.lfs.clean', 'git-lfs clean -- %f'],
      ['filter.lfs.process', ''],
      ['filter.lfs.required', 'false'],
    ]);
  });
});
