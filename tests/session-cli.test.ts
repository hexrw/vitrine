// `vitrine session ...`, each command, against a daemon process and a fake claude.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  createHosted,
  deleteHosted,
  getHosted,
  type HostedRow,
  listHosted,
  liveRecordOf,
  statusOf,
  updateHosted,
} from '../src/core/hosted.ts';
import { listInbox } from '../src/core/inbox.ts';
import { limitSwitches } from '../src/core/limit-wake.ts';
import { makeLong } from '../src/core/long/memory.ts';
import { recordLink } from '../src/core/session-links.ts';
import { PAIR_PER_HOUR, recordSend, sendsOf } from '../src/core/session-sends.ts';
import { readLive } from '../src/core/sessions.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { startTicketsOf } from '../src/core/tickets/start-ticket.ts';
import { PROTOCOL, SDK_NO_TERMINAL } from '../src/daemon/protocol.ts';
import { ticketStartPrompt } from '../src/shared/ticket-start.ts';
import type { HostedSession, SdkState } from '../src/shared/types.ts';
import { child } from './run-cli.ts';
import { heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';
import { type Daemon, MAIN, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-cli-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon | null = null;

const run = (...args: string[]) => vitrine(box, args);

function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

async function listJson(): Promise<{ daemon: boolean; sessions: HostedSession[] }> {
  const r = await run('session', 'list', '--json');
  expect(r.code).toBe(0);
  return JSON.parse(r.out);
}

/** Starts a session with `vitrine session new` and returns its record once claude is ready. */
async function started(name: string, ...extra: string[]): Promise<HostedSession> {
  const r = await run('session', 'new', folder(name), '-t', name, ...extra);
  expect(r.code).toBe(0);
  const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
  return until(
    async () =>
      (await listJson()).sessions.find(
        (s) => s.id === id && s.status === 'idle' && s.claudeSessionId,
      ),
    `${name} to be ready`,
  );
}

beforeAll(async () => {
  daemon = await startDaemon(box);
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

describe('vitrine session', () => {
  test('help lists the session commands', async () => {
    const r = await run('--help');
    for (const name of ['session list', 'session new', 'session attach', 'session import-herdr']) {
      expect(r.out).toContain(name);
    }
    expect((await run('session', 'wait', '--help')).out).toContain('--until');
    expect((await run('session', 'nope')).code).toBe(2);
  });

  test('new starts claude in the folder with a title and a first prompt; list shows it', async () => {
    const s = await started('alpha', '-p', 'first words');
    expect(s.title).toBe('alpha');
    expect(s.cwd).toBe(join(box.work, 'alpha'));
    const table = (await run('session', 'list')).out;
    expect(table).toContain(s.id.slice(0, 8));
    expect(table).toMatch(/idle\s+fake-/);
    const read = await run('session', 'read', s.id.slice(0, 6));
    expect(read.out).toContain('first prompt: first words');
  });

  test('new --model starts that one claude with --model; a name claude would not take is refused', async () => {
    await started('modelled', '-m', 'sonnet');
    const args = readFileSync(join(box.work, 'modelled', 'claude.args'), 'utf8').split('\n');
    expect(args.slice(0, 2)).toEqual(['--model', 'sonnet']);
    const bad = await run('session', 'new', folder('unmodelled'), '-m', 'sonnet; true');
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('not a model name');
  });

  test('new --permission-mode, --effort and --add-dir start claude with them, kept with the session', async () => {
    const other = folder('other-docs');
    const s = await started(
      'optioned',
      '--permission-mode',
      'plan',
      '--effort',
      'high',
      '--add-dir',
      other,
      '-p',
      'look around',
    );
    const args = readFileSync(join(box.work, 'optioned', 'claude.args'), 'utf8').split('\n');
    expect(args).toEqual([
      '--permission-mode',
      'plan',
      '--effort',
      'high',
      `--add-dir=${other}`,
      'look around',
      '',
    ]);
    expect(s.startOptions).toEqual({ permissionMode: 'plan', effort: 'high', addDirs: [other] });
    // A mode claude does not take, and a folder that is not there, are refused.
    const bad = await run('session', 'new', folder('badmode'), '--permission-mode', 'yolo');
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('start options: Permissions: not one of');
    const gone = await run('session', 'new', folder('nodir'), '--add-dir', join(box.work, 'gone'));
    expect(gone.code).toBe(1);
    expect(gone.err).toContain('no such folder');
  });

  test('from inside a hosted session the start option flags are refused: the owner chooses', async () => {
    for (const flag of [
      ['--permission-mode', 'bypassPermissions'],
      ['--effort', 'max'],
      ['--add-dir', box.work],
    ]) {
      const r = await vitrine(box, ['session', 'new', folder('inside'), ...flag], {
        env: { VITRINE_TERMINAL: 'fx-hosted-1' },
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain(
        'Start options are the owner’s to choose: ask them, or let the session start with the defaults',
      );
    }
  });

  test('new --ticket starts on the ticket; a --prompt comes first; --no-start waits', async () => {
    const argsIn = (name: string) =>
      readFileSync(join(box.work, name, 'claude.args'), 'utf8').split('\n');
    const made = ticketStartPrompt({ key: 'CLI-7' }) ?? '-';
    const r = await run('session', 'new', folder('ticketed'), '--ticket', 'CLI-7');
    expect(r.code).toBe(0);
    expect(r.out).toContain(`starts on the ticket: ${made}`);
    await until(async () => existsSync(join(box.work, 'ticketed', 'claude.args')), 'claude');
    expect(argsIn('ticketed')).toContain(made);
    await started('ticket-typed', '--ticket', 'CLI-7', '-p', 'only this');
    expect(argsIn('ticket-typed')).toContain('only this');
    expect(argsIn('ticket-typed').join('\n')).not.toContain('Start work');
    const waits = await started('ticket-waits', '--ticket', 'CLI-7', '--no-start');
    expect(argsIn('ticket-waits').join('\n')).not.toContain('CLI-7');
    // It is the session's ticket all the same.
    expect(startTicketsOf(db, [waits.id]).get(waits.id)?.key).toBe('CLI-7');
  });

  test('new refuses a folder that does not exist', async () => {
    const r = await run('session', 'new', join(box.work, 'missing'));
    expect(r.code).toBe(1);
    expect(r.err).toContain('no such folder');
  });

  test('prompt types and submits; --wait returns when the turn ends', async () => {
    const s = await started('beta');
    const r = await run('session', 'prompt', s.id, 'busy 1', '--wait', '--timeout', '20');
    expect(r.err).toBe('');
    expect(r.out.trim()).toBe('idle');
    expect((await run('session', 'read', s.id, '--lines', '3')).out).toContain('done');
    // a slash command, by the Claude session id
    const sid = s.claudeSessionId ?? '';
    expect((await run('session', 'prompt', sid, '/clear')).code).toBe(0);
    await until(
      () => getHosted(db, s.id)?.claudeSessionId?.startsWith('fake-clear-'),
      'the new id',
    );
  });

  test('keys presses named keys and characters', async () => {
    const s = await started('gamma');
    expect((await run('session', 'keys', s.id, 'h', 'i', 'space', 'x', 'enter')).code).toBe(0);
    await until(
      async () => (await run('session', 'read', s.id)).out.includes('reply: hi x'),
      'the reply',
    );
    const bad = await run('session', 'keys', s.id, 'nosuchkey');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("unknown key 'nosuchkey'");
  });

  test('started by a session while the plan’s share is kept: held, said when, and not from a shell', async () => {
    const from = await started('planner');
    const env = {
      VITRINE_TERMINAL: from.id,
      CLAUDE_CODE_SESSION_ID: from.claudeSessionId ?? '',
    };
    const resetsAt = Date.now() + 3_600_000;
    const five = {
      key: 'five_hour',
      kind: 'five-hour',
      label: '5-hour',
      usedPercent: 95,
      resetsAt,
    };
    const limits = { readAt: Date.now(), windows: [five] };
    const kept = {
      accounts: [{ key: 'ada@example.com', label: null, limits }],
      active: 'ada@example.com',
    };
    const row = db.sqlite.query(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    );
    row.run('planLimitsSeen', JSON.stringify(kept), Date.now());
    try {
      const before = listHosted(db).length;
      const held = await vitrine(
        box,
        ['session', 'new', folder('coupon'), '-t', 'Coupon', '-p', 'Build it', '--ticket', 'CLI-8'],
        { env },
      );
      expect(held.code).toBe(3);
      expect(held.err).toContain(
        'held, not started yet: 5% of the 5-hour window is left, kept for the owner',
      );
      expect(listHosted(db)).toHaveLength(before);
      const entry = db.sqlite
        .query("SELECT payload FROM schedules WHERE target_id = ? AND state = 'active'")
        .get(from.id) as { payload: string };
      expect(JSON.parse(entry.payload)).toMatchObject({
        as: 'start',
        start: { title: 'Coupon', prompt: 'Build it', ticket: { key: 'CLI-8' } },
      });
      // The owner's own start never waits.
      await started('by hand');
    } finally {
      db.sqlite.query("DELETE FROM settings WHERE key = 'planLimitsSeen'").run();
      db.sqlite.query('DELETE FROM schedules WHERE target_id = ?').run(from.id);
    }
  });

  test('--carry-on is the owner’s: refused inside a session, kept from a shell', async () => {
    const inside = await vitrine(box, ['session', 'new', folder('inside'), '--carry-on'], {
      env: { CLAUDE_CODE_SESSION_ID: 'x' },
    });
    expect(inside.code).toBe(1);
    expect(inside.err).toContain('is the owner’s to say');
    const s = await started('marked', '--carry-on');
    expect(limitSwitches(db)[s.id]).toBe(true);
  });

  test('sent from inside another session: recorded with the sender, the owner told once; from a shell, not', async () => {
    const from = await started('sender');
    const to = await started('target');
    const env = {
      VITRINE_TERMINAL: from.id,
      CLAUDE_CODE_SESSION_ID: from.claudeSessionId ?? '',
    };
    const as = (...args: string[]) => vitrine(box, args, { env });
    const told = () =>
      listInbox(db).notifications.filter((n) => n.kind === 'session-sent' && n.count > 0);
    const sid = to.claudeSessionId ?? '';
    expect((await run('session', 'prompt', to.id, 'quote')).code).toBe(0);
    expect(sendsOf(db, sid)).toEqual([]);
    expect(told()).toEqual([]);
    expect((await as('session', 'prompt', to.id, 'quote')).code).toBe(0);
    expect((await as('session', 'keys', to.id, 'x', 'backspace')).code).toBe(0);
    expect(sendsOf(db, sid).map((s) => [s.via, s.keys, s.from.title])).toEqual([
      ['keys', ['', 'Backspace'], 'sender'],
      ['prompt', null, 'sender'],
    ]);
    expect(told().map((n) => [n.count, n.fromSession?.id])).toEqual([
      [2, from.claudeSessionId ?? ''],
    ]);
    // A key the command does not know sends nothing, and says nothing.
    expect((await as('session', 'keys', to.id, 'nosuchkey')).code).toBe(2);
    expect(sendsOf(db, sid)).toHaveLength(2);
    // One session sends another only so many prompts within an hour; the owner's go on.
    const target = getHosted(db, to.id);
    if (!target) throw new Error('no record of the target');
    const { claudeSessionId: sessionId, title } = from;
    for (let n = 1; n < PAIR_PER_HOUR; n++) {
      const sender = { by: 'session', sessionId, hostedId: from.id, title } as const;
      recordSend(db, target, sender, { via: 'prompt', text: `part ${n}` });
    }
    const over = await as('session', 'prompt', to.id, 'one more');
    expect(over.code).toBe(1);
    expect(over.err).toContain('nothing was sent: this session sent that one 20 prompts within an');
    expect(sendsOf(db, sid)).toHaveLength(PAIR_PER_HOUR + 1);
    expect((await run('session', 'prompt', to.id, 'quote')).code).toBe(0);
  });

  test('stop and archive from inside another session: done, recorded with the sender, the owner told; switch and attach refused', async () => {
    const from = await started('stopper');
    const to = await started('stopped');
    const env = {
      VITRINE_TERMINAL: from.id,
      CLAUDE_CODE_SESSION_ID: from.claudeSessionId ?? '',
    };
    const as = (...args: string[]) => vitrine(box, args, { env });
    const sid = to.claudeSessionId ?? '';
    const told = () =>
      listInbox(db)
        .notifications.filter((n) => n.fromSession?.id === from.claudeSessionId)
        .map((n) => n.title)
        .sort();
    const switched = await as('session', 'switch', to.id, '--to', 'sdk');
    expect(switched.code).toBe(1);
    expect(switched.err).toContain('only the owner moves a session between a terminal and');
    expect(getHosted(db, to.id)?.state).toBe('running');
    // From a shell it is asked as ever: refused only for its own reasons.
    const owner = await run('session', 'switch', to.id, '--to', 'sdk');
    expect(owner.err).not.toContain('only the owner');
    // Attach types with no record of who: refused for its own terminal too, and to watch only.
    for (const args of [[to.id], [from.id], [to.id, '--read-only']]) {
      const attached = await as('session', 'attach', ...args);
      expect(attached.code).toBe(1);
      expect(attached.err).toContain('only the owner opens a session in a terminal');
      expect(attached.err).toContain('vitrine session read');
    }
    expect((await run('session', 'attach', to.id)).err).toContain('needs a terminal');
    expect(sendsOf(db, sid)).toEqual([]);

    expect((await as('session', 'stop', to.id)).out).toContain('stopped');
    expect(sendsOf(db, sid).map((s) => [s.via, s.from.title])).toEqual([['stop', 'stopper']]);
    // Asleep already: nothing is stopped, nothing recorded.
    expect((await as('session', 'stop', to.id)).out).toContain('was not running');
    expect(sendsOf(db, sid)).toHaveLength(1);
    expect((await as('session', 'archive', to.id)).out).toContain('archived');
    expect((await as('session', 'archive', to.id)).code).toBe(0);
    expect(sendsOf(db, sid).map((s) => s.via)).toEqual(['archive', 'stop']);
    expect(told()).toEqual(['“stopper” archived “stopped”', '“stopper” stopped “stopped”']);

    // The owner's own, at a shell: done, and told to nobody.
    const other = await started('owners-own');
    expect((await run('session', 'stop', other.id)).code).toBe(0);
    expect((await run('session', 'archive', other.id)).code).toBe(0);
    expect(sendsOf(db, other.claudeSessionId ?? '')).toEqual([]);
    expect(told()).toHaveLength(2);
  });

  test('rename, wake and unarchive of another session: recorded and told once each; of itself, or when nothing changes, not', async () => {
    const from = await started('renamer');
    const to = await started('renamed');
    const env = {
      VITRINE_TERMINAL: from.id,
      CLAUDE_CODE_SESSION_ID: from.claudeSessionId ?? '',
    };
    const as = (...args: string[]) => vitrine(box, args, { env });
    const sid = to.claudeSessionId ?? '';
    const told = () =>
      listInbox(db).notifications.filter((n) => n.fromSession?.id === from.claudeSessionId);
    expect((await as('session', 'rename', to.id, 'Cart totals')).code).toBe(0);
    expect(getHosted(db, to.id)?.title).toBe('Cart totals');
    // The title it has, and one that runs: nothing is done, nothing kept.
    expect((await as('session', 'rename', to.id, 'Cart totals')).code).toBe(0);
    expect((await as('session', 'wake', to.id)).code).toBe(0);
    expect(sendsOf(db, sid).map((s) => [s.via, s.from.title])).toEqual([['rename', 'renamer']]);
    expect(told().map((n) => n.title)).toEqual(['“renamer” renamed “Cart totals”']);
    expect(told()[0]?.body).toContain('It was “renamed”.');

    // The owner stops it at a shell; the session wakes it.
    expect((await run('session', 'stop', to.id)).code).toBe(0);
    expect((await as('session', 'wake', to.id)).out).toContain('running');
    expect((await run('session', 'archive', to.id)).code).toBe(0);
    expect((await as('session', 'unarchive', to.id)).out).toContain('brought back');
    expect((await as('session', 'unarchive', to.id)).code).toBe(0);
    expect(sendsOf(db, sid).map((s) => s.via)).toEqual(['unarchive', 'wake', 'rename']);
    expect(
      told()
        .map((n) => [n.title, n.count])
        .sort(),
    ).toEqual([
      ['“renamer” brought back “Cart totals”', 1],
      ['“renamer” renamed “Cart totals”', 1],
      ['“renamer” woke “Cart totals”', 1],
    ]);

    // Itself: done, with no record.
    expect((await as('session', 'rename', from.id, 'Its own title')).code).toBe(0);
    expect(getHosted(db, from.id)?.title).toBe('Its own title');
    expect(sendsOf(db, from.claudeSessionId ?? '')).toEqual([]);
  });

  test('a session types into one it started: recorded, the owner not told', async () => {
    const from = await started('parent');
    const env = {
      VITRINE_TERMINAL: from.id,
      CLAUDE_CODE_SESSION_ID: from.claudeSessionId ?? '',
    };
    const made = await vitrine(box, ['session', 'new', folder('child'), '-t', 'child'], { env });
    expect(made.code).toBe(0);
    expect(made.out).toContain('running now: 1 of 3 this session may start');
    // One more than one starter may have: refused with the count, and nothing is started.
    setSettings(db, { startedSessionsEach: 1 });
    const more = await vitrine(box, ['session', 'new', folder('child2')], { env });
    resetSettings(db, ['startedSessionsEach']);
    expect([more.code, more.err]).toEqual([
      2,
      expect.stringContaining('1 of 1 sessions that this session started run now'),
    ]);
    const id = /started (\S+)/.exec(made.out)?.[1] ?? '';
    const child = await until(
      async () =>
        (await listJson()).sessions.find(
          (s) => s.id === id && s.status === 'idle' && s.claudeSessionId,
        ),
      'the child to be ready',
    );
    expect((await vitrine(box, ['session', 'prompt', id, 'quote'], { env })).code).toBe(0);
    expect(sendsOf(db, child.claudeSessionId ?? '').map((s) => [s.via, s.from.title])).toEqual([
      ['prompt', 'parent'],
      ['start', 'parent'],
    ]);
    const told = listInbox(db).notifications.filter((n) => n.kind === 'session-sent');
    expect(told.filter((n) => n.fromSession?.id === from.claudeSessionId)).toEqual([]);
  });

  test('wait follows Claude: waiting on the owner, a timeout, and exited', async () => {
    const s = await started('delta');
    await run('session', 'prompt', s.id, 'ask');
    const waiting = await run('session', 'wait', s.id, '--until', 'waiting', '--timeout', '10');
    expect(waiting.out.trim()).toBe('waiting');
    const timeout = await run('session', 'wait', s.id, '--until', 'busy', '--timeout', '0.5');
    expect(timeout.code).toBe(1);
    expect(timeout.err).toContain('timed out (waiting)');
    const refused = await run('session', 'prompt', s.id, 'more');
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('waiting on a question');
    expect((await run('session', 'prompt', s.id, '/exit', '--force')).code).toBe(0);
    const exited = await run('session', 'wait', s.id, '--until', 'exited', '--timeout', '10');
    expect(exited.out.trim()).toBe('exited');
    expect((await run('session', 'wait', s.id, '--timeout', '1')).err).toContain(
      'the session exited',
    );
  });

  test('stop ends a session; wake resumes it by its Claude session id', async () => {
    const s = await started('epsilon');
    const stop = await run('session', 'stop', s.id);
    // Claude Code ends with 129 when hung up: asked for, that is a stop, not an exit code.
    expect(stop.out.trim()).toBe(`${s.id.slice(0, 8)} stopped`);
    expect(getHosted(db, s.id)).toMatchObject({ state: 'exited', exitReason: 'stopped' });
    expect((await run('session', 'list')).out).toContain('sleeping (stopped by you)');
    const wake = await run('session', 'wake', s.id);
    expect(wake.code).toBe(0);
    expect(wake.out).toContain(`resuming ${s.claudeSessionId}`);
    await until(
      async () =>
        (await run('session', 'read', s.id, '--lines', '3')).out.includes(
          `fake claude ${s.claudeSessionId} ready`,
        ),
      'the resumed claude',
    );
    expect((await run('session', 'wake', s.id)).out).toContain('running');
  });

  test('a session that ends on its own keeps its exit code', async () => {
    const s = await started('crashing');
    expect((await run('session', 'prompt', s.id, 'crash')).code).toBe(0);
    await until(() => getHosted(db, s.id)?.state === 'exited', 'the crash');
    expect(getHosted(db, s.id)).toMatchObject({ exitCode: 3, exitReason: 'crashed' });
    expect((await run('session', 'stop', s.id)).out.trim()).toBe(
      `${s.id.slice(0, 8)} was not running: sleeping (crashed, code 3)`,
    );
  });

  test('prompt returns once Claude took the prompt up; a wait right after waits for its turn', async () => {
    const s = await started('iota');
    const before = Date.now();
    // Claude takes a second to go busy: prompt returns only once it has.
    expect((await run('session', 'prompt', s.id, 'slow 1')).code).toBe(0);
    const row = getHosted(db, s.id);
    expect(row ? statusOf(liveRecordOf(row, readLive())) : null).toBe('busy');
    const waited = await run('session', 'wait', s.id, '--until', 'idle', '--timeout', '20');
    expect(waited.out.trim()).toBe('idle');
    expect(Date.now() - before).toBeGreaterThan(1500);
    expect((await run('session', 'read', s.id, '--lines', '3')).out).toContain('done');
    expect(getHosted(db, s.id)?.promptedAt ?? 0).toBeGreaterThanOrEqual(before);
  });

  test('a prompt Claude never takes up makes prompt fail', async () => {
    writeFileSync(join(folder('stuck'), '.deaf'), '');
    const s = await started('stuck');
    const r = await run('session', 'prompt', s.id, 'anything', '--accept-timeout', '1');
    expect(r.code).toBe(1);
    expect(r.err).toContain('the prompt was not taken up within 1 s: Claude still says idle');
  });

  test('a wait just after a prompt, before Claude went busy, waits for the turn; --next likewise', async () => {
    const s = await started('kappa');
    const keys = ['b', 'u', 's', 'y', 'space', '1', 'enter'];
    // Each wait gives up after 20 s and says why; the test's own limit leaves room for two.
    const waitInBackground = (...extra: string[]) => {
      const proc = Bun.spawn(
        [
          process.execPath,
          MAIN,
          'session',
          'wait',
          s.id,
          '--until',
          'idle',
          '--timeout',
          '20',
          ...extra,
        ],
        { cwd: box.root, env: box.env, stdout: 'pipe', stderr: 'pipe' },
      );
      let doneAt = 0;
      const done = proc.exited.then(async () => {
        doneAt = Date.now();
        // What it printed: the state reached, else why it gave up.
        const out = (await new Response(proc.stdout).text()).trim();
        return out || (await new Response(proc.stderr).text()).trim();
      });
      return { done, finishedAt: () => doneAt };
    };
    // A prompt was just submitted (as `prompt` records it), and Claude has not picked it up yet.
    updateHosted(db, s.id, { promptedAt: Date.now() });
    const afterPrompt = waitInBackground();
    await Bun.sleep(800);
    const typedAt = Date.now();
    expect((await run('session', 'keys', s.id, ...keys)).code).toBe(0);
    expect(await afterPrompt.done).toBe('idle');
    expect(afterPrompt.finishedAt()).toBeGreaterThan(typedAt + 500);
    // With --next, the idle the session is in now does not count; without, it does.
    updateHosted(db, s.id, { promptedAt: null });
    const plain = await run('session', 'wait', s.id, '--until', 'idle', '--timeout', '1');
    expect(plain.out.trim()).toBe('idle');
    const next = waitInBackground('--next');
    await Bun.sleep(800);
    const nextTypedAt = Date.now();
    expect((await run('session', 'keys', s.id, ...keys)).code).toBe(0);
    expect(await next.done).toBe('idle');
    expect(next.finishedAt()).toBeGreaterThan(nextTypedAt + 500);
  }, 60_000);

  test('new says when Claude Code asks to trust the folder, and presses nothing there', async () => {
    // Claude Code 2.1.353's dialog: "No, exit" chosen first.
    const asked = folder('lambda');
    writeFileSync(join(asked, '.untrusted'), '');
    const plain = await run('session', 'new', asked, '-t', 'lambda', '-p', 'after the dialog');
    expect(plain.code).toBe(0);
    expect(plain.out).toContain("the session waits at Claude Code's folder trust dialog");
    const id = /started (\S+)/.exec(plain.out)?.[1] ?? '';
    const screen = (await run('session', 'read', id)).out;
    expect(screen).toContain('Trust this folder?');
    expect(screen).toContain('❯ No, exit');
    // The list says what it waits on.
    const asking = await until(
      async () => (await listJson()).sessions.find((x) => x.id === id && x.dialog === 'trust'),
      'the dialog in the list',
    );
    expect(asking.status).toBeNull();
    expect(asking.state).toBe('running');
    expect((await run('session', 'list')).out).toMatch(/asks to trust the folder/);
    // The owner answers Yes: Claude starts and still gets the first prompt.
    expect((await run('session', 'keys', id, 'down')).code).toBe(0);
    await until(
      async () => (await run('session', 'read', id)).out.includes('❯ Yes, I trust'),
      'Yes chosen',
    );
    expect((await run('session', 'keys', id, 'enter')).code).toBe(0);
    const up = await until(
      async () => (await listJson()).sessions.find((x) => x.id === id && x.status === 'idle'),
      'Claude past the dialog',
    );
    expect(up.dialog ?? null).toBeNull();
    expect((await run('session', 'read', id)).out).toContain('first prompt: after the dialog');
  });

  test('a session that ends at the trust dialog (No, exit) says so, not that it crashed', async () => {
    const asked = folder('lambda2');
    writeFileSync(join(asked, '.untrusted'), '');
    const id =
      /started (\S+)/.exec((await run('session', 'new', asked, '-t', 'lambda2')).out)?.[1] ?? '';
    await until(
      async () => (await run('session', 'read', id)).out.includes('❯ No, exit'),
      'the dialog',
    );
    expect((await run('session', 'keys', id, 'enter')).code).toBe(0);
    const ended = await until(
      async () => (await listJson()).sessions.find((x) => x.id === id && x.state === 'exited'),
      'the end',
    );
    expect(ended.exitReason).toBe('untrusted');
    expect(ended.exitCode).toBe(1);
    expect((await run('session', 'list')).out).toMatch(/sleeping \(folder not trusted\)/);
  });

  test('with no claude to run, it says so and how to get one', async () => {
    const away = `${box.fakeClaude}.away`;
    renameSync(box.fakeClaude, away);
    try {
      const r = await run('session', 'new', folder('no-claude'), '-t', 'no-claude');
      expect(r.code).toBe(1);
      const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
      expect(r.err).toContain('Claude Code did not start: no claude command was found');
      expect(r.err).toContain('https://claude.com/claude-code');
      expect(r.err).toContain(`vitrine session wake ${id.slice(0, 8)}`);
      expect((await run('session', 'list')).out).toContain(
        'sleeping (Claude Code not found, code 127)',
      );
      expect((await run('session', 'rm', id)).code).toBe(0);
    } finally {
      renameSync(away, box.fakeClaude);
    }
  });

  test('wake and prompt of a sleeping session with no claude to run say the same, never "running"', async () => {
    const s = await started('claude-gone');
    expect((await run('session', 'stop', s.id)).code).toBe(0);
    const ref = s.id.slice(0, 8);
    const away = `${box.fakeClaude}.away`;
    renameSync(box.fakeClaude, away);
    try {
      const wake = await run('session', 'wake', s.id);
      expect(wake.code).toBe(1);
      expect(wake.out).not.toContain('running');
      const prompt = await run('session', 'prompt', s.id, 'hello');
      expect(prompt.code).toBe(1);
      expect(prompt.err).toContain('the prompt was not sent.');
      for (const { err } of [wake, prompt]) {
        expect(err).toContain('Claude Code did not start: no claude command was found');
        expect(err).toContain('https://claude.com/claude-code');
        expect(err).toContain(`vitrine session wake ${ref}`);
      }
      // Bringing one back from the archive starts nothing, so there is nothing to say.
      expect((await run('session', 'archive', s.id)).code).toBe(0);
      expect((await run('session', 'unarchive', s.id)).out).toContain(`brought back ${ref}`);
    } finally {
      renameSync(away, box.fakeClaude);
    }
    expect((await run('session', 'wake', s.id)).out).toContain(`${ref} running`);
  });

  test('--trust moves to Yes, sees it chosen, then presses Enter; the first prompt follows', async () => {
    // Claude Code 2.1.353's dialog and 2.1's, "No, exit" chosen first; then the older numbered
    // one, Yes first.
    for (const [name, marker] of [
      ['mu', '.untrusted'],
      ['mu3', '.untrusted-2.1'],
      ['mu2', '.untrusted-numbered'],
    ] as const) {
      const trusting = folder(name);
      writeFileSync(join(trusting, marker), '');
      const trusted = await run(
        'session',
        'new',
        trusting,
        '-t',
        name,
        '--trust',
        '-p',
        'set it up',
      );
      expect(trusted.out).toContain('trusted the folder');
      const tid = /started (\S+)/.exec(trusted.out)?.[1] ?? '';
      await until(
        async () => (await listJson()).sessions.find((x) => x.id === tid && x.status === 'idle'),
        `the trusted session in ${name}`,
      );
      const screen = (await run('session', 'read', tid)).out;
      expect(screen).toContain('trusted');
      expect(screen).toContain('first prompt: set it up');
    }
    // No dialog: --trust answers nothing and says nothing.
    const calm = await run('session', 'new', folder('nu'), '-t', 'nu', '--trust');
    expect(calm.out).not.toContain('trust');
  });

  test('read --conversation leaves out the input box and the status lines under it', async () => {
    writeFileSync(join(folder('xi'), '.box'), '');
    const s = await started('xi');
    expect(
      (await run('session', 'prompt', s.id, 'boxed', '--wait', '--timeout', '20')).out.trim(),
    ).toBe('idle');
    // The raw screen ends with the input box and its status line, drawn after the reply.
    await until(async () => {
      const raw = (await run('session', 'read', s.id)).out;
      return raw.slice(raw.lastIndexOf('reply: boxed')).includes('? for shortcuts');
    }, 'the input box under the reply');
    const conversation = (await run('session', 'read', s.id, '--conversation')).out;
    expect(conversation.trimEnd().endsWith('reply: boxed')).toBe(true);
  });

  test('a claude -p started inside a session never takes its record over', async () => {
    const s = await started('omicron');
    const seen = new Set<string | null>();
    const proc = Bun.spawn(
      [process.execPath, MAIN, 'session', 'prompt', s.id, 'nested', '--wait', '--timeout', '20'],
      { cwd: box.root, env: box.env, stdout: 'pipe', stderr: 'pipe' },
    );
    while (proc.exitCode === null) {
      seen.add(getHosted(db, s.id)?.claudeSessionId ?? null);
      await Bun.sleep(20);
    }
    expect((await new Response(proc.stdout).text()).trim()).toBe('idle');
    expect((await run('session', 'read', s.id, '--lines', '6')).out).toContain('nested: hello');
    await Bun.sleep(400);
    seen.add(getHosted(db, s.id)?.claudeSessionId ?? null);
    expect([...seen]).toEqual([s.claudeSessionId]);
  });

  test('the replacements of herdr agent wait and prompt work from inside the session', async () => {
    const s = await started('pi');
    const inside = async (command: string) => {
      const r = await child(['/bin/sh', '-c', command], {
        cwd: box.root,
        env: { ...box.env, VITRINE_TERMINAL: s.id },
      });
      return { exitCode: r.code, stdout: r.stdout };
    };
    const vitrineSh = '"$FAKE_BUN" "$FAKE_MAIN"';
    // The turn that ran the script is still going when the script starts waiting.
    expect((await run('session', 'prompt', s.id, 'busy 2')).code).toBe(0);
    const waited = await inside(
      `${vitrineSh} session wait "$VITRINE_TERMINAL" --until idle --timeout 3600`,
    );
    expect(waited.stdout.toString().trim()).toBe('idle');
    expect((await run('session', 'read', s.id, '--lines', '3')).out).toContain('done');
    const compacted = await inside(
      `${vitrineSh} session prompt "$VITRINE_TERMINAL" "/compact keep the plan" --wait --timeout 900`,
    );
    expect([compacted.exitCode, compacted.stdout.toString().trim()]).toEqual([0, 'idle']);
    expect((await run('session', 'read', s.id, '--lines', '3')).out).toContain('Compacted');
    const resumed = await inside(
      `${vitrineSh} session prompt "$VITRINE_TERMINAL" "Continue from the handoff."`,
    );
    expect(resumed.exitCode).toBe(0);
  });

  test('doctor says when the daemon is not what is installed', async () => {
    const root = join(box.root, 'installed');
    mkdirSync(join(root, 'dist'), { recursive: true });
    const binary = join(root, 'dist', 'vitrine');
    // An installed binary that answers its protocol, and, when given, the Bun it was built with.
    const doctor = async (protocol: number, bun?: string) => {
      const version = bun ? `vitrine 0.3.0, built with Bun ${bun}` : protocol;
      writeFileSync(
        binary,
        `#!/bin/sh\nif [ "$1" = --version ]; then echo "${version}"; else echo ${protocol}; fi\n`,
      );
      chmodSync(binary, 0o755);
      // VITRINE_PORT: doctor's probe of this machine's server (paths.ts localUrl) reaches no real one.
      const env = { VITRINE_ROOT: root, VITRINE_PORT: '9' };
      return (await vitrine(box, ['doctor'], { env })).out;
    };
    expect(await doctor(99)).toContain(
      `the daemon speaks protocol ${PROTOCOL}, the installed binary (${binary}) 99: ./install.sh restarts it`,
    );
    expect(await doctor(PROTOCOL)).toContain(`the daemon started before ${binary} was built`);
    // the daemon says which Bun built it
    expect(await doctor(PROTOCOL, '9.9.9')).toContain(
      `the daemon was built with Bun ${Bun.version}, ${binary} with Bun 9.9.9: ` +
        './install.sh --restart-sessions moves it on',
    );
    expect(await doctor(PROTOCOL, Bun.version)).toContain(
      `the daemon started before ${binary} was built`,
    );
  });

  test('rename and rm', async () => {
    const s = await started('zeta');
    expect((await run('session', 'rename', s.id, 'Renamed one')).out).toContain('"Renamed one"');
    expect(getHosted(db, s.id)?.title).toBe('Renamed one');
    const inside = await vitrine(box, ['session', 'rm', s.id], {
      env: { CLAUDE_CODE_SESSION_ID: 'x' },
    });
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('only the owner removes a session for good');
    expect(getHosted(db, s.id)).not.toBeNull();
    const rm = await run('session', 'rm', s.id.slice(0, 8));
    expect(rm.out).toContain('removed');
    expect(getHosted(db, s.id)).toBeNull();
    expect((await run('session', 'read', s.id)).code).toBe(1);
  });

  test('attach shows the screen, types, and detaches with Ctrl-\\', async () => {
    const s = await started('eta');
    const decoder = new TextDecoder();
    let screen = '';
    const env = { ...box.env };
    const proc = Bun.spawn([process.execPath, MAIN, 'session', 'attach', s.id], {
      cwd: box.root,
      env,
      terminal: {
        cols: 100,
        rows: 30,
        data: (_t, data) => {
          screen += decoder.decode(data, { stream: true });
        },
      },
    });
    const term = proc.terminal;
    if (!term) throw new Error('no terminal');
    await until(() => screen.includes(`fake claude ${s.claudeSessionId} ready`), 'the snapshot');
    term.write('from attach\r');
    await until(() => screen.includes('reply: from attach'), 'the reply');
    term.write('\x1c');
    const code = await proc.exited;
    term.close();
    expect(code).toBe(0);
    expect(screen).toContain(`detached from ${s.id.slice(0, 8)}`);
    // the session took the attached terminal's size, and still runs
    const now = (await listJson()).sessions.find((x) => x.id === s.id);
    expect([now?.cols, now?.rows, now?.state]).toEqual([100, 30, 'running']);
    // without a terminal, attach is refused
    const plain = await run('session', 'attach', s.id);
    expect(plain.code).toBe(1);
    expect(plain.err).toContain('needs a terminal');
  }, 30_000);

  test('import-herdr makes sleeping sessions of Claude panes, read-only, and never twice', async () => {
    const sid = 'herdr-session-0001';
    // The transcript names the folder the session was started in.
    const project = join(box.claudeDir, 'projects', '-work-theta');
    mkdirSync(project, { recursive: true });
    writeFileSync(
      join(project, `${sid}.jsonl`),
      `${JSON.stringify({ type: 'user', cwd: folder('theta'), sessionId: sid })}\n`,
    );
    const herdr = join(box.root, 'herdr');
    const panes = {
      id: 'cli:pane:list',
      result: {
        panes: [
          {
            agent: 'claude',
            agent_session: { agent: 'claude', kind: 'id', value: sid },
            agent_status: 'idle',
            cwd: '/somewhere/else',
            label: 'Theta ticket',
            pane_id: 'w1:p1',
            workspace_id: 'w1',
          },
          { agent: null, cwd: '/tmp', pane_id: 'w1:p2', label: 'a shell' },
        ],
      },
    };
    // The fake herdr answers pane list and records anything else it is asked.
    writeFileSync(
      herdr,
      `#!/bin/sh\nif [ "$1 $2" = "pane list" ]; then cat <<'EOF'\n${JSON.stringify(panes)}\nEOF\nelse echo "$@" >> "${box.root}/herdr-writes"; fi\n`,
    );
    chmodSync(herdr, 0o755);
    const env = { VITRINE_HERDR_BIN: herdr };
    const dry = await vitrine(box, ['session', 'import-herdr', '--dry-run'], { env });
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('would add  "Theta ticket"');
    expect(dry.out).toContain('skipped: no Claude session');
    expect(listHosted(db).some((r) => r.claudeSessionId === sid)).toBe(false);
    const real = await vitrine(box, ['session', 'import-herdr'], { env });
    expect(real.out).toContain('1 session added, sleeping');
    const row = listHosted(db).find((r) => r.claudeSessionId === sid);
    expect(row).toMatchObject({
      state: 'sleeping',
      origin: 'herdr',
      originRef: 'w1:p1',
      title: 'Theta ticket',
      cwd: join(box.work, 'theta'),
    });
    const again = await vitrine(box, ['session', 'import-herdr'], { env });
    expect(again.out).toContain('skipped: hosted already');
    expect(Bun.file(join(box.root, 'herdr-writes')).size).toBe(0);
  });

  test('a herdr pane whose Claude session now runs in a terminal window: where it runs, never herdr', async () => {
    const sid = 'herdr-session-0002';
    const project = join(box.claudeDir, 'projects', '-work-iota');
    mkdirSync(project, { recursive: true });
    writeFileSync(
      join(project, `${sid}.jsonl`),
      `${JSON.stringify({ type: 'user', cwd: folder('iota'), sessionId: sid })}\n`,
    );
    // Claude Code's live file: the session runs, in this test's process.
    const liveFile = join(box.claudeDir, 'sessions', 'iota.json');
    mkdirSync(dirname(liveFile), { recursive: true });
    writeFileSync(
      liveFile,
      JSON.stringify({ pid: process.pid, sessionId: sid, cwd: folder('iota'), startedAt: 1 }),
    );
    // herdr still lists the pane it once ran in; ps shows the process in a Terminal window.
    const herdr = join(box.root, 'herdr-iota');
    const panes = {
      result: {
        panes: [
          {
            agent: 'claude',
            agent_session: { agent: 'claude', value: sid },
            cwd: folder('iota'),
            label: 'Iota ticket',
            pane_id: 'w2:p1',
          },
        ],
      },
    };
    writeFileSync(herdr, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(panes)}\nEOF\n`);
    const ps = join(box.root, 'ps-iota');
    writeFileSync(
      ps,
      `#!/bin/sh\ncat <<'EOF'\n  744     1 ??       /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal\n  910   744 ttys003  -zsh\n${process.pid}   910 ttys003  claude\nEOF\n`,
    );
    chmodSync(herdr, 0o755);
    chmodSync(ps, 0o755);
    const env = { VITRINE_HERDR_BIN: herdr, VITRINE_PS_BIN: ps };
    try {
      const imported = await vitrine(box, ['session', 'import-herdr'], { env });
      expect(imported.out).toContain(
        '(running elsewhere, in Terminal: close it there before opening it here)',
      );
      expect(imported.out).not.toContain('running in herdr');
      const list = await vitrine(box, ['session', 'list'], { env });
      expect(list.out).toMatch(/running elsewhere: in Terminal, since .* \(pid \d+, ttys003\)/);
      const json = JSON.parse((await vitrine(box, ['session', 'list', '--json'], { env })).out) as {
        sessions: HostedSession[];
      };
      const row = json.sessions.find((s) => s.claudeSessionId === sid);
      expect(row).toMatchObject({
        origin: 'herdr',
        state: 'sleeping',
        liveElsewhere: true,
        liveWhere: { kind: 'terminal', name: 'Terminal', tty: 'ttys003', pid: process.pid },
      });
    } finally {
      rmSync(liveFile, { force: true });
    }
  });

  test('session list says what a branch was copied from, --json with its id', async () => {
    const parentId = 'bbbbbbbb-7777-4000-8000-000000000001';
    const row = createHosted(db, {
      cwd: folder('branched'),
      title: 'The other layout',
      claudeSessionId: 'bbbbbbbb-7777-4000-8000-000000000002',
      state: 'sleeping',
      origin: 'new',
    });
    recordLink(db, { sessionId: row.claudeSessionId ?? '', parentId, learned: 'transcript' });
    expect((await run('session', 'list')).out).toContain('The other layout (branch of bbbbbbbb)');
    const listed = (await listJson()).sessions;
    expect(listed.find((s) => s.id === row.id)).toMatchObject({ parentId, threadRoot: parentId });
    expect(listed.some((s) => s.id !== row.id && s.parentId)).toBe(false);
  });

  test('session list --long and --short: by type, said after the title and in --json', async () => {
    const made = (title: string) =>
      createHosted(db, { cwd: folder(title), title, state: 'sleeping', origin: 'new' });
    const [keeper, brief] = [made('Keeps the shop up'), made('One small fix')];
    makeLong(db, { sessionId: null, hostedId: keeper.id }, 'Keep the shop up');
    const long = (await run('session', 'list', '--long')).out;
    expect(long).toContain('Keeps the shop up (long-living)');
    expect(long).not.toContain('One small fix');
    const short = (await run('session', 'list', '--short')).out;
    expect(short).toContain('One small fix');
    expect(short).not.toContain('Keeps the shop up');
    const listed = (await listJson()).sessions;
    expect(listed.find((s) => s.id === keeper.id)?.long).toEqual({ mode: 'long' });
    expect(listed.find((s) => s.id === brief.id)?.long).toBeNull();
    const both = await run('session', 'list', '--long', '--short');
    expect(both.code).toBe(2);
    expect(both.err).toContain('give --long or --short, not both');
  });

  test('session branch is the owner’s, says why it cannot, and is in the help', async () => {
    const row = createHosted(db, {
      cwd: folder('to-branch'),
      state: 'sleeping',
      origin: 'new',
    });
    const refused = await run('session', 'branch', row.id);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('Nothing to branch yet');
    const inside = await vitrine(box, ['session', 'branch', row.id], {
      env: { CLAUDE_CODE_SESSION_ID: 'x' },
    });
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('only the owner branches a session');
    expect((await run('--help')).out).toContain('session branch');
  });

  test('session ask is the owner’s, says why it cannot, and is in the help', async () => {
    const row = createHosted(db, { cwd: folder('to-ask'), state: 'sleeping', origin: 'new' });
    const refused = await run('session', 'ask', row.id, 'What is left?');
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('Nothing to ask yet');
    const inside = await vitrine(box, ['session', 'ask', row.id, 'What is left?'], {
      env: { CLAUDE_CODE_SESSION_ID: 'x' },
    });
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('only the owner asks a session');
    expect((await run('--help')).out).toContain('session ask');
  });

  test('archive puts a running session to sleep and out of the list; unarchive brings it back', async () => {
    const archivedNow = async () => {
      const said = await run('session', 'list', '--archived', '--json');
      return (JSON.parse(said.out) as { sessions: HostedSession[] }).sessions;
    };
    // Those another test here archived.
    const before = new Set((await archivedNow()).map((x) => x.id));
    const s = await started('archived-one');
    const archived = await run('session', 'archive', s.id.slice(0, 8));
    expect(archived.code).toBe(0);
    expect(archived.out).toContain(`archived ${s.id.slice(0, 8)}`);
    expect(getHosted(db, s.id)).toMatchObject({
      state: 'sleeping',
      sleptWhy: 'archived',
      archivedWhy: 'owner',
    });
    expect((await listJson()).sessions.some((x) => x.id === s.id)).toBe(false);
    const table = (await run('session', 'list')).out;
    expect(table).toMatch(/\d+ archived \(--archived lists them\)/);
    const only = (await archivedNow()).filter((x) => !before.has(x.id));
    expect(only.map((x) => x.id)).toEqual([s.id]);
    expect(only[0]).toMatchObject({ archivedWhy: 'owner', sleptWhy: 'archived' });
    expect((await run('session', 'list', '--archived')).out).toContain('sleeping (archived)');
    expect((await run('session', 'unarchive', s.id)).out).toContain('brought back');
    expect(getHosted(db, s.id)).toMatchObject({ archivedAt: null, state: 'sleeping' });
    expect((await listJson()).sessions.some((x) => x.id === s.id)).toBe(true);
    expect((await run('session', 'archive', 'no-such-session')).code).toBe(1);
  });

  test('list and rm work on the records alone without the daemon', async () => {
    await daemon?.stop();
    daemon = null;
    const listed = await listJson();
    expect(listed.daemon).toBe(false);
    expect(listed.sessions.length).toBeGreaterThan(0);
    const table = (await run('session', 'list')).out;
    expect(table).toContain('the session daemon is not running');
    // The daemon's stop put what ran to sleep: nobody stopped those sessions.
    expect(listed.sessions.some((s) => s.state === 'sleeping' && s.exitReason === 'stopped')).toBe(
      true,
    );
    expect(table).toMatch(/ sleeping /);
    expect(table).not.toContain('sleeping (stopped by you)');
    const herdr = listed.sessions.find((x) => x.origin === 'herdr');
    if (!herdr) throw new Error('no imported session');
    expect((await run('session', 'rm', herdr.id)).code).toBe(0);
    expect(getHosted(db, herdr.id)).toBeNull();
    const wake = await run('session', 'wake', listed.sessions[0]?.id ?? '');
    expect(wake.code).toBe(1);
    expect(wake.err).toContain('the session daemon is not running');
    expect((await vitrine(box, ['doctor'], { env: { VITRINE_PORT: '9' } })).out).toMatch(
      /sessions\s+daemon NOT running/,
    );
  });
});

describe('vitrine session on one through the Agent SDK, on its fake daemon', () => {
  let sdk: SdkDaemonFake;
  beforeAll(() => {
    sdk = new SdkDaemonFake(join(box.root, 'sdk.sock'));
  });
  afterAll(() => sdk.stop());

  const session = (...args: string[]) =>
    vitrine(box, ['session', ...args], { env: { VITRINE_SESSIONS_SOCKET: sdk.socket } });

  function sdkSession(title: string, state: Partial<SdkState> = {}): HostedRow {
    const made = createHosted(db, {
      cwd: folder(title),
      title,
      state: 'running',
      origin: 'new',
      claudeSessionId: crypto.randomUUID(),
    });
    const row = updateHosted(db, made.id, { backing: 'chat', pid: process.pid }) as HostedRow;
    sdk.add(row, state);
    sdk.asked.length = 0;
    return row;
  }

  test('prompt is taken as the daemon takes it; wait follows the daemon’s word, with no live file', async () => {
    const row = sdkSession('basket');
    expect((await session('prompt', row.id, 'Add the total')).code).toBe(0);
    expect(sdk.prompts(row.id)).toEqual(['Add the total']);
    const late = await session('wait', row.id, '--until', 'idle', '--timeout', '1');
    expect(late.code).toBe(1);
    expect(late.err).toContain('timed out (busy)');
    const ended = session('wait', row.id, '--until', 'idle', '--timeout', '20');
    await Bun.sleep(300);
    sdk.say(row.id, { turn: false });
    expect((await ended).out.trim()).toBe('idle');
    // Idle already is no news for --next.
    expect((await session('wait', row.id, '--next', '--timeout', '1')).code).toBe(1);
    expect(sdk.screenCalls()).toEqual([]);
  });

  test('list: --sdk and --terminal keep one kind, and not both at once', async () => {
    const row = sdkSession('kinds');
    const made = createHosted(db, {
      cwd: folder('kinds-term'),
      title: 'kinds-term',
      state: 'exited',
      origin: 'new',
    });
    // From the records, which hold both kinds: the fake daemon knows its own sessions only.
    const env = { VITRINE_SESSIONS_SOCKET: join(box.root, 'no-daemon.sock') };
    const listed = async (...flags: string[]) => {
      const { out } = await vitrine(box, ['session', 'list', '--json', ...flags], { env });
      const { sessions } = JSON.parse(out) as { sessions: { id: string; backing?: string }[] };
      return sessions;
    };
    const chat = await listed('--sdk');
    expect(chat.map((s) => s.id)).toContain(row.id);
    expect(chat.every((s) => s.backing === 'chat')).toBe(true);
    const terminals = await listed('--terminal');
    expect(terminals.map((s) => s.id)).toContain(made.id);
    expect(terminals.every((s) => s.backing !== 'chat')).toBe(true);
    const both = await session('list', '--sdk', '--terminal');
    expect(both.code).not.toBe(0);
    expect(both.err).toContain('not both');
    deleteHosted(db, made.id);
  });

  test('a held request: prompt refused in words, wait says waiting', async () => {
    const row = sdkSession('stock', { turn: true });
    sdk.hold(row.id, heldRequest({ requestId: 'req-1' }));
    const refused = await session('prompt', row.id, 'Go on');
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('Claude is waiting on a question');
    expect((await session('wait', row.id, '--timeout', '20')).out.trim()).toBe('waiting');
    expect(sdk.screenCalls()).toEqual([]);
  });

  test('read prints the last reply, from the transcript once the daemon has none', async () => {
    const row = sdkSession('orders');
    expect((await session('read', row.id)).out.trim()).toBe('Its last reply.');
    const dir = join(box.claudeDir, 'projects', 'orders');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${row.claudeSessionId}.jsonl`),
      `${JSON.stringify({
        type: 'assistant',
        uuid: 'a-1',
        isSidechain: false,
        timestamp: new Date().toISOString(),
        message: {
          id: 'msg-1',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [{ type: 'text', text: 'The orders add up.' }],
        },
      })}\n`,
    );
    const { said } = sdk;
    sdk.said = '';
    try {
      expect((await session('read', row.id)).out.trim()).toBe('The orders add up.');
    } finally {
      sdk.said = said;
    }
  });

  test('keys are refused in words, but for a lone Esc, which stops the turn; stop and wake', async () => {
    const row = sdkSession('returns', { turn: true });
    const keys = await session('keys', row.id, 'down', 'enter');
    expect(keys.code).toBe(1);
    expect(keys.err).toContain(SDK_NO_TERMINAL);
    expect(sdk.asked).toEqual([]);
    expect((await session('keys', row.id, 'esc')).code).toBe(0);
    expect(sdk.sessions.get(row.id)?.state.turn).toBe(false);
    expect((await session('stop', row.id)).out).toContain('stopped');
    expect((await session('wake', row.id)).out).toContain(`resuming ${row.claudeSessionId}`);
    expect(sdk.screenCalls()).toEqual([]);
  });
});
