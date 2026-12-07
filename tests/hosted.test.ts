// Hosted session records: finding one by what a person types, order, the SessionStart hook's
// report of the Claude session id, the launch environment and the two settings.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  conversationText,
  createHosted,
  findHosted,
  getHosted,
  HostedError,
  type LiveRecord,
  listHosted,
  nestedSession,
  readTrustDialog,
  reorderHosted,
  reportHostedSession,
  TERMINAL_ENV,
  updateHosted,
} from '../src/core/hosted.ts';
import {
  getSettings,
  parseSettingsPatch,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import { herdrPanes, parsePanes } from '../src/daemon/herdr.ts';
import { terminalArgv, terminalEnv } from '../src/daemon/launch.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-hosted-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const make = (title: string, claudeSessionId: string | null = null) =>
  createHosted(db, { cwd: HOME, title, claudeSessionId, state: 'sleeping', origin: 'new' });

describe('records', () => {
  test('are found by id, a prefix of it, or the Claude session id and its prefix', () => {
    const a = make('alpha', '2bbb1491-7803-4411-9eb1-f6966f81b562');
    const b = make('beta', '584afb5b-1f49-44ac-8b58-92d177332603');
    expect(findHosted(db, a.id).id).toBe(a.id);
    expect(findHosted(db, a.id.slice(0, 8)).id).toBe(a.id);
    expect(findHosted(db, '584afb5b-1f49-44ac-8b58-92d177332603').id).toBe(b.id);
    expect(findHosted(db, '2bbb14').id).toBe(a.id);
    expect(() => findHosted(db, 'nope-nope')).toThrow(HostedError);
    expect(() => findHosted(db, 'ab')).toThrow(/no session/);
  });

  test('a prefix two records share is refused, naming both', () => {
    const c = make('gamma', 'aaaa1111-0000-4000-8000-000000000001');
    const d = make('delta', 'aaaa2222-0000-4000-8000-000000000002');
    expect(() => findHosted(db, 'aaaa')).toThrow(/matches 2 sessions/);
    expect(findHosted(db, 'aaaa1').id).toBe(c.id);
    expect(findHosted(db, 'aaaa2').id).toBe(d.id);
  });

  test('new records go last; reorder puts the named ones first', () => {
    const rows = listHosted(db);
    expect(rows.map((r) => r.position)).toEqual(rows.map((_, i) => i));
    const last = rows.at(-1);
    const first = rows[0];
    if (!last || !first) throw new Error('no records');
    const next = reorderHosted(db, [last.id]);
    expect(next[0]?.id).toBe(last.id);
    expect(next[1]?.id).toBe(first.id);
    expect(() => reorderHosted(db, [first.id, first.id])).toThrow(/twice/);
  });

  test('ids are random, so records made together have different prefixes', () => {
    const ids = Array.from({ length: 5 }, (_, i) => make(`batch ${i}`).id.slice(0, 8));
    expect(new Set(ids).size).toBe(5);
  });
});

describe("the SessionStart hook's report", () => {
  test("only the terminal's own claude sets the Claude session id", async () => {
    const row = make('hooked');
    updateHosted(db, row.id, { state: 'running', pid: 4242 });
    const env = { [TERMINAL_ENV]: row.id };
    const parents: Record<number, number> = { 100: 4242, 200: 300, 300: 4242 };
    const parentOf = (pid: number) => parents[pid] ?? null;
    // claude runs the hook through a shell: the hook's grandparent is the terminal's process
    expect(await reportHostedSession(db, 'first-id', env, 100, parentOf)).toBe(true);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('first-id');
    // or directly
    expect(await reportHostedSession(db, 'cleared-id', env, 4242, parentOf)).toBe(true);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('cleared-id');
    // a claude started inside the session inherits the variable, but its hook's grandparent is
    // that claude, not the terminal's
    expect(await reportHostedSession(db, 'nested-id', env, 200, parentOf)).toBe(false);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('cleared-id');
  });

  test('a claude -p run straight from the session cannot take the record over', async () => {
    const row = make('nested');
    updateHosted(db, row.id, { state: 'running', pid: 5000, claudeSessionId: 'own-id' });
    const env = { [TERMINAL_ENV]: row.id };
    // tool call -> claude -p (300, no shell between) -> hook: its grandparent is the terminal's
    const parents: Record<number, number> = { 300: 5000 };
    const parentOf = (pid: number) => parents[pid] ?? null;
    const live = (sessionId: string) => (pid: number) =>
      pid === 5000 ? record(5000, sessionId) : undefined;
    expect(await reportHostedSession(db, 'nested-id', env, 300, parentOf, live('own-id'))).toBe(
      false,
    );
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('own-id');
    // the terminal's own claude after /clear, its live file already naming the new session
    expect(await reportHostedSession(db, 'new-id', env, 5000, parentOf, live('new-id'))).toBe(true);
    // or before Claude wrote one at all
    expect(await reportHostedSession(db, 'newer-id', env, 5000, parentOf, () => undefined)).toBe(
      true,
    );
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('newer-id');
  });

  test('nothing happens without the variable, for an unknown record or one not running', async () => {
    const row = make('idle');
    expect(await reportHostedSession(db, 'x', {}, 1, () => null)).toBe(false);
    expect(await reportHostedSession(db, 'x', { [TERMINAL_ENV]: 'missing' }, 1, () => null)).toBe(
      false,
    );
    expect(await reportHostedSession(db, 'x', { [TERMINAL_ENV]: row.id }, 1, () => 1)).toBe(false);
    expect(getHosted(db, row.id)?.claudeSessionId).toBeNull();
  });
});

function record(pid: number, sessionId: string): LiveRecord {
  return {
    sessionId,
    pid,
    name: null,
    cwd: null,
    status: 'busy',
    waitingFor: null,
    startedAt: null,
    updatedAt: null,
    statusAt: null,
  };
}

describe('a claude started inside another session', () => {
  const live = (...records: LiveRecord[]) => new Map(records.map((r) => [r.sessionId, r]));
  // launchd 1 -> terminal 10 -> claude 20 (outer) -> tool shell 30 -> claude -p 40 -> sh 50
  const parents: Record<number, number> = { 10: 1, 20: 10, 30: 20, 40: 30, 50: 40 };
  const parentOf = (pid: number) => parents[pid] ?? null;
  const outer = live(record(20, 'outer'));

  test('is told by a live session above its own claude', async () => {
    // its hook, through a shell (50) or straight (40), with or without $CLAUDE_PID
    expect(await nestedSession('inner', {}, 50, parentOf, outer)).toBe(true);
    expect(await nestedSession('inner', {}, 40, parentOf, outer)).toBe(true);
    expect(await nestedSession('inner', { CLAUDE_PID: '40' }, 50, parentOf, outer)).toBe(true);
    // a claude -p that writes a live file of its own
    expect(
      await nestedSession(
        'inner',
        {},
        50,
        parentOf,
        live(record(20, 'outer'), record(40, 'inner')),
      ),
    ).toBe(true);
  });

  test("the session's own hooks are not", async () => {
    // the outer claude's hook through a shell (30), or straight (20)
    expect(await nestedSession('outer', {}, 30, parentOf, outer)).toBe(false);
    expect(await nestedSession('outer', {}, 20, parentOf, outer)).toBe(false);
    expect(await nestedSession('outer', { CLAUDE_PID: '20' }, 30, parentOf, outer)).toBe(false);
    expect(await nestedSession('anything', {}, 50, parentOf, new Map())).toBe(false);
  });
});

describe('the screen', () => {
  const RULE = '─'.repeat(40);
  test('the conversation leaves out the input box, its status lines and the spinner', () => {
    const screen = [
      '> Fix the cart',
      '',
      '● The totals round once now.',
      '',
      '✻ Thinking… (esc to interrupt)',
      '',
      RULE,
      '❯ draft of the next',
      '  prompt',
      RULE,
      '  ⏵⏵ accept edits on (shift+tab to cycle)',
    ].join('\n');
    expect(conversationText(screen)).toBe('> Fix the cart\n\n● The totals round once now.');
    const boxed = [
      '● Done.',
      '',
      '╭────────────────────╮',
      '│ >                  │',
      '╰────────────────────╯',
      '  ? for shortcuts',
    ];
    expect(conversationText(boxed.join('\n'))).toBe('● Done.');
    // no input box (a dialog, a shell): the screen as it is
    expect(conversationText('just\ntext')).toBe('just\ntext');
    expect(conversationText(`a table\n${RULE}\nrow`)).toBe(`a table\n${RULE}\nrow`);
  });

  test('the folder trust dialog is read with its options and the chosen one; nothing else is', () => {
    const old =
      ' Do you trust the files in this folder?\n\n /w\n\n ❯ 1. Yes, proceed\n   2. No, exit';
    // Claude Code 2.1.336's screen, as it was: "No, exit" listed first and chosen.
    const now = [
      '─'.repeat(60),
      ' Accessing workspace:',
      '',
      ' /w',
      '',
      ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a',
      ' well-known open source project, or work from your team). If not, take a moment to review',
      " what's in this folder first.",
      '',
      " Claude Code'll be able to read, edit, and execute files here.",
      '',
      ' Security guide',
      '',
      ' ❯ No, exit',
      '   Yes, I trust this folder',
      '',
      ' Enter to confirm · Esc to cancel',
    ].join('\n');
    expect(readTrustDialog(old)).toEqual({
      options: ['Yes, proceed', 'No, exit'],
      chosen: 0,
      yes: 0,
    });
    expect(readTrustDialog(now)).toEqual({
      options: ['No, exit', 'Yes, I trust this folder'],
      chosen: 0,
      yes: 1,
    });
    const moved = now.replace(' ❯ No, exit', '   No, exit').replace('   Yes, I', ' ❯ Yes, I');
    expect(readTrustDialog(moved)?.chosen).toBe(1);
    // the question wrapped on a narrow terminal; the dialog in a box
    const narrow = now.replace('created or one you trust?', 'created or one\n you trust?');
    expect(readTrustDialog(narrow)?.yes).toBe(1);
    const boxed =
      '│ Do you trust the files in this folder? │\n│ ❯ 1. Yes, proceed │\n│   2. No, exit │';
    expect(readTrustDialog(boxed)?.options).toEqual(['Yes, proceed', 'No, exit']);
    // no pointer, or two: the chosen option cannot be told
    expect(readTrustDialog(now.replace(' ❯ No', '   No'))).toBeNull();
    expect(readTrustDialog(moved.replace('   No, exit', ' ❯ No, exit'))).toBeNull();
    // another dialog, or the words in a conversation
    expect(readTrustDialog(' Do you want to proceed?\n ❯ 1. Yes\n   2. No')).toBeNull();
    expect(readTrustDialog('> what does "Do you trust the files in this folder?" mean')).toBeNull();
    expect(
      readTrustDialog('> what does "Do you trust the files in this folder?" mean\n● It asks.'),
    ).toBeNull();
  });
});

describe('what a terminal runs', () => {
  test('the login shell execs claude, resuming and with a first prompt', () => {
    process.env.VITRINE_SESSION_CLAUDE = '';
    expect(terminalArgv({ resume: 'abc', prompt: 'hi there' }, '/bin/zsh')).toEqual([
      '/bin/zsh',
      '-l',
      '-i',
      '-c',
      'exec "$0" "$@"',
      'claude',
      '--resume',
      'abc',
      'hi there',
    ]);
    expect(terminalArgv({}, '/bin/sh').slice(5)).toEqual(['claude']);
  });

  test("the environment drops another terminal's and Claude Code's own, and marks the record", () => {
    const env = terminalEnv('rec-1', '/work', {
      PATH: '/usr/bin',
      HOME: '/home/me',
      TERM_PROGRAM: 'ghostty',
      HERDR_PANE_ID: 'w1:p1',
      CLAUDECODE: '1',
      CLAUDE_PID: '5886',
      CLAUDE_CODE_SESSION_ID: 'outer',
      CLAUDE_CONFIG_DIR: join(homedir(), '.claude'),
      TMUX: '/tmp/tmux',
      SHLVL: '3',
    });
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/me',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      PWD: '/work',
      LANG: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8',
      [TERMINAL_ENV]: 'rec-1',
    });
    const custom = terminalEnv(
      'rec-2',
      '/w',
      { CLAUDE_CONFIG_DIR: '/elsewhere', LANG: 'cs_CZ.UTF-8' },
      '/a.sock',
    );
    expect(custom.CLAUDE_CONFIG_DIR).toBe('/elsewhere');
    expect(custom.LANG).toBe('cs_CZ.UTF-8');
    expect(custom.SSH_AUTH_SOCK).toBe('/a.sock');
  });
});

describe('settings', () => {
  test('notifications default on, eager resume off, and both are checked', () => {
    const settings = getSettings(db);
    expect(settings.sessionNotifications).toBe(true);
    expect(settings.sessionEagerResume).toBe(0);
    expect(setSettings(db, { sessionNotifications: false, sessionEagerResume: 3 })).toMatchObject({
      sessionNotifications: false,
      sessionEagerResume: 3,
    });
    expect(() => parseSettingsPatch({ sessionEagerResume: 11 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionNotifications: 'yes' })).toThrow(SettingsError);
  });
});

describe('herdr pane list', () => {
  test('Claude panes give their session id, label and folder', () => {
    const panes = parsePanes(
      JSON.stringify({
        id: 'cli:pane:list',
        result: {
          panes: [
            {
              agent: 'claude',
              agent_session: { agent: 'claude', kind: 'id', value: 'sid-1' },
              agent_status: 'idle',
              cwd: '/w/a',
              label: 'PRJ-1 Fix',
              pane_id: 'w1:p1',
              workspace_id: 'w1',
            },
            { agent: null, cwd: '/w/b', pane_id: 'w1:p2', terminal_title_stripped: 'zsh' },
          ],
        },
      }),
    );
    expect(panes).toEqual([
      {
        paneId: 'w1:p1',
        workspaceId: 'w1',
        title: 'PRJ-1 Fix',
        cwd: '/w/a',
        agent: 'claude',
        agentStatus: 'idle',
        claudeSessionId: 'sid-1',
      },
      {
        paneId: 'w1:p2',
        workspaceId: null,
        title: 'zsh',
        cwd: '/w/b',
        agent: null,
        agentStatus: null,
        claudeSessionId: null,
      },
    ]);
    expect(() => parsePanes('{"result":{}}')).toThrow(/panes/);
  });

  test('a herdr that does not answer is stopped at the deadline, and the error says so', async () => {
    const herdr = join(HOME, 'hung-herdr');
    const pids = join(HOME, 'hung-herdr.pids');
    writeFileSync(herdr, `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 600\n`, { mode: 0o755 });
    process.env.VITRINE_HERDR_BIN = herdr;
    try {
      await expect(herdrPanes(300)).rejects.toThrow('herdr pane list did not answer within 300 ms');
    } finally {
      delete process.env.VITRINE_HERDR_BIN;
    }
    const pid = Number(readFileSync(pids, 'utf8').trim());
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
