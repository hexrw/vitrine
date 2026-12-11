// The session daemon as a process, through its socket: sessions with a fake claude, the
// hook-reported session id, attach, restore after a restart, the resume after a forced restart
// and none after a stop on purpose, the wake queue, the duplicate-session
// guard, notifications and a viewer that cannot keep up.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted, listHosted } from '../src/core/hosted.ts';
import { setSettings } from '../src/core/settings.ts';
import { call, DaemonConnection, DaemonError } from '../src/daemon/client.ts';
import { screenPath, socketPath } from '../src/daemon/paths.ts';
import { child } from './run-cli.ts';
import { type Daemon, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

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
      (await child(['ps', '-o', 'rss=', '-p', String(daemon.proc.pid)])).out.trim(),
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

  test('after a forced stop, at most the limit resume by themselves: live caches, soonest first', async () => {
    const sessions = [];
    for (const name of ['forced-a', 'forced-b', 'forced-c', 'forced-d']) {
      const s = await call('create', { cwd: folder(name), title: name });
      sessions.push({ id: s.id, sid: await reportedId(s) });
    }
    const [a, b, c, d] = sessions as [Session, Session, Session, Session];
    // b expires soonest, then a; c's cache has expired; d has none known.
    liveCache(a.sid, 40 * 60_000);
    liveCache(b.sid, 10 * 60_000);
    liveCache(c.sid, -60_000);
    setSettings(db, { sessionEagerResume: 1 });
    await killDaemon();
    daemon = await startDaemon(box);
    expect(daemon.log()).toContain('was cut off without stopping (forced); resuming 1');
    await until(() => getHosted(db, b.id)?.state === 'running', 'the resume of b', 15_000);
    await until(() => getHosted(db, b.id)?.restartResumedAt != null, 'b marked as resumed');
    expect((await call('get', { id: b.id })).restartResumedAt).toBe(getHosted(db, b.id)?.startedAt);
    await Bun.sleep(500);
    for (const other of [a, c, d]) expect(getHosted(db, other.id)?.state).toBe('sleeping');
    const log = daemon.log();
    expect(log).toContain(`${a.id.slice(0, 8)} limit`);
    expect(log).toContain(`${c.id.slice(0, 8)} expired`);
    expect(log).toContain(`${d.id.slice(0, 8)} no-cache`);

    // Three when the limit says three; still not the expired or unknown caches. Only what ran
    // when it was cut off counts, so all four run first.
    for (const s of [a, c, d]) await call('wake', { id: s.id });
    setSettings(db, { sessionEagerResume: 3 });
    await killDaemon();
    daemon = await startDaemon(box);
    await until(
      () => [a, b].every((s) => getHosted(db, s.id)?.state === 'running'),
      'a and b resumed',
      15_000,
    );
    await Bun.sleep(500);
    for (const other of [c, d]) expect(getHosted(db, other.id)?.state).toBe('sleeping');
    for (const s of sessions) await call('stop', { id: s.id });
    setSettings(db, { sessionEagerResume: 0 });
  }, 90_000);

  test('after a stop on purpose, nothing resumes by itself', async () => {
    const s = await call('create', { cwd: folder('on-purpose'), title: 'On purpose' });
    liveCache(await reportedId(s), 40 * 60_000);
    setSettings(db, { sessionEagerResume: 3 });
    const stopped = await vitrine(box, ['session', 'daemon', '--stop']);
    expect(stopped.out).toContain('stopped on purpose');
    await daemon.proc.exited;
    expect(getHosted(db, s.id)?.state).toBe('sleeping');
    daemon = await startDaemon(box);
    expect(daemon.log()).toContain('stopped on purpose (command); resuming 0');
    await Bun.sleep(800);
    expect(getHosted(db, s.id)?.state).toBe('sleeping');
    setSettings(db, { sessionEagerResume: 0 });
  }, 60_000);

  test('wakes are served one at a time; a queued one says how many go first', async () => {
    const ids: string[] = [];
    for (const name of ['queue-a', 'queue-b', 'queue-c']) {
      const s = await call('create', { cwd: folder(name), title: name });
      await reportedId(s);
      await call('stop', { id: s.id });
      ids.push(s.id);
    }
    await daemon.stop();
    daemon = await startDaemon(box, { VITRINE_SESSIONS_WAKE_GAP_MS: '700' });
    const v = await watch(ids[2] as string);
    await until(() => v.screens.length > 0, 'attached');
    const answers = [];
    for (const id of ids) answers.push(await call('queueWake', { id }));
    expect(answers[0]?.wakeAhead).toBe(0);
    expect(answers[2]?.wakeAhead).toBeGreaterThanOrEqual(1);
    // A second ask for one already waiting is not queued again.
    await call('queueWake', { id: ids[1] as string });
    await until(
      () => ids.every((id) => getHosted(db, id)?.state === 'running'),
      'all three',
      15_000,
    );
    const starts = daemon.log().split(`started ${ids[1]}`).length - 1;
    expect(starts).toBe(1);
    const [first = 0, second = 0, third = 0] = ids.map((id) => getHosted(db, id)?.startedAt ?? 0);
    expect(second - first).toBeGreaterThanOrEqual(600);
    expect(third - second).toBeGreaterThanOrEqual(600);
    // The third one's viewer heard its place move up before it started.
    const places = v.messages
      .filter((m) => m.t === 'state')
      .map((m) => (m.session as { wakeAhead?: number | null }).wakeAhead);
    expect(places).toContain(1);
    expect(places).toContain(0);
    v.conn.close();
    for (const id of ids) await call('stop', { id });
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

  test('the socket is private', async () => {
    const mode = (await child(['ls', '-l', socketPath()])).out;
    expect(mode.startsWith('srw-------')).toBe(true);
  });
});

interface Session {
  id: string;
  sid: string;
}

/** Marks a Claude session's prompt cache as the indexer would: expiring `inMs` from now. */
function liveCache(sid: string, inMs: number): void {
  const lifetime = 3_600_000;
  db.sqlite
    .query(
      `INSERT INTO activity (session_id, version, cache_at, cache_lifetime, cache_from, cache_tokens)
       VALUES (?, 1, ?, ?, 'default', 1000)
       ON CONFLICT(session_id) DO UPDATE SET cache_at = excluded.cache_at`,
    )
    .run(sid, Date.now() + inMs - lifetime, lifetime);
}

/** Kills the daemon as a power loss would, and waits until its terminals are gone. */
async function killDaemon(): Promise<void> {
  daemon.proc.kill('SIGKILL');
  await daemon.proc.exited;
  await until(
    () => !listHosted(db).some((r) => r.pid && isAlive(r.pid)),
    'the old processes to end',
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
