// Where a Claude session that runs outside Vitrine runs (src/core/where-running.ts), on invented
// process tables: a terminal app, tmux inside a terminal, herdr, an editor's terminal, SSH, no
// terminal, a process gone; `ps` failing or slow (no details, never an error or a wait); the
// words commands and the helper use; and a record brought over from herdr whose Claude session
// now runs in a plain terminal window.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import {
  KNOWN_PROGRAMS,
  onWhereChange,
  type ProcessTable,
  parseProcessTable,
  placeOf,
  programName,
  readProcessTable,
  refreshWhere,
  resetWhere,
  whereLine,
  whereOf,
  wherePhrase,
  whereSoon,
} from '../src/core/where-running.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-where-')));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
afterEach(() => resetWhere());

/** A table as `ps -A -o pid=,ppid=,tty=,comm=` prints it on a Mac. */
const table = (lines: string[]) => parseProcessTable(lines.join('\n'));

const WEZTERM = '/Applications/WezTerm.app/Contents/MacOS/wezterm-gui';
const ITERM = '/Applications/iTerm.app/Contents/MacOS/iTerm2';
const CODE =
  '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)';

describe('reading ps', () => {
  test('rows with a terminal, without one, and programs with spaces in their path', () => {
    const t = table([
      '    1     0 ??       /sbin/launchd',
      '  744     1 ??       /Applications/WezTerm.app/Contents/MacOS/wezterm-gui',
      ' 4711   920 ttys003  claude',
      ` 5000   744 ??       ${CODE}`,
      'garbage line',
      '  321   300 pts/2    -bash',
      '  322   321 ?        sshd',
    ]);
    expect(t.get(744)).toEqual({ pid: 744, ppid: 1, tty: null, comm: WEZTERM });
    expect(t.get(4711)?.tty).toBe('ttys003');
    expect(t.get(5000)?.comm).toBe(CODE);
    expect(t.get(321)?.tty).toBe('pts/2');
    expect(t.get(322)?.tty).toBeNull();
    expect(t.size).toBe(6);
  });

  test("a program's own name: the outermost app, else the executable's, never a path", () => {
    expect(programName(WEZTERM)).toBe('WezTerm');
    expect(programName(CODE)).toBe('Visual Studio Code');
    expect(programName('/usr/local/bin/tmux')).toBe('tmux');
    expect(programName('-zsh')).toBe('zsh');
    expect(programName('-/bin/zsh')).toBe('zsh');
    expect(programName('gnome-terminal-')).toBe('gnome-terminal-');
  });
});

describe('the place', () => {
  test('every program in the table names the place of a session run in it', () => {
    expect(KNOWN_PROGRAMS.size).toBeGreaterThan(40);
    for (const [key, program] of KNOWN_PROGRAMS) {
      const where = placeOf(
        table([
          `  700     1 ??       /usr/bin/${key}`,
          '  800   700 ttys001  -zsh',
          ' 4711   800 ttys001  claude',
        ]),
        { pid: 4711 },
      );
      expect({ key, kind: where?.kind, name: where?.name }).toEqual({
        key,
        kind: program.kind,
        name: program.name,
      });
    }
  });

  test('a terminal app: the shell and login between are passed by', () => {
    const t = table([
      `  744     1 ??       ${WEZTERM}`,
      '  910   744 ttys000  /usr/bin/login',
      '  911   910 ttys000  -/bin/zsh',
      ' 4711   911 ttys000  claude',
    ]);
    expect(placeOf(t, { pid: 4711, startedAt: 1_000 })).toEqual({
      kind: 'terminal',
      program: 'WezTerm',
      name: 'WezTerm',
      inside: null,
      tty: 'ttys000',
      pid: 4711,
      since: 1_000,
    });
  });

  test('tmux inside a terminal: the server is detached, its one client runs in iTerm2', () => {
    const t = table([
      `  500     1 ??       ${ITERM}`,
      '  510   500 ttys001  /usr/bin/login',
      '  511   510 ttys001  -zsh',
      '  512   511 ttys001  tmux',
      '  600     1 ??       tmux',
      '  601   600 ttys004  -zsh',
      ' 4711   601 ttys004  /Users/me/.local/bin/claude',
    ]);
    const where = placeOf(t, { pid: 4711 });
    expect(where).toMatchObject({
      kind: 'multiplexer',
      name: 'tmux',
      inside: { kind: 'terminal', name: 'iTerm2' },
      tty: 'ttys004',
    });
    expect(wherePhrase(where)).toBe('in tmux inside iTerm2');
    // Detached: no client, so only tmux.
    const detached = new Map(t);
    detached.delete(512);
    expect(placeOf(detached, { pid: 4711 })).toMatchObject({ name: 'tmux', inside: null });
    // Clients in two places: which one is not known.
    const two = table([
      ...[...t.values()].map((r) => `${r.pid} ${r.ppid} ${r.tty ?? '??'} ${r.comm}`),
      `  700     1 ??       ${WEZTERM}`,
      '  701   700 ttys009  -zsh',
      '  702   701 ttys009  tmux',
    ]);
    expect(placeOf(two, { pid: 4711 })).toMatchObject({ name: 'tmux', inside: null });
  });

  test('herdr is named only when it holds the process now', () => {
    const inHerdr = table([
      `  744     1 ??       ${WEZTERM}`,
      '  910   744 ttys000  /usr/bin/login',
      '  911   910 ttys000  -zsh',
      '  912   911 ttys000  /opt/homebrew/bin/herdr',
      '  913   912 ttys005  /bin/zsh',
      ' 4711   913 ttys005  claude',
    ]);
    expect(wherePhrase(placeOf(inHerdr, { pid: 4711 }))).toBe('in herdr inside WezTerm');
    expect(placeOf(inHerdr, { pid: 4711 })?.kind).toBe('multiplexer');
  });

  test("an editor's terminal names the editor, not its helper process", () => {
    const t = table([
      '  800     1 ??       /Applications/Visual Studio Code.app/Contents/MacOS/Electron',
      ` 5000   800 ??       ${CODE}`,
      ' 5001  5000 ttys006  /bin/zsh',
      ' 4711  5001 ttys006  claude',
    ]);
    expect(placeOf(t, { pid: 4711 })).toMatchObject({
      kind: 'editor',
      program: 'Visual Studio Code',
      name: 'VS Code',
      inside: null,
    });
  });

  test('an SSH login', () => {
    const t = table([
      '  300     1 ?        /usr/sbin/sshd',
      '  320   300 ?        sshd-session',
      '  321   320 pts/2    -bash',
      ' 4711   321 pts/2    claude',
    ]);
    const where = placeOf(t, { pid: 4711 });
    expect(where).toMatchObject({ kind: 'ssh', name: 'SSH', tty: 'pts/2' });
    expect(wherePhrase(where)).toBe('over SSH');
  });

  test('no terminal and nothing known above it: the background', () => {
    const t = table(['    1     0 ??       /sbin/launchd', ' 4711     1 ??       claude']);
    const where = placeOf(t, { pid: 4711 });
    expect(where).toMatchObject({ kind: 'background', name: null, tty: null });
    expect(wherePhrase(where)).toBe('in the background, with no terminal');
  });

  test('a program no table knows is named by its own name', () => {
    const t = table([
      '  900     1 ??       /Applications/Fjord Term.app/Contents/MacOS/fjord',
      '  901   900 ttys002  -zsh',
      ' 4711   901 ttys002  claude',
    ]);
    expect(placeOf(t, { pid: 4711 })).toMatchObject({
      kind: 'unknown',
      program: 'Fjord Term',
      name: 'Fjord Term',
    });
  });

  test('a process that is gone has no place', () => {
    expect(placeOf(table([`  744     1 ??       ${WEZTERM}`]), { pid: 4711 })).toBeNull();
  });
});

describe('in words', () => {
  const at = new Date(2026, 11, 11, 10, 2).getTime();
  test('the whole line, and only the word when nothing was read', () => {
    const where = placeOf(
      table([`  744     1 ??       ${WEZTERM}`, ' 4711   744 ttys003  claude']),
      { pid: 4711, startedAt: at },
    );
    expect(whereLine(where, at + 60_000)).toBe(
      'Running elsewhere: in WezTerm, since 10:02 (pid 4711, ttys003)',
    );
    expect(whereLine(null)).toBe('Running elsewhere');
  });
});

describe('kept while the process lives', () => {
  const WEZTERM_TREE: ProcessTable = table([
    `  744     1 ??       ${WEZTERM}`,
    ' 4711   744 ttys003  claude',
  ]);

  test('read once per process, forgotten once it is no longer live', async () => {
    let reads = 0;
    resetWhere(async () => {
      reads++;
      return WEZTERM_TREE;
    });
    const told: number[] = [];
    const stop = onWhereChange(() => told.push(reads));
    const proc = { pid: 4711, startedAt: 5 };
    expect(await refreshWhere([proc])).toBe(true);
    expect(whereOf(proc)?.name).toBe('WezTerm');
    expect(await refreshWhere([proc])).toBe(false);
    expect(reads).toBe(1);
    // The same pid started again is another process: read again.
    expect(whereOf({ pid: 4711, startedAt: 6 })).toBeNull();
    expect(await refreshWhere([])).toBe(true);
    expect(whereOf(proc)).toBeNull();
    expect(told).toEqual([1, 1]);
    stop();
  });

  test('a list never waits: whereSoon answers at once and reads in the background', async () => {
    let release: (t: ProcessTable) => void = () => {};
    resetWhere(() => new Promise<ProcessTable>((r) => (release = r)));
    const changed = new Promise<void>((r) => {
      const stop = onWhereChange(() => {
        stop();
        r();
      });
    });
    const proc = { pid: 4711 };
    expect(whereSoon(proc)).toBeNull();
    expect(whereSoon(proc)).toBeNull();
    release(WEZTERM_TREE);
    await changed;
    expect(whereSoon(proc)?.name).toBe('WezTerm');
  });

  test('a ps that fails: no details, no error, and no new read for a while', async () => {
    let reads = 0;
    resetWhere(async () => {
      reads++;
      return null;
    });
    expect(await refreshWhere([{ pid: 4711 }])).toBe(false);
    expect(whereSoon({ pid: 4711 })).toBeNull();
    await Bun.sleep(5);
    expect(reads).toBe(1);
  });

  test('a ps that hangs is stopped at its deadline', async () => {
    const slow = join(ROOT, 'slow-ps');
    writeFileSync(slow, '#!/bin/sh\nsleep 5\n');
    chmodSync(slow, 0o755);
    const failing = join(ROOT, 'failing-ps');
    writeFileSync(failing, '#!/bin/sh\nexit 1\n');
    chmodSync(failing, 0o755);
    const before = process.env.VITRINE_PS_BIN;
    try {
      process.env.VITRINE_PS_BIN = slow;
      const start = Date.now();
      expect(await readProcessTable(300)).toBeNull();
      expect(Date.now() - start).toBeLessThan(2000);
      process.env.VITRINE_PS_BIN = failing;
      expect(await readProcessTable(1000)).toBeNull();
      process.env.VITRINE_PS_BIN = join(ROOT, 'no-such-ps');
      expect(await readProcessTable(1000)).toBeNull();
    } finally {
      if (before === undefined) delete process.env.VITRINE_PS_BIN;
      else process.env.VITRINE_PS_BIN = before;
    }
  });
});

describe('a record brought over from herdr', () => {
  let db: Db;
  beforeAll(() => {
    db = open();
  });

  test('whose Claude session now runs in a plain terminal window: that terminal, not herdr', async () => {
    const sid = 'claude-moved-out-of-herdr';
    const live = new Map([[sid, { pid: 4711, startedAt: 1_000 }]]);
    resetWhere(async () =>
      table([
        `  744     1 ??       ${WEZTERM}`,
        '  910   744 ttys000  /usr/bin/login',
        '  911   910 ttys000  -zsh',
        ' 4711   911 ttys000  claude',
      ]),
    );
    await refreshWhere(live.values());
    const cwd = join(ROOT, 'work', 'shop');
    mkdirSync(cwd, { recursive: true });
    const row = createHosted(db, {
      cwd,
      title: 'Billing export',
      claudeSessionId: sid,
      state: 'sleeping',
      origin: 'herdr',
      originRef: 'wA:p1',
    });
    const [s] = withBoardFacts(db, [toHosted(row)], Date.now(), () => live);
    expect(s?.liveElsewhere).toBe(true);
    expect(s?.liveWhere).toMatchObject({ kind: 'terminal', name: 'WezTerm', pid: 4711 });
    expect(whereLine(s?.liveWhere)).toStartWith('Running elsewhere: in WezTerm');
    expect(whereLine(s?.liveWhere)).not.toContain('herdr');
  });
});
