// Heavy test files and the heavy slot (docs/testing.md, "Heavy test files"): which files are heavy,
// the list the slot's hook reads, what the hook makes of a test run, and who may run a heavy file.
// Starts nothing itself: tests/heavy-guard.test.ts runs `bun test` with the guard on.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { preTool } from '../src/cli/slot-hook.ts';
import { openSlotDb } from '../src/core/slot.ts';
import { classify, compile, defaultConfig } from '../src/core/slot-config.ts';
import {
  askSlot,
  heavyFiles,
  heavyReason,
  LIST,
  listText,
  mayRunHeavy,
  ROOT,
  refusal,
  TRIES,
} from './heavy.ts';

const TEMP = mkdtempSync(join(tmpdir(), 'vitrine-heavy-'));
afterAll(() => rmSync(TEMP, { recursive: true, force: true }));

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A call spelt in pieces, so this file has none of its own. */
const call = (name: string, args = '') => `${name}${'('}${args})`;
const OPENS = call('Bun.serve', '{ port: 0 }');

describe('which test files are heavy', () => {
  test(`${LIST} is what the sources say`, () => {
    const now = listText(heavyFiles());
    const kept = readFileSync(join(ROOT, LIST), 'utf8');
    if (now !== kept) {
      const [is, was] = [now, kept].map((text) => text.split('\n'));
      const missing = is?.filter((line) => !was?.includes(line)) ?? [];
      const wrong = was?.filter((line) => !is?.includes(line)) ?? [];
      throw new Error(
        `${LIST} is not what the test files say. Missing: ${missing.join(', ') || 'none'}. Listed but light or gone: ${wrong.join(', ') || 'none'}. Write it again: scripts/pinned-bun tests/heavy.ts --write`,
      );
    }
  });

  const cases: [string, Record<string, string>, string | null][] = [
    ['a server', { 'tests/a.test.ts': `const s = ${OPENS};` }, 'tests/a.test.ts'],
    [
      'a process, through a helper of a helper',
      {
        'tests/a.test.ts': "import { run } from './b.ts';\nrun();",
        'tests/b.ts': "import { go } from './c.ts';\nexport const run = () => go();",
        'tests/c.ts': `export const go = () => ${call('spawn', "'true'")};`,
      },
      'tests/c.ts',
    ],
    ['a call in a comment', { 'tests/a.test.ts': `// ${OPENS}\nexport const x = 1;` }, null],
    [
      'only a type of a heavy helper',
      {
        'tests/a.test.ts': "import type { S } from './b.ts';\nexport const x: S = 1;",
        'tests/b.ts': `export type S = number;\nexport const s = () => ${OPENS};`,
      },
      null,
    ],
    [
      'code under test that starts something itself',
      {
        'tests/a.test.ts': "import { f } from '../src/f.ts';\nf();",
        'src/f.ts': `export const f = () => ${OPENS};`,
      },
      null,
    ],
    ['a method of the same name', { 'tests/a.test.ts': call('fake.spawn') }, null],
  ];
  for (const [i, [name, files, where]] of cases.entries()) {
    test(`${name}: ${where ? 'heavy' : 'light'}`, () => {
      const root = join(TEMP, `case-${i}`);
      for (const [path, text] of Object.entries(files)) write(join(root, path), text);
      expect(heavyReason(join(root, 'tests/a.test.ts'), root)?.file ?? null).toBe(where);
    });
  }
});

describe('who may run a heavy test file', () => {
  const home = join(TEMP, 'installed');
  const data = join(home, 'app/data');
  const config = (value: unknown) =>
    write(
      join(data, 'slot/config.json'),
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  // The `vitrine` command on the path, beside its data folder, and a session of Claude Code.
  const env = { HOME: home, PATH: join(home, 'app/dist'), CLAUDE_CODE_SESSION_ID: 'mine' };
  const hold = (session: string) => {
    const db = openSlotDb(join(data, 'slot'));
    db.exec('DELETE FROM holds');
    db.query(
      `INSERT INTO holds (slot, session, label, phrase, command, acquired_at, last_active)
       VALUES (1, ?, 'a session', 'a build', 'bun run build', 1, 1)`,
    ).run(session);
    db.close();
  };

  beforeAll(() => {
    chmodSync(write(join(home, 'app/dist/vitrine'), '#!/bin/sh\n'), 0o755);
    config({ enabled: true });
  });

  test('refused while nobody or another session holds the slot, run once this one does', () => {
    expect(mayRunHeavy(env)).toBe(false);
    hold('another');
    expect(mayRunHeavy(env)).toBe(false);
    hold('mine');
    expect(mayRunHeavy(env)).toBe(true);
  });

  test('in a plain terminal the shell holds it, as vitrine slot acquire does there', () => {
    const shell = { HOME: env.HOME, PATH: env.PATH };
    hold('manual-41');
    expect(mayRunHeavy(shell, 41)).toBe(true);
    expect(mayRunHeavy(shell, 42)).toBe(false);
  });

  test('a temporary VITRINE_HOME does not hide the installed slot', () => {
    hold('another');
    expect(mayRunHeavy({ ...env, VITRINE_HOME: join(TEMP, 'empty') })).toBe(false);
  });

  test('never refused in CI, or where a person said so', () => {
    hold('another');
    expect(mayRunHeavy({ ...env, CI: 'true' })).toBe(true);
    expect(mayRunHeavy({ ...env, CI: 'false' })).toBe(false);
    expect(mayRunHeavy({ ...env, VITRINE_SLOT: 'light' })).toBe(true);
    expect(mayRunHeavy({ ...env, VITRINE_SLOT: 'heavy' })).toBe(false);
  });

  test('never refused without Vitrine, with its slot off, or with test runs not counted', () => {
    const bare = join(TEMP, 'bare');
    expect(mayRunHeavy({ HOME: bare, PATH: bare, CLAUDE_CODE_SESSION_ID: 'mine' })).toBe(true);
    for (const value of [
      { enabled: false },
      {},
      { enabled: true, kinds: { tests: { on: false } } },
      'not JSON',
    ]) {
      config(value);
      expect([value, mayRunHeavy(env)]).toEqual([value, true]);
    }
    config({ enabled: true });
  });

  test('a slot that cannot be read: tried again, run once it says so, else refused with why', () => {
    const db = join(data, 'slot/slot.db');
    const clean = () => {
      for (const end of ['', '-wal', '-shm']) rmSync(`${db}${end}`, { force: true });
    };
    const broken = () => {
      clean();
      writeFileSync(db, 'this is no database, but it is long enough to be read as one'.repeat(20));
    };
    let pauses = 0;
    broken();
    const never = askSlot(env, 1, () => pauses++);
    expect([never.run, pauses]).toEqual([false, TRIES - 1]);
    expect(never.unreadable).toContain('not a database');
    // Readable again at the third try, held by this session or by another.
    for (const [session, run] of [
      ['mine', true],
      ['another', false],
    ] as const) {
      broken();
      pauses = 0;
      const answer = askSlot(env, 1, () => {
        if (++pauses < 2) return;
        clean();
        hold(session);
      });
      expect([answer, pauses]).toEqual([{ run }, 2]);
    }
    // Where nobody asks for the slot, it is not looked at.
    broken();
    expect(askSlot({ ...env, CI: 'true' }, 1, () => pauses++)).toEqual({ run: true });
    expect(askSlot({ ...env, VITRINE_SLOT: 'light' }, 1, () => pauses++)).toEqual({ run: true });
    expect(pauses).toBe(2);
    clean();
  });

  test('a configuration that cannot be read is not one that is off', () => {
    const bad = join(TEMP, 'bad');
    mkdirSync(join(bad, 'slot/config.json'), { recursive: true });
    const answer = askSlot({ ...env, VITRINE_HOME: bad }, 1, () => {});
    expect(answer.run).toBe(false);
    const said = refusal('tests/a.test.ts', { call: 'x()', file: 'tests/a.test.ts' }, 'locked');
    expect(said).toContain(`could not be read, in ${TRIES} tries: locked`);
    expect(said).toContain('vitrine slot status');
  });

  test('the refusal names the file, why, the slot, CI and the way round it', () => {
    const said = refusal('tests/a.test.ts', { call: call('Bun.serve'), file: 'tests/b.ts' });
    for (const part of [
      'tests/a.test.ts was not run',
      `${call('Bun.serve')} in tests/b.ts`,
      'vitrine slot acquire',
      'vitrine slot release',
      'CI',
      'VITRINE_SLOT=light',
    ]) {
      expect(said).toContain(part);
    }
  });

  test('bun test loads the guard', () => {
    const { test: runner } = Bun.TOML.parse(readFileSync(join(ROOT, 'bunfig.toml'), 'utf8')) as {
      test: { preload: string[] };
    };
    expect(runner.preload).toEqual(['./tests/heavy-preload.ts']);
  });
});

describe('the slot’s hook and a repository’s heavy tests', () => {
  const repo = join(TEMP, 'repo');
  const elsewhere = join(TEMP, 'elsewhere');
  const kinds = compile({ ...defaultConfig(), enabled: true });
  const kind = (command: string, cwd: string | null = repo) =>
    classify(command, kinds, cwd)?.kind ?? null;

  beforeAll(() => {
    write(join(repo, LIST), '# a comment\ntests/gate.test.ts\n\ntests/link-door.test.ts\n');
    mkdirSync(join(repo, '.git'));
    mkdirSync(join(repo, 'web/src'), { recursive: true });
    mkdirSync(join(repo, 'tests'));
    mkdirSync(elsewhere);
  });

  test('a listed file, a folder or a filter that takes one in, and the whole suite', () => {
    for (const command of [
      'bun test tests/gate.test.ts',
      'scripts/pinned-bun test ./tests/gate.test.ts --timeout 60000 2>&1 | tail -5',
      `bun test ${repo}/tests/gate.test.ts`,
      'bun test tests/light.test.ts tests/gate.test.ts',
      'nice -n 10 bun test -t "a name" gate',
      'bun test tests',
      'bun test tests/link-*.test.ts',
      'bun test',
      'npm test',
      'npx vitest run tests/gate.test.ts',
      'cd tests && bun test gate.test.ts',
      "bash -c 'cd tests && bun test gate.test.ts'",
      'cd web && ../scripts/pinned-bun test ../tests/gate.test.ts',
    ]) {
      expect([command, kind(command)]).toEqual([command, 'tests']);
    }
  });

  test('the folder is the one the line changes to, from anywhere', () => {
    expect(kind(`cd ${repo} && bun test tests/gate.test.ts`, elsewhere)).toBe('tests');
    expect(kind(`R=${repo}; cd $R && bun test tests/gate.test.ts`, elsewhere)).toBe('tests');
    expect(kind(`cd ${repo} && bun test tests/gate.test.ts`, null)).toBe('tests');
    expect(kind(`bun --cwd ${repo} test tests/gate.test.ts`, elsewhere)).toBe('tests');
    expect(kind(`cd ${elsewhere} && bun test tests/gate.test.ts`)).toBeNull();
    // A folder the line does not say: the list of the folder before holds, when there is one.
    expect(kind('cd "$UNKNOWN" && bun test tests/gate.test.ts')).toBe('tests');
    expect(kind('cd "$UNKNOWN" && bun test tests/gate.test.ts', elsewhere)).toBeNull();
  });

  test('light: another file, a part with no listed file, a value, a name only read', () => {
    for (const command of [
      'bun test tests/light.test.ts',
      'bun test tests/light.test.ts -t gate',
      'cd web && bun test',
      'cd web && bun test src/lib/gate.test.ts',
      'npm --prefix web test',
      'cat tests/gate.test.ts',
      'git log -- tests/gate.test.ts',
      'bun test --help',
      'VITRINE_SLOT=light bun test tests/gate.test.ts',
    ]) {
      expect([command, kind(command)]).toEqual([command, null]);
    }
  });

  test('light without a list, and with test runs not counted', () => {
    expect(kind('bun test tests/gate.test.ts', elsewhere)).toBeNull();
    expect(kind('bun test tests/gate.test.ts', null)).toBeNull();
    const config = defaultConfig();
    const others = config.kinds.map((k) => (k.id === 'tests' ? { ...k, on: false } : k));
    const command = 'bun test tests/gate.test.ts';
    expect(classify(command, compile({ ...config, kinds: others }), repo)).toBeNull();
  });

  test('the hook grants the slot for one, and the guard then lets the file run', async () => {
    const home = join(TEMP, 'hook');
    write(join(home, 'slot/config.json'), JSON.stringify({ enabled: true, count: 1 }));
    const was = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
    process.env.VITRINE_HOME = home;
    process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');
    try {
      const run = (command: string) =>
        preTool({
          tool_name: 'Bash',
          session_id: 'mine',
          cwd: repo,
          tool_input: { command },
        });
      const env = { VITRINE_HOME: home, CLAUDE_CODE_SESSION_ID: 'mine' };
      expect(await run('bun test tests/light.test.ts')).toBeNull();
      expect(mayRunHeavy(env)).toBe(false);
      expect(await run('bun test tests/gate.test.ts')).toContain('a test run');
      expect(mayRunHeavy(env)).toBe(true);
    } finally {
      for (const [name, value] of [
        ['VITRINE_HOME', was.home],
        ['CLAUDE_CONFIG_DIR', was.claude],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
