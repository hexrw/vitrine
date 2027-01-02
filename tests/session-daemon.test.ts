// The session daemon as a process, through its socket: sessions with a fake claude, the
// hook-reported session id, attach, restore after a restart, the resume after a forced restart
// and none after a stop on purpose, the wake queue, the duplicate-session
// guard, notifications and a viewer that cannot keep up; and sessions through the Agent SDK, on
// the fake SDK of tests/fake-sdk-module.ts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted, listHosted } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { setSettings } from '../src/core/settings.ts';
import { call, DaemonConnection, DaemonError } from '../src/daemon/client.ts';
import { screenPath, socketPath } from '../src/daemon/paths.ts';
import { type CreateParams, SDK_NO_TERMINAL, type ServerMessage } from '../src/daemon/protocol.ts';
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
  messages: ServerMessage[];
  closed: () => boolean;
}

async function watch(session: string, extra: Record<string, unknown> = {}): Promise<Watch> {
  const decoder = new TextDecoder();
  let text = '';
  let closed = false;
  const screens: string[] = [];
  const messages: ServerMessage[] = [];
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

  test('a prompt is not typed into an offer Claude Code shows while it is idle', async () => {
    const session = await call('create', { cwd: folder('offer'), title: 'Offered' });
    await reportedId(session);
    const { id } = session;
    const shows = (words: string) =>
      until(async () => (await call('read', { id })).text.includes(words), words);
    await call('prompt', { id, text: 'offer' });
    await shows('enter to confirm');
    expect((await call('get', { id })).status).toBe('idle');
    const refused = call('prompt', { id, text: 'go' });
    await expect(refused).rejects.toThrow('Claude Code shows a screen of its own in the terminal');
    await call('send', { id, data: 'n' });
    await shows('offer: no');
    await call('prompt', { id, text: 'go' });
    await shows('reply: go');
  });

  test('two prompts sent at once arrive one after the other, each whole', async () => {
    const session = await call('create', { cwd: folder('two-prompts'), title: 'Two' });
    await reportedId(session);
    const { id } = session;
    const shows = (...lines: string[]) =>
      until(async () => {
        const { text } = await call('read', { id, lines: 200 });
        return lines.every((line) => text.includes(line));
      }, lines.join(' and '));
    await Promise.all([
      call('prompt', { id, text: 'first words' }),
      call('prompt', { id, text: 'second words' }),
    ]);
    await shows('reply: first words', 'reply: second words');
    // One that is refused does not hold the next one up.
    await call('prompt', { id, text: 'ask' });
    await until(async () => (await call('get', { id })).status === 'waiting', 'the question');
    const refused = call('prompt', { id, text: 'refused' });
    const forced = call('prompt', { id, text: 'let through', force: true });
    await expect(refused).rejects.toThrow(/waiting on a question/);
    await forced;
    await shows('reply: let through');
  });

  test('a prompt is typed as one text, whoever asks the daemon for it', async () => {
    const session = await call('create', { cwd: folder('typed-text'), title: 'Typed' });
    await reportedId(session);
    const { id } = session;
    // Over a connection of its own: the command's side has cleaned the text already (client.ts).
    const conn = await DaemonConnection.open({
      message: () => {},
      output: () => {},
      screen: () => {},
      close: () => {},
    });
    conn.send({ t: 'call', id: 1, method: 'prompt', params: { id, text: 'one\rtwo\u0003 three' } });
    await until(
      async () => (await call('read', { id, lines: 200 })).text.includes('reply: one two three'),
      'the whole text in one reply',
    );
    conn.close();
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
    let flooding = true;
    const conn = await DaemonConnection.open({
      message: () => {},
      output: (chunk) => {
        bytes += chunk.byteLength;
        if (flooding) Bun.sleepSync(10); // some 100 kB a second
      },
      screen: () => {
        screens++;
      },
      close: () => {},
    });
    conn.send({ t: 'attach', session: session.id });
    await until(() => screens === 1, 'the first snapshot');
    // The terminal skips most of a flood itself and passes on about 2 MB, which is also what a
    // connection queues before it drops output: one flood may fit, three never do.
    for (let flood = 0; flood < 3; flood++) {
      await call('prompt', { id: session.id, text: 'flood 60000000' });
      await until(
        async () => (await call('get', { id: session.id })).status === 'idle',
        'the flood to end',
        60_000,
      );
    }
    flooding = false;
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
    // A session is refused, and everything goes on.
    const inside = { env: { CLAUDE_CODE_SESSION_ID: s.claudeSessionId ?? 'a-session' } };
    const refused = await vitrine(box, ['session', 'daemon', '--stop'], inside);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('vitrine daemon restart --when-idle');
    expect(getHosted(db, s.id)?.state).toBe('running');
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
    const places = v.messages.filter((m) => m.t === 'state').map((m) => m.session.wakeAhead);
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

describe('a session through the Agent SDK', () => {
  const start = (name: string, extra: Partial<CreateParams> = {}) =>
    call('create', { cwd: folder(name), title: name, backing: 'chat', ...extra });

  /** The SDK messages a viewer got, by type. */
  const relayed = (v: Watch): string[] =>
    v.messages
      .filter((m) => m.t === 'sdk')
      .map((m) => (m.message as { type: string; subtype?: string }).type);

  const turnEnds = (v: Watch, times = 1) =>
    until(() => relayed(v).filter((type) => type === 'result').length >= times, 'the result');

  test('runs without a terminal: made, watched, prompted, read and listed', async () => {
    expect((await call('hello', {})).features).toContain('sdk');
    const cwd = folder('sdk-new');
    const session = await start('sdk-new');
    expect(session).toMatchObject({ backing: 'chat', state: 'running', status: 'idle' });
    expect(session.pid !== null && isAlive(session.pid)).toBe(true);
    const opened = JSON.parse(read(join(cwd, 'sdk.options.json')));
    expect(opened).toMatchObject({
      resume: null,
      permissionMode: 'default',
      claude: box.fakeClaude,
    });
    expect(opened.env).toMatchObject({
      VITRINE_TERMINAL: session.id,
      FAKE_SHELL_VAR: 'set by the start-up files',
    });

    const v = await watch(session.id, { view: 'sdk', since: 0 });
    await until(() => v.messages.some((m) => m.t === 'sdk-state'), 'the state');
    expect(v.messages.map((m) => m.t)).toEqual(['attached', 'sdk-state']);
    await call('prompt', { id: session.id, text: 'hello' });
    await turnEnds(v);
    expect(relayed(v)).toEqual(['system', 'stream_event', 'stream_event', 'assistant', 'result']);
    expect(v.screens).toEqual([]);
    expect(await call('read', { id: session.id })).toMatchObject({
      text: 'reply: hello',
      draft: null,
    });
    const listed = (await call('list', {})).find((s) => s.id === session.id);
    expect(listed).toMatchObject({ status: 'idle', sdk: { turn: false, pending: 0 } });
    // The view is a server's own subscription: as a viewer it would keep the session from sleeping.
    expect(listed).toMatchObject({ viewers: 0, lastAttachedAt: null });
    expect(claudeId(session.id)).toStartWith('sdk-');
    v.conn.close();
  });

  test('holds a request until it is answered; a lone Esc interrupts', async () => {
    const session = await start('sdk-ask', { prompt: 'ask ls -l' });
    const { id } = session;
    const [request] = await until(async () => {
      const { requests } = await call('sdkPending', { id });
      return requests.length > 0 ? requests : null;
    }, 'the request');
    expect(request).toMatchObject({ kind: 'tool', tool: 'Bash', input: { command: 'ls -l' } });
    expect(await call('get', { id })).toMatchObject({ status: 'waiting', sdk: { pending: 1 } });
    const v = await watch(id, { view: 'sdk' });
    await until(() => v.messages.some((m) => m.t === 'sdk-request'), 'the request, attached');
    const requestId = request?.requestId ?? '';
    const answer = { id, requestId, result: { behavior: 'allow' as const } };
    expect(await call('sdkAnswer', answer)).toEqual({ ok: true });
    expect(await call('sdkAnswer', answer)).toMatchObject({ ok: false });
    await turnEnds(v);
    expect((await call('read', { id })).text).toBe('answer: allow');
    expect(v.messages.find((m) => m.t === 'sdk-settled')).toMatchObject({ how: 'answered' });

    await call('prompt', { id, text: 'work' });
    await until(async () => (await call('get', { id })).status === 'busy', 'the work');
    await call('send', { id, data: '\x1b' });
    await turnEnds(v, 2);
    expect(await call('get', { id })).toMatchObject({ status: 'idle' });
    v.conn.close();
  });

  test('an attached server holds an MCP server’s question, on its own connection', async () => {
    expect((await call('hello', {})).features).toContain('sdk-hold');
    const { id } = await start('sdk-hold', { prompt: 'elicit' });
    const v = await watch(id, { view: 'sdk' });
    const requestId = await until(
      () => v.messages.flatMap((m) => (m.t === 'sdk-request' ? [m.request.requestId] : []))[0],
      'the question',
    );
    v.conn.send({ t: 'call', id: 7, method: 'sdkHold', params: { id, requestId } });
    const said = await until(() => v.messages.find((m) => m.t === 'result'), 'the hold');
    expect(said).toEqual({ t: 'result', id: 7, ok: true, value: { ok: true } });
    const result = { action: 'decline' as const };
    expect(await call('sdkAnswer', { id, requestId, result })).toEqual({ ok: true });
    expect(await call('sdkHold', { id, requestId })).toMatchObject({ ok: false });
    await turnEnds(v);
    v.conn.close();
  });

  test('refuses what needs a terminal, and permissions bypassed', async () => {
    const session = await start('sdk-refuses');
    const said = (v: Watch) => v.messages.filter((m) => m.t === 'error').map((m) => m.message);
    const terminal = await watch(session.id, { cols: 80, rows: 24 });
    await until(() => terminal.closed(), 'the refused attach');
    expect(said(terminal)).toEqual([SDK_NO_TERMINAL]);
    const sized = await watch(session.id, { view: 'sdk' });
    await until(() => sized.messages.some((m) => m.t === 'sdk-state'), 'attached');
    sized.conn.send({ t: 'resize', cols: 80, rows: 24 });
    await until(() => sized.closed(), 'the refused resize');
    expect(said(sized)).toEqual([SDK_NO_TERMINAL]);
    await expect(call('send', { id: session.id, data: 'x' })).rejects.toThrow(SDK_NO_TERMINAL);

    const before = listHosted(db).length;
    const bypass = start('sdk-bypass', { startOptions: { permissionMode: 'bypassPermissions' } });
    await expect(bypass).rejects.toThrow('Bypass permissions is not available');
    expect(listHosted(db)).toHaveLength(before);
  });

  test('stopped and woken, it goes on with its Claude session', async () => {
    const cwd = folder('sdk-wake');
    const session = await start('sdk-wake', { prompt: 'one' });
    const sid = await reportedId(session);
    const v = await watch(session.id, { view: 'sdk', since: 0 });
    await turnEnds(v);
    const { pid } = session;
    expect(await call('stop', { id: session.id })).toMatchObject({
      state: 'exited',
      exitReason: 'stopped',
      sdk: null,
    });
    await until(() => pid !== null && !isAlive(pid), 'its process to end');
    // A prompt wakes it; the viewer attached all along hears both runs, numbered on.
    await call('prompt', { id: session.id, text: 'two' });
    await turnEnds(v, 2);
    expect(JSON.parse(read(join(cwd, 'sdk.options.json'))).resume).toBe(sid);
    const numbers = v.messages.filter((m) => m.t === 'sdk').map((m) => m.seq);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    expect(claudeId(session.id)).toBe(sid);
    v.conn.close();
  });

  test('after a forced stop it resumes by itself, as one in a terminal does', async () => {
    const cwd = folder('sdk-forced');
    const session = await start('sdk-forced', { prompt: 'one' });
    const sid = await reportedId(session);
    liveCache(sid, 40 * 60_000);
    setSettings(db, { sessionEagerResume: 1 });
    await killDaemon();
    daemon = await startDaemon(box);
    await until(() => getHosted(db, session.id)?.state === 'running', 'the resume', 15_000);
    await until(() => getHosted(db, session.id)?.restartResumedAt != null, 'marked as resumed');
    expect(await call('get', { id: session.id })).toMatchObject({
      backing: 'chat',
      status: 'idle',
    });
    expect(JSON.parse(read(join(cwd, 'sdk.options.json'))).resume).toBe(sid);
    await call('stop', { id: session.id });
    setSettings(db, { sessionEagerResume: 0 });
  }, 60_000);

  test('a turn that came to its end before the next daemon is not one that was cut off', async () => {
    const sessions: string[] = [];
    // What Claude wrote last: its reply, or a call whose answer never came.
    for (const [name, last] of [
      ['sdk-ended', { type: 'text', text: 'done' }],
      ['sdk-cut', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'make' } }],
    ] as const) {
      const session = await start(name, { prompt: 'work' });
      const sid = await reportedId(session);
      await until(
        async () => (await call('get', { id: session.id })).status === 'busy',
        'its turn',
      );
      const dir = join(box.claudeDir, 'projects', encodeCwd(join(box.work, name)));
      mkdirSync(dir, { recursive: true });
      const message = { id: 'm1', role: 'assistant', model: 'claude-test', content: [last] };
      const timestamp = new Date().toISOString();
      writeFileSync(
        join(dir, `${sid}.jsonl`),
        `${JSON.stringify({ type: 'assistant', sessionId: sid, timestamp, message })}\n`,
      );
      liveCache(sid, 40 * 60_000);
      sessions.push(session.id);
    }
    setSettings(db, { sessionEagerResume: 2 });
    await killDaemon();
    daemon = await startDaemon(box);
    const cut = (id: string) =>
      until(async () => {
        const now = await call('get', { id });
        return now.restartResumedAt === null ? null : { cutBusy: now.cutBusy };
      }, 'the resume');
    expect(await cut(sessions[0] ?? '')).toEqual({ cutBusy: false });
    expect(await cut(sessions[1] ?? '')).toEqual({ cutBusy: true });
    for (const id of sessions) await call('stop', { id });
    setSettings(db, { sessionEagerResume: 0 });
  }, 60_000);

  test('its last process still ending after a forced stop, it resumes once that has ended', async () => {
    const cwd = folder('sdk-lingers');
    writeFileSync(join(cwd, '.sdk-stubborn'), '');
    const session = await start('sdk-lingers', { prompt: 'one' });
    const sid = await reportedId(session);
    const old = getHosted(db, session.id)?.pid ?? 0;
    expect(old > 0 && isAlive(old)).toBe(true);
    liveCache(sid, 40 * 60_000);
    setSettings(db, { sessionEagerResume: 1 });
    // Claude Code's own file of that process, which is there until it ends.
    const file = join(box.claudeDir, 'sessions', `${old}.json`);
    const now = Date.now();
    writeFileSync(
      file,
      JSON.stringify({
        pid: old,
        sessionId: sid,
        cwd,
        status: 'idle',
        startedAt: now,
        updatedAt: now,
      }),
    );
    try {
      daemon.proc.kill('SIGKILL');
      await daemon.proc.exited;
      expect(isAlive(old)).toBe(true);
      // The next one ends as it is told to.
      rmSync(join(cwd, '.sdk-stubborn'));
      daemon = await startDaemon(box);
      expect(daemon.log()).toContain('(forced); resuming 1');
      await Bun.sleep(1000);
      expect(getHosted(db, session.id)?.state).toBe('sleeping');
      expect(daemon.log()).not.toContain('after the restart refused');
      // A message sent meanwhile is refused with what happens, not with "close it where it runs".
      await expect(call('prompt', { id: session.id, text: 'two' })).rejects.toThrow(
        'Claude still finishes the turn it was in',
      );
      process.kill(old, 'SIGKILL');
      await until(() => getHosted(db, session.id)?.state === 'running', 'the resume', 15_000);
      expect(getHosted(db, session.id)?.pid).not.toBe(old);
      expect(JSON.parse(read(join(cwd, 'sdk.options.json'))).resume).toBe(sid);
    } finally {
      if (isAlive(old)) process.kill(old, 'SIGKILL');
      rmSync(file, { force: true });
      await call('stop', { id: session.id });
      setSettings(db, { sessionEagerResume: 0 });
    }
  }, 60_000);

  test('the model’s refusal is held as Claude Code’s own dialog, and answered with a choice', async () => {
    const { id } = await start('sdk-refusal', { prompt: 'refuse' });
    const v = await watch(id, { view: 'sdk', since: 0 });
    const asked = await until(
      () => v.messages.flatMap((m) => (m.t === 'sdk-request' ? [m.request] : []))[0],
      'the dialog',
    );
    expect(asked).toMatchObject({ kind: 'dialog', tool: 'refusal_fallback_prompt' });
    const result = { behavior: 'completed' as const, result: 'retry_fallback' as const };
    const { requestId } = asked;
    expect(await call('sdkAnswer', { id, requestId, result })).toEqual({ ok: true });
    await turnEnds(v);
    expect((await call('read', { id })).text).toBe('reply: from another model');
    v.conn.close();
  });

  test('files go back to how they were at a prompt, after a dry run', async () => {
    expect((await call('hello', {})).features).toContain('sdk-files');
    const cwd = folder('sdk-files');
    writeFileSync(join(cwd, 'cart.txt'), 'two plums\n');
    const { id } = await start('sdk-files');
    const v = await watch(id, { view: 'sdk', since: 0 });
    const content = [{ type: 'text' as const, text: 'write cart.txt' }];
    const sent = await call('sdkSend', { id, content });
    await turnEnds(v);
    const cart = () => read(join(cwd, 'cart.txt'));
    expect(cart()).toBe('write cart.txt\n');
    const back = (dryRun: boolean) =>
      call('sdkControl', {
        id,
        method: 'rewindFiles',
        args: [sent.ok ? sent.uuid : '', { dryRun }],
      });
    expect(await back(true)).toMatchObject({
      ok: true,
      value: { canRewind: true, filesChanged: [join(cwd, 'cart.txt')] },
    });
    expect(cart()).toBe('write cart.txt\n');
    expect(await back(false)).toMatchObject({ ok: true, value: { canRewind: true } });
    expect(cart()).toBe('two plums\n');
    v.conn.close();
  });

  test('one that fails takes neither the daemon nor a terminal with it', async () => {
    const steady = await call('create', { cwd: folder('sdk-steady'), title: 'Steady' });
    await reportedId(steady);
    const ends = async (name: string, prompt: string, words: string) => {
      const { id } = await start(name, { prompt });
      await until(() => getHosted(db, id)?.state === 'exited', `${name} to end`, 20_000);
      expect(getHosted(db, id)?.exitReason).toBe('crashed');
      expect((await call('sdkPending', { id })).state.error).toContain(words);
    };
    await ends('sdk-throw', 'throw', 'the fake SDK threw');
    await ends('sdk-die', 'die', 'exit code 3');

    writeFileSync(join(folder('sdk-closed'), '.sdk-throws'), '');
    await expect(start('sdk-closed')).rejects.toThrow('does not open here');
    expect(listHosted(db).some((r) => r.title === 'sdk-closed')).toBe(false);

    // A rejection inside the SDK that nobody handles.
    const careless = await start('sdk-reject', { prompt: 'reject' });
    const line = 'the daemon goes on: left behind by the fake SDK';
    await until(() => daemon.log().includes(line), 'the log line');
    await until(
      async () => (await call('read', { id: careless.id })).text === 'reply: reject',
      'its reply',
    );

    expect(daemon.proc.exitCode).toBeNull();
    await call('prompt', { id: steady.id, text: 'still there' });
    await until(
      async () => (await call('read', { id: steady.id })).text.includes('reply: still there'),
      'the terminal’s reply',
    );
    expect(getHosted(db, steady.id)?.pid).toBe(steady.pid);
  }, 60_000);

  test('moves to the Agent SDK and back to a terminal, the same Claude session going on', async () => {
    expect((await call('hello', {})).features).toContain('sdk-switch');
    const cwd = folder('sdk-switch');
    writeFileSync(join(cwd, '.box'), '');
    const session = await call('create', { cwd, title: 'Switch', model: 'sonnet' });
    const { id } = session;
    const sid = await reportedId(session);
    const idle = () =>
      until(async () => {
        const [{ status }, { draft }] = [await call('get', { id }), await call('read', { id })];
        return status === 'idle' && draft === '';
      }, 'an empty input box');
    await idle();
    const screen = await watch(id, { cols: 100, rows: 30 });
    await until(() => screen.screens.length > 0, 'the screen');

    expect(await call('switchBacking', { id, to: 'chat' })).toEqual({ ok: true });
    // The terminal's viewers hear its end, then the kind it goes on as.
    await until(() => {
      const last = screen.messages.findLast((m) => m.t === 'state')?.session;
      return last?.backing === 'chat' && last.state === 'running';
    }, 'the new kind');
    expect(screen.messages.find((m) => m.t === 'exit')).toMatchObject({ stopped: true });
    screen.conn.close();
    const there = await call('get', { id });
    expect(there).toMatchObject({ backing: 'chat', state: 'running', claudeSessionId: sid });
    expect(there.pid !== session.pid && there.pid !== null && isAlive(there.pid)).toBe(true);
    expect(session.pid !== null && isAlive(session.pid)).toBe(false);
    expect(JSON.parse(read(join(cwd, 'sdk.options.json')))).toMatchObject({
      resume: sid,
      model: 'sonnet',
    });

    const v = await watch(id, { view: 'sdk', since: 0 });
    await until(() => v.messages.some((m) => m.t === 'sdk-state'), 'the state');
    await call('prompt', { id, text: 'hello' });
    await turnEnds(v);
    expect((await call('read', { id })).text).toBe('reply: hello');

    expect(await call('switchBacking', { id, to: 'terminal' })).toEqual({ ok: true });
    await until(() => v.messages.some((m) => m.t === 'exit'), 'its end');
    v.conn.close();
    const back = await call('get', { id });
    expect(back).toMatchObject({ backing: 'terminal', state: 'running', claudeSessionId: sid });
    await until(
      () => read(join(cwd, 'claude.args')).trim() === `--resume\n${sid}\n--model\nsonnet`,
      'claude to resume it',
    );
    await idle();
    expect(there.pid !== null && isAlive(there.pid)).toBe(false);

    // One that has ended is woken first.
    await call('stop', { id });
    expect(await call('switchBacking', { id, to: 'chat' })).toMatchObject({ ok: false });
    await call('remove', { id });
  }, 60_000);

  test('no process of one outlives the daemon', async () => {
    writeFileSync(join(folder('sdk-stubborn'), '.sdk-stubborn'), '');
    const sessions = [
      await start('sdk-idle'),
      await start('sdk-works', { prompt: 'work' }),
      await start('sdk-asks', { prompt: 'ask rm' }),
      await start('sdk-stubborn'),
    ];
    const pids = sessions.map((s) => s.pid ?? 0);
    expect(pids.every((pid) => pid > 0 && isAlive(pid))).toBe(true);
    await daemon.stop();
    expect(pids.filter(isAlive)).toEqual([]);
    for (const { id } of sessions) {
      expect(getHosted(db, id)).toMatchObject({ state: 'sleeping', pid: null });
    }
    daemon = await startDaemon(box);
  }, 60_000);

  test('a question’s time runs again once the connection that held it closes', async () => {
    await daemon.stop();
    daemon = await startDaemon(box, { FAKE_SDK_DECLINE_MS: '1000' });
    const { id } = await start('sdk-let-go', { prompt: 'elicit' });
    const v = await watch(id, { view: 'sdk', since: 0 });
    const requestId = await until(
      () => v.messages.flatMap((m) => (m.t === 'sdk-request' ? [m.request.requestId] : []))[0],
      'the question',
    );
    v.conn.send({ t: 'call', id: 1, method: 'sdkHold', params: { id, requestId } });
    const said = await until(() => v.messages.find((m) => m.t === 'result'), 'the hold');
    expect(said).toMatchObject({ ok: true, value: { ok: true } });
    const pending = async () => (await call('sdkPending', { id })).requests.length;
    // Past its time, the connection open: still held.
    await Bun.sleep(1500);
    expect(await pending()).toBe(1);
    v.conn.close();
    await Bun.sleep(300);
    expect(await pending()).toBe(1);
    await until(async () => (await pending()) === 0, 'the question to be declined');
    await until(
      async () => (await call('read', { id })).text.includes('elicited:'),
      'the turn to go on',
    );
    expect((await call('read', { id })).text).toContain('decline');
    expect(daemon.log()).toContain('nobody answered it');
    await daemon.stop();
    daemon = await startDaemon(box);
  }, 60_000);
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
