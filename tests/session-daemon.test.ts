// The session daemon as a process, through its socket: sessions with a fake claude, the
// hook-reported session id, attach, restore after a restart, eager wakes, the duplicate-session
// guard, notifications and a viewer that cannot keep up.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted, listHosted } from '../src/core/hosted.ts';
import { setSettings } from '../src/core/settings.ts';
import { call, DaemonConnection, DaemonError } from '../src/daemon/client.ts';
import { screenPath, socketPath } from '../src/daemon/paths.ts';
import { type Daemon, sandbox, startDaemon, until } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-daemon-');
// This process reads the same store and finds the same socket as the daemon (both are read at
// each use, so setting them here is in time).
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;

const db = open();
let daemon: Daemon;

beforeAll(async () => {
  daemon = await startDaemon(box, { VITRINE_NOTIFY_AFTER_MS: '800' });
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

/** A folder of its own per session, so claude.args and claude.env do not mix. */
function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

const claudeId = (id: string) => getHosted(db, id)?.claudeSessionId ?? null;

/**
 * The Claude session id a new session's claude reported (through its SessionStart hook, or the
 * daemon read it from Claude's live file). A timeout says how far the session got.
 */
const reportedId = (session: { id: string; pid: number | null }) =>
  until(
    () => claudeId(session.id),
    `the Claude session id of ${session.id}`,
    10_000,
    () => {
      const row = getHosted(db, session.id);
      const live = existsSync(join(box.claudeDir, 'sessions', `${session.pid}.json`));
      const log = daemon.log().trim().split('\n').slice(-4).join(' | ');
      return (
        `record ${row?.state ?? 'gone'} with pid ${row?.pid ?? 'none'}, ` +
        `claude's live file ${live ? 'written' : 'not written'}; daemon log: ${log}`
      );
    },
  );

interface Watch {
  conn: DaemonConnection;
  text: () => string;
  screens: string[];
  messages: { t: string; [key: string]: unknown }[];
  closed: () => boolean;
}

async function watch(session: string, extra: Record<string, unknown> = {}): Promise<Watch> {
  const decoder = new TextDecoder();
  let text = '';
  let closed = false;
  const screens: string[] = [];
  const messages: Watch['messages'] = [];
  const conn = await DaemonConnection.open({
    message: (m) => messages.push(m),
    output: (bytes) => {
      text += decoder.decode(bytes, { stream: true });
    },
    screen: (bytes) => screens.push(decoder.decode(bytes)),
    close: () => {
      closed = true;
    },
  });
  conn.send({ t: 'attach', session, ...extra });
  return { conn, text: () => text, screens, messages, closed: () => closed };
}

describe('the session daemon', () => {
  test('a new session runs claude in its folder and learns the Claude session id from the hook', async () => {
    const cwd = folder('new');
    const session = await call('create', { cwd, title: 'First', prompt: 'hello there' });
    expect(session.state).toBe('running');
    expect(session.title).toBe('First');
    expect(session.origin).toBe('new');
    const sid = await reportedId(session);
    expect(sid).toBe(`fake-${session.pid}-${sid.split('-')[2]}`);
    expect(read(join(cwd, 'claude.args')).trim()).toBe('hello there');
    const env = read(join(cwd, 'claude.env'));
    expect(env).toContain(`VITRINE_TERMINAL=${session.id}\n`);
    expect(env).toContain('TERM=xterm-256color\n');
    expect(env).not.toContain('CLAUDECODE=');
    const listed = await until(
      async () => (await call('list', {})).find((s) => s.id === session.id && s.status === 'idle'),
      "Claude's status",
    );
    expect(listed.claudeSessionId).toBe(sid);
  });

  test('an attached viewer gets a snapshot, then live output; input from either viewer arrives', async () => {
    const session = await call('create', { cwd: folder('attach'), title: 'Attach' });
    await reportedId(session);
    await until(
      async () => (await call('read', { id: session.id })).text.includes('ready'),
      'ready',
    );
    const a = await watch(session.id, { cols: 100, rows: 30 });
    const b = await watch(session.id, { cols: 90, rows: 25 });
    await until(() => a.screens.length > 0 && b.screens.length > 0, 'snapshots');
    expect(a.screens[0]).toContain('fake claude');
    expect(a.messages[0]?.t).toBe('attached');
    expect(a.messages.some((m) => m.t === 'size' && m.cols === 90 && m.rows === 25)).toBe(true);
    a.conn.input('typed by a\r');
    b.conn.input('typed by b\r');
    await until(() => a.text().includes('reply: typed by b'), 'replies');
    expect(a.text()).toContain('reply: typed by a');
    expect(b.text()).toContain('reply: typed by a');
    a.conn.close();
    b.conn.close();
  });

  test('/clear gives the session a new Claude session id', async () => {
    const session = await call('create', { cwd: folder('clear'), title: 'Clear' });
    const first = await reportedId(session);
    await call('prompt', { id: session.id, text: '/clear' });
    await until(() => claudeId(session.id) === `fake-clear-${session.pid}`, 'the new id');
    expect(claudeId(session.id)).not.toBe(first);
  });

  test('a prompt waits for a question to be answered unless forced, and the owner is notified', async () => {
    const session = await call('create', { cwd: folder('ask'), title: 'Asker' });
    await reportedId(session);
    await call('prompt', { id: session.id, text: 'ask' });
    await until(
      async () => (await call('get', { id: session.id })).status === 'waiting',
      'waiting on the owner',
    );
    const refused = call('prompt', { id: session.id, text: 'go on' });
    await expect(refused).rejects.toThrow(/waiting on a question/);
    await refused.catch((error: unknown) => {
      expect(error instanceof DaemonError && error.status).toBe(409);
    });
    await call('prompt', { id: session.id, text: 'forced', force: true });
    await until(
      async () => (await call('read', { id: session.id })).text.includes('reply: forced'),
      'forced',
    );
    const notes = await until(() => read(join(box.root, 'notify.log')), 'a notification');
    expect(notes).toContain('"title":"Asker needs you"');
    expect(notes).toContain('"body":"permission to run Bash"');
  });

  test('a turn longer than the threshold notifies when it ends', async () => {
    const session = await call('create', { cwd: folder('busy'), title: 'Worker' });
    await reportedId(session);
    await call('prompt', { id: session.id, text: 'busy 1.5' });
    const notes = await until(
      () => read(join(box.root, 'notify.log')).includes('Worker finished'),
      'the finished notification',
    );
    expect(notes).toBe(true);
  });

  test('waking is refused while the Claude session runs elsewhere', async () => {
    const live = 'still-in-herdr-0001';
    // A live session file whose process (this test) runs. It goes again at the end: this
    // process started the daemon, so while the file names it, every later session's claude has
    // another live session above it and its SessionStart hook keeps quiet as a nested one.
    const file = join(box.claudeDir, 'sessions', `${process.pid}.json`);
    writeFileSync(
      file,
      JSON.stringify({ pid: process.pid, sessionId: live, cwd: box.work, status: 'idle' }),
    );
    try {
      const create = call('create', { cwd: folder('dup'), resume: live });
      await expect(create).rejects.toThrow(/still running \(pid \d+/);
      expect(listHosted(db).some((r) => r.claudeSessionId === live)).toBe(false);
    } finally {
      rmSync(file, { force: true });
    }
  });

  test('a viewer that cannot keep up gets output dropped and a fresh snapshot, and the daemon stays small', async () => {
    const session = await call('create', { cwd: folder('flood'), title: 'Flood' });
    await reportedId(session);
    let screens = 0;
    let bytes = 0;
    const conn = await DaemonConnection.open({
      message: () => {},
      output: (chunk) => {
        bytes += chunk.byteLength;
        Bun.sleepSync(2); // a slow reader
      },
      screen: () => {
        screens++;
      },
      close: () => {},
    });
    conn.send({ t: 'attach', session: session.id });
    await until(() => screens === 1, 'the first snapshot');
    await call('prompt', { id: session.id, text: 'flood 60000000' });
    await until(
      async () => (await call('get', { id: session.id })).status === 'idle',
      'the flood to end',
      60_000,
    );
    await until(() => screens > 1, 'a resync snapshot', 20_000);
    expect(bytes).toBeLessThan(60_000_000);
    const rss = Number(
      Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(daemon.proc.pid)])
        .stdout.toString()
        .trim(),
    );
    expect(rss).toBeLessThan(400 * 1024);
    conn.close();
  }, 120_000);

  test('stopping the daemon leaves sessions sleeping; opening one resumes it by its id', async () => {
    const cwd = folder('restore');
    const session = await call('create', { cwd, title: 'Restore' });
    const sid = await reportedId(session);
    await call('prompt', { id: session.id, text: 'before the restart' });
    await until(
      async () => (await call('read', { id: session.id })).text.includes('reply: before'),
      'reply',
    );
    await daemon.stop();
    expect(getHosted(db, session.id)?.state).toBe('sleeping');
    expect(existsSync(screenPath(session.id))).toBe(true);
    daemon = await startDaemon(box, { VITRINE_NOTIFY_AFTER_MS: '800' });
    expect(getHosted(db, session.id)?.state).toBe('sleeping');
    const v = await watch(session.id, { wake: true });
    await until(() => v.screens.length > 0, 'the old screen');
    expect(v.screens[0]).toContain('reply: before the restart');
    await until(() => getHosted(db, session.id)?.state === 'running', 'the wake');
    await until(() => v.text().includes(`fake claude ${sid} ready`), 'the resumed claude');
    expect(read(join(cwd, 'claude.args')).trim().split('\n')).toEqual(['--resume', sid]);
    v.conn.close();
  }, 60_000);

  test('after a crash, sessions sleep; the most recently opened wakes by itself with eager resume', async () => {
    const opened = await call('create', { cwd: folder('eager'), title: 'Eager' });
    await reportedId(opened);
    const v = await watch(opened.id);
    await until(() => v.screens.length > 0, 'attached');
    v.conn.close();
    setSettings(db, { sessionEagerResume: 1 });
    daemon.proc.kill('SIGKILL');
    await daemon.proc.exited;
    expect(getHosted(db, opened.id)?.state).toBe('running');
    // The terminals hung up with it.
    await until(
      () => !listHosted(db).some((r) => r.pid && isAlive(r.pid)),
      'the old processes to end',
    );
    daemon = await startDaemon(box, { VITRINE_SESSIONS_STAGGER_MS: '200' });
    expect(daemon.log()).toMatch(/\d+ were running and now sleep/);
    await until(() => getHosted(db, opened.id)?.state === 'running', 'the eager wake', 15_000);
    const others = listHosted(db).filter((r) => r.id !== opened.id && r.state === 'running');
    expect(others).toEqual([]);
    setSettings(db, { sessionEagerResume: 0 });
  }, 60_000);

  test('remove ends a session, forgets it and tells its viewers', async () => {
    const session = await call('create', { cwd: folder('remove'), title: 'Gone' });
    await reportedId(session);
    const v = await watch(session.id);
    await until(() => v.screens.length > 0, 'attached');
    await call('remove', { id: session.id });
    expect(getHosted(db, session.id)).toBeNull();
    await until(() => v.messages.some((m) => m.t === 'removed') && v.closed(), 'the viewer told');
    expect(existsSync(screenPath(session.id))).toBe(false);
  });

  test('the socket is private', () => {
    const mode = Bun.spawnSync(['ls', '-l', socketPath()]).stdout.toString();
    expect(mode.startsWith('srw-------')).toBe(true);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
