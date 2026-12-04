// Hosted session records: finding one by what a person types, order, the SessionStart hook's
// report of the Claude session id, the launch environment and the two settings.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  findHosted,
  getHosted,
  HostedError,
  listHosted,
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
import { parsePanes } from '../src/daemon/herdr.ts';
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
  test("only the terminal's own claude sets the Claude session id", () => {
    const row = make('hooked');
    updateHosted(db, row.id, { state: 'running', pid: 4242 });
    const env = { [TERMINAL_ENV]: row.id };
    const parents: Record<number, number> = { 100: 4242, 200: 300, 300: 4242 };
    const parentOf = (pid: number) => parents[pid] ?? null;
    // claude runs the hook through a shell: the hook's grandparent is the terminal's process
    expect(reportHostedSession(db, 'first-id', env, 100, parentOf)).toBe(true);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('first-id');
    // or directly
    expect(reportHostedSession(db, 'cleared-id', env, 4242, parentOf)).toBe(true);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('cleared-id');
    // a claude started inside the session inherits the variable, but its hook's grandparent is
    // that claude, not the terminal's
    expect(reportHostedSession(db, 'nested-id', env, 200, parentOf)).toBe(false);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe('cleared-id');
  });

  test('nothing happens without the variable, for an unknown record or one not running', () => {
    const row = make('idle');
    expect(reportHostedSession(db, 'x', {}, 1, () => null)).toBe(false);
    expect(reportHostedSession(db, 'x', { [TERMINAL_ENV]: 'missing' }, 1, () => null)).toBe(false);
    expect(reportHostedSession(db, 'x', { [TERMINAL_ENV]: row.id }, 1, () => 1)).toBe(false);
    expect(getHosted(db, row.id)?.claudeSessionId).toBeNull();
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
});
