// Hosted session records: finding one by what a person types, order, the SessionStart hook's
// report of the Claude session id, the launch environment and the two settings.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { readScreenDialog } from '../src/core/screen-dialog.ts';
import {
  getSettings,
  parseSettingsPatch,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import { herdrPanes, parsePanes } from '../src/daemon/herdr.ts';
import { planLaunch, terminalArgv, terminalEnv } from '../src/daemon/launch.ts';
import { modelRefusal } from '../src/daemon/protocol.ts';
import {
  captureScript,
  parseCapture,
  readShellEnv,
  type ShellEnv,
  ShellEnvCache,
} from '../src/daemon/shell-env.ts';
import { trustKey } from '../src/daemon/trust.ts';
import { child } from './run-cli.ts';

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

  test("Claude Code 2.1.353's dialog: read, Yes second, the pointer on No; Down then Enter", () => {
    // The real screen at 120 columns, its path line replaced; then after one Down.
    const real = [
      '',
      '─'.repeat(120),
      ' Trust this folder?',
      '',
      ' /Users/me/project',
      '',
      ' Files here can run code without asking. Learn more',
      '',
      ' ❯ No, exit',
      '   Yes, I trust this folder',
      '',
      ' enter to confirm · esc to cancel',
    ].join('\n');
    const down = real.replace(' ❯ No, exit', '   No, exit').replace('   Yes, I', ' ❯ Yes, I');
    const dialog = readTrustDialog(real);
    expect(dialog).toEqual({
      options: ['No, exit', 'Yes, I trust this folder'],
      chosen: 0,
      yes: 1,
    });
    expect(trustKey(dialog ?? { options: [], chosen: 0, yes: 0 })).toBe('\x1b[B');
    const moved = readTrustDialog(down);
    expect(moved?.chosen).toBe(1);
    expect(trustKey(moved ?? { options: [], chosen: 0, yes: 1 })).toBe('\r');
    // Yes above the pointer: Up; the chat view calls it the trust dialog
    expect(trustKey({ options: ['Yes', 'No'], chosen: 1, yes: 0 })).toBe('\x1b[A');
    expect(readScreenDialog(real)?.kind).toBe('trust');
    // Reordered and numbered, Yes first and chosen: Enter at once
    const reordered = ' Trust this folder?\n\n ❯ 1. Yes, I trust this folder\n   2. No, exit';
    expect(readTrustDialog(reordered)).toEqual({
      options: ['Yes, I trust this folder', 'No, exit'],
      chosen: 0,
      yes: 0,
    });
    // Two Yes, or two No: not read, so nothing is pressed
    expect(
      readTrustDialog(real.replace('   Yes, I trust', '   Yes, once\n   Yes, I trust')),
    ).toBeNull();
    expect(readTrustDialog(real.replace(' ❯ No, exit', ' ❯ No, exit\n   No, never'))).toBeNull();
  });

  test('a conversation about trusting a folder is not the dialog', () => {
    const talk = [
      '> What does "Trust this folder?" mean? Which do I pick?',
      '',
      '● Claude Code asks it on a new folder. Do you trust this folder? Its options:',
      '  No, exit',
      '  Yes, I trust this folder',
      '',
      '> Should I trust this project folder?',
      '> Yes',
      '  No',
    ].join('\n');
    expect(readTrustDialog(talk)).toBeNull();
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
    expect(terminalArgv({ model: 'opus', prompt: 'hi' }, '/bin/sh').slice(5)).toEqual([
      'claude',
      '--model',
      'opus',
      'hi',
    ]);
  });

  test('a model is passed on only by a daemon that has the feature; an odd name never', () => {
    expect(modelRefusal('claude-opus-5-5', { features: ['wake-queue', 'model'] })).toBeNull();
    expect(modelRefusal('opus[1m]', { features: ['model'] })).toBeNull();
    // An older daemon would ignore it and start the default model.
    expect(modelRefusal('sonnet', { features: ['wake-queue', 'draft'] })).toContain('older build');
    expect(modelRefusal('sonnet', {})).toContain('older build');
    expect(modelRefusal('--dangerously-skip-permissions', { features: ['model'] })).toContain(
      'not a model name',
    );
    expect(modelRefusal('sonnet; true', { features: ['model'] })).toContain('not a model name');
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

describe("the login shell's environment", () => {
  // A folder with an executable `claude`, on the PATH the start-up files leave.
  const bin = join(HOME, 'bin');
  const claude = join(bin, 'claude');
  beforeAll(() => {
    mkdirSync(bin, { recursive: true });
    writeFileSync(claude, '#!/bin/sh\n', { mode: 0o755 });
  });

  const plan = (shellEnv: ShellEnv, shell = '/bin/zsh') =>
    planLaunch({
      id: 'rec-1',
      cwd: '/work',
      start: { resume: 'abc', prompt: 'hi' },
      shell,
      command: 'claude',
      base: { PATH: '/usr/bin', TERM: 'xterm-256color', SSH_AUTH_SOCK: '/link.sock' },
      shellEnv,
    });
  const read = (env: Record<string, string>, claudeIs: 'alias' | 'function' | null = null) =>
    ({ ok: true, env, claudeIs }) as const;

  test('claude starts straight, found on their PATH, with their environment and its own variables', () => {
    const direct = plan(
      read({
        PATH: `${bin}:/usr/bin`,
        TERM: 'xterm-256color',
        API_URL: 'https://proxy.test',
        // Set by the start-up files: passed as they are, as the shell's exec would.
        CLAUDE_CODE_USE_BEDROCK: '1',
        SHLVL: '2',
        _: '/usr/bin/env',
        OLDPWD: '/elsewhere',
        PWD: '/home/me',
        SSH_AUTH_SOCK: '/link.sock',
      }),
    );
    expect(direct.how).toBe('direct');
    expect(direct.argv).toEqual([claude, '--resume', 'abc', 'hi']);
    expect(direct.env).toEqual({
      PATH: `${bin}:/usr/bin`,
      TERM: 'xterm-256color',
      API_URL: 'https://proxy.test',
      CLAUDE_CODE_USE_BEDROCK: '1',
      PWD: '/work',
      SSH_AUTH_SOCK: '/link.sock',
      [TERMINAL_ENV]: 'rec-1',
    });
    // An agent the start-up files chose is kept.
    const own = plan(read({ PATH: bin, SSH_AUTH_SOCK: '/their/agent.sock' }));
    expect(own.env.SSH_AUTH_SOCK).toBe('/their/agent.sock');
  });

  test('GPG_TTY=$(tty), read without a terminal, is set to the terminal once claude starts', () => {
    const gpg = plan(read({ PATH: bin, GPG_TTY: 'not a tty' }));
    expect(gpg.argv.slice(0, 2)).toEqual(['/bin/sh', '-c']);
    expect(gpg.argv[2]).toContain('GPG_TTY=$(tty)');
    expect(gpg.argv.slice(3)).toEqual([claude, '--resume', 'abc', 'hi']);
    expect(plan(read({ PATH: bin, GPG_TTY: '/dev/ttys004' })).argv[0]).toBe(claude);
  });

  test('through the login shell as before when the environment is not had, or claude is a zsh function', () => {
    const failed = plan({ ok: false, reason: '/bin/zsh exited with code 1' });
    expect(failed).toMatchObject({ how: 'shell', why: '/bin/zsh exited with code 1' });
    expect(failed.argv).toEqual([
      '/bin/zsh',
      '-l',
      '-i',
      '-c',
      'exec "$0" "$@"',
      'claude',
      '--resume',
      'abc',
      'hi',
    ]);
    expect(failed.env).toEqual({
      PATH: '/usr/bin',
      TERM: 'xterm-256color',
      SSH_AUTH_SOCK: '/link.sock',
      [TERMINAL_ENV]: 'rec-1',
    });
    expect(plan(read({ PATH: '/nowhere' })).why).toMatch(/not on the PATH/);
    // zsh's exec runs a function of that name; bash's exec runs the program, as now.
    expect(plan(read({ PATH: bin }, 'function')).how).toBe('shell');
    expect(plan(read({ PATH: bin }, 'function'), '/bin/bash').how).toBe('direct');
    // An alias never ran (exec does not expand one): claude runs straight, and the log says so.
    const alias = plan(read({ PATH: bin }, 'alias'));
    expect(alias.how).toBe('direct');
    expect(alias.note).toMatch(/claude is an alias in zsh's start-up files/);
  });

  test('the environment is read between its markers, whatever the start-up files print', () => {
    const out = Buffer.from(
      `welcome\n\0vitrine-env-begin-n1\0alias\0PATH=/bin\0MULTI=a\nb\0EMPTY=\0vitrine-env-end-n1\0bye\n`,
    );
    expect(parseCapture(out, 'n1')).toEqual({
      env: { PATH: '/bin', MULTI: 'a\nb', EMPTY: '' },
      claudeIs: 'alias',
    });
    expect(parseCapture(out, 'other')).toBeNull();
    expect(parseCapture('\0vitrine-env-begin-n1\0\0PATH=/bin\0', 'n1')).toBeNull();
    // Only a plain name goes into the script.
    expect(captureScript('n1', 'claude')).toContain('type claude');
    expect(captureScript('n1', '/opt/claude')).not.toContain('type');
    expect(captureScript('n1', 'x; rm -rf ~')).not.toContain('rm');
  });

  test('a real sh: its environment, without a terminal; a failure and a deadline say why', async () => {
    const home = mkdtempSync(join(HOME, 'sh-'));
    writeFileSync(join(home, '.profile'), 'export FROM_PROFILE="yes"\necho noise\n');
    const env = { HOME: home, PATH: '/usr/bin:/bin', ENV: '' };
    const got = await readShellEnv('/bin/sh', home, env, 'claude', 5000);
    expect(got.ok && got.env.FROM_PROFILE).toBe('yes');
    writeFileSync(join(home, '.profile'), 'exit 4\n');
    expect(await readShellEnv('/bin/sh', home, env, null, 5000)).toEqual({
      ok: false,
      reason: '/bin/sh exited with code 4 before it printed its environment',
    });
    writeFileSync(join(home, '.profile'), 'sleep 30\n');
    expect(await readShellEnv('/bin/sh', home, env, null, 500)).toEqual({
      ok: false,
      reason: '/bin/sh did not finish its start-up files within 1 s',
    });
  });

  test('kept per folder a while; read again after a start-up file changes; one read for starts at once', async () => {
    const home = mkdtempSync(join(HOME, 'cache-'));
    let reads = 0;
    let now = 1000;
    const cache = new ShellEnvCache({
      now: () => now,
      read: async () => {
        reads++;
        await Bun.sleep(20);
        return { ok: true, env: { PATH: `/p${reads}` }, claudeIs: null };
      },
    });
    const env = { HOME: home };
    const [a, b] = await Promise.all([
      cache.get('/bin/zsh', '/w', env, 'claude'),
      cache.get('/bin/zsh', '/w', env, 'claude'),
    ]);
    expect(reads).toBe(1);
    expect([a.read, b.read].sort()).toEqual([false, true]);
    expect((await cache.get('/bin/zsh', '/w', env, 'claude')).read).toBe(false);
    // Another folder is read on its own.
    await cache.get('/bin/zsh', '/other', env, 'claude');
    expect(reads).toBe(2);
    // A start-up file changed: read again.
    writeFileSync(join(home, '.zshrc'), 'export X=1\n');
    expect((await cache.get('/bin/zsh', '/w', env, 'claude')).read).toBe(true);
    expect(reads).toBe(3);
    // Stale after a while.
    now += 11 * 60_000;
    expect((await cache.get('/bin/zsh', '/w', env, 'claude')).read).toBe(true);
    expect(reads).toBe(4);
  });
});

describe('settings', () => {
  test('notifications default on, resume after a forced restart 3, and both are checked', () => {
    const settings = getSettings(db);
    expect(settings.sessionNotifications).toBe(true);
    expect(settings.sessionEagerResume).toBe(3);
    expect(setSettings(db, { sessionNotifications: false, sessionEagerResume: 0 })).toMatchObject({
      sessionNotifications: false,
      sessionEagerResume: 0,
    });
    expect(() => parseSettingsPatch({ sessionEagerResume: 11 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionNotifications: 'yes' })).toThrow(SettingsError);
  });

  test('the life cycle settings: defaults, and their bounds are checked', () => {
    expect(getSettings(db)).toMatchObject({
      sessionSleepAfterHours: 6,
      sessionRestartWithinHours: 12,
      sessionContinueAfterRestart: false,
      sessionArchiveAfterDays: 30,
    });
    expect(
      setSettings(db, {
        sessionSleepAfterHours: 0,
        sessionRestartWithinHours: 24,
        sessionContinueAfterRestart: true,
        sessionArchiveAfterDays: 0,
      }),
    ).toMatchObject({
      sessionSleepAfterHours: 0,
      sessionRestartWithinHours: 24,
      sessionContinueAfterRestart: true,
      sessionArchiveAfterDays: 0,
    });
    expect(() => parseSettingsPatch({ sessionRestartWithinHours: 25 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionRestartWithinHours: 0 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionSleepAfterHours: -1 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionArchiveAfterDays: 1.5 })).toThrow(SettingsError);
    expect(() => parseSettingsPatch({ sessionContinueAfterRestart: 1 })).toThrow(SettingsError);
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
    const body = `[ "$1" = first-run ] && exit\necho $$ >> "${pids}"\nexec sleep 600\n`;
    writeFileSync(herdr, `#!/bin/sh\n${body}`, { mode: 0o755 });
    // macOS checks a new program the first time it runs, which alone may take longer than 300 ms.
    await child([herdr, 'first-run']);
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
