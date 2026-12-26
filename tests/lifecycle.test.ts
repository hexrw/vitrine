// The sessions' life cycle (src/core/lifecycle.ts, src/server/lifecycle.ts): the idle rule and
// each of its exceptions on a controlled clock, what Claude Code's input box holds, background
// commands, archiving and bringing back (hosted and board sessions), the automatic archive rules,
// what archiving leaves open, and the server's sweep and endpoints against a daemon running the
// fake claude.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { deleteHosted, getHosted, promptDraft, updateHosted } from '../src/core/hosted.ts';
import { locateTranscript } from '../src/core/indexer.ts';
import {
  type ArchiveFacts,
  archive,
  autoArchive,
  backgroundCommand,
  DAY_MS,
  dropForRemoved,
  HOUR_MS,
  type IdleFacts,
  idleRule,
  leftovers,
  parseProcesses,
  unarchive,
} from '../src/core/lifecycle.ts';
import { getRecord, SESSION_ARCHIVED, SESSION_REMOVED } from '../src/core/records.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import { listTodo } from '../src/core/todo.ts';
import { withLifecycle } from '../src/daemon/archive.ts';
import { call, DaemonConnection } from '../src/daemon/client.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import { CONTINUE_PROMPT } from '../src/daemon/restart.ts';
import { DEVICE_COOKIE, gate, RemoteSwitch } from '../src/server/gate.ts';
import {
  archiveUntouched,
  lifecycleRoutes,
  openSession,
  sleepIdle,
} from '../src/server/lifecycle.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { compactBlock, compactCommand, compactFocus } from '../src/shared/compact-now.ts';
import type {
  HostedArchiveResponse,
  HostedSession,
  HostedSessionResponse,
  SessionLeftoversResponse,
} from '../src/shared/types.ts';
import { child } from './run-cli.ts';
import { type Daemon, sandbox, startDaemon, until } from './sessions-env.ts';

setDefaultTimeout(30_000);

const box = sandbox('vitrine-lifecycle-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
const NOW = Date.UTC(2026, 0, 15, 12);

afterAll(() => {
  db.sqlite.close();
  box.cleanup();
});

// ------------------------------------------------------------------ B: the rule

describe('the idle rule', () => {
  const LIMIT = 6 * HOUR_MS;
  const idle: IdleFacts = {
    state: 'running',
    status: 'idle',
    keepAwake: false,
    archived: false,
    touchedAt: NOW - 7 * HOUR_MS,
    outputAt: NOW - 7 * HOUR_MS,
    draft: '',
    background: null,
  };
  const why = (f: Partial<IdleFacts>, limit = LIMIT) => {
    const v = idleRule({ ...idle, ...f }, NOW, limit);
    return v.sleep ? 'sleep' : v.why;
  };

  test('a session left alone by both the owner and Claude for the limit sleeps', () => {
    expect(why({})).toBe('sleep');
    expect(why({ outputAt: null })).toBe('sleep');
  });

  test('each exception keeps it awake', () => {
    expect(why({}, 0)).toBe('off');
    expect(why({ state: 'sleeping' })).toBe('not-running');
    expect(why({ archived: true })).toBe('archived');
    expect(why({ keepAwake: true })).toBe('keep-awake');
    expect(why({ status: 'busy' })).toBe('working');
    expect(why({ status: 'waiting' })).toBe('waits');
    expect(why({ status: null })).toBe('waits');
    expect(why({ touchedAt: NOW - 5 * HOUR_MS })).toBe('touched');
    expect(why({ outputAt: NOW - HOUR_MS })).toBe('output');
    expect(why({ draft: 'half a thought' })).toBe('draft');
    expect(why({ draft: null })).toBe('draft');
    expect(why({ background: 'sleep 600' })).toBe('background');
    // The costly facts are asked for last: not looked at yet, it stays awake.
    expect(why({ draft: undefined })).toBe('unknown');
    expect(why({ background: undefined })).toBe('unknown');
  });
});

describe("Claude Code's input box", () => {
  const rule = '─'.repeat(60);
  const row = (plain: string, bright = plain) => ({ plain, bright });

  test('what is typed and not sent; the dim placeholder is not', () => {
    const typed = [
      row('⏺ Done.'),
      row(''),
      row(rule),
      row('❯ half a thought'),
      row(rule),
      row('  ⏵⏵ accept edits on (shift+tab to cycle)'),
    ];
    expect(promptDraft(typed)).toBe('half a thought');
    const empty = [
      row(rule),
      row('❯ Try "fix lint errors"', '❯'),
      row(rule),
      row('  ? for shortcuts'),
    ];
    expect(promptDraft(empty)).toBe('');
    const lines = [row(rule), row('❯ first line'), row('  second line'), row(rule)];
    expect(promptDraft(lines)).toBe('first line\nsecond line');
  });

  test('no input box on the screen: unknown', () => {
    expect(promptDraft([row(' Do you trust the files in this folder?'), row(' ❯ 1. Yes')])).toBe(
      null,
    );
    expect(promptDraft([])).toBeNull();
  });
});

describe('background commands', () => {
  const ps = parseProcesses(
    [
      '  100     1 claude',
      '  101   100 node /opt/tools/github-mcp-server/index.js',
      '  102   100 caffeinate -i -t 300',
      "  103   100 /bin/zsh -c -l source /Users/me/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'bun run dev' < /dev/null",
      '  104   103 bun run dev',
      '  200     1 claude',
      '  201   200 uvx some-mcp-server',
    ].join('\n'),
  );

  test('a shell command Claude Code runs is background work; tool servers are not', () => {
    expect(backgroundCommand(ps, 100)).toBe('bun run dev');
    expect(backgroundCommand(ps, 200)).toBeNull();
  });
});

// ------------------------------------------------------------------ D: archive

function hosted(
  id: string,
  cwd: string,
  claude: string | null,
  over: Parameters<typeof updateHosted>[2] = {},
) {
  db.sqlite
    .query(
      `INSERT INTO hosted_sessions (id, cwd, title, claude_session_id, state, origin, position,
         created_at, updated_at, started_at, last_attached_at)
       VALUES (?, ?, ?, ?, 'sleeping', 'new', 0, ?, ?, ?, ?)`,
    )
    .run(id, cwd, id, claude, NOW - 40 * DAY_MS, NOW - 40 * DAY_MS, NOW - 40 * DAY_MS, null);
  if (Object.keys(over).length > 0) updateHosted(db, id, over);
}

function boardSession(id: string, at: number, extra: { cwd?: string; pinned?: boolean } = {}) {
  db.sqlite
    .query(
      `INSERT OR IGNORE INTO sessions (id, status, archived, cwd, started_at, updated_at, ended_at, pinned_at)
       VALUES (?, 'ended', 0, ?, ?, ?, ?, ?)`,
    )
    .run(id, extra.cwd ?? null, at, at, at, extra.pinned ? at : null);
}

function openItem(sessionId: string, kind: 'question' | 'action', text: string) {
  db.sqlite
    .query(
      `INSERT INTO work_records (id, session_id, kind, state, text, position, created_by,
         updated_by, created_at, updated_at)
       VALUES (?, ?, ?, 'open', ?, 0, 'agent', 'agent', ?, ?)`,
    )
    .run(`${sessionId}-${kind}`, sessionId, kind, text, NOW, NOW);
}

const archivedAt = (id: string) =>
  (db.sqlite
    .query('SELECT archived, archived_at, archived_why FROM sessions WHERE id = ?')
    .get(id) ?? null) as {
    archived: number;
    archived_at: number | null;
    archived_why: string | null;
  } | null;

describe('archive', () => {
  test('a hosted session and its board session go together, and come back together', () => {
    boardSession('claude-a', NOW - DAY_MS);
    hosted('host-a', join(box.work, 'a'), 'claude-a', { state: 'running' });
    const done = archive(db, ['host-a'], 'owner', NOW);
    expect(done).toEqual({ hosted: ['host-a'], claude: ['claude-a'], running: ['host-a'] });
    expect(getHosted(db, 'host-a')).toMatchObject({ archivedAt: NOW, archivedWhy: 'owner' });
    expect(archivedAt('claude-a')).toEqual({
      archived: 1,
      archived_at: NOW,
      archived_why: 'owner',
    });
    // By the board's id, from the other side.
    expect(unarchive(db, ['claude-a'])).toMatchObject({ hosted: ['host-a'], claude: ['claude-a'] });
    expect(getHosted(db, 'host-a')).toMatchObject({ archivedAt: null, archivedWhy: null });
    expect(archivedAt('claude-a')).toEqual({ archived: 0, archived_at: null, archived_why: null });
  });

  test('a session only on the board archives alone; nothing is deleted', () => {
    boardSession('claude-b', NOW - DAY_MS);
    expect(archive(db, ['claude-b'], 'owner', NOW)).toEqual({
      hosted: [],
      claude: ['claude-b'],
      running: [],
    });
    expect(archivedAt('claude-b')?.archived).toBe(1);
    expect(store.getSession(db, 'claude-b')).not.toBeNull();
  });

  test('archiving drops the open questions and action items with why; To do no longer lists them; unarchiving leaves them closed', () => {
    boardSession('claude-todo', NOW - DAY_MS);
    hosted('host-todo', join(box.work, 'todo'), 'claude-todo');
    openItem('claude-todo', 'question', 'Keep the old checkout?');
    openItem('claude-todo', 'action', 'Post the release note');
    const open = () =>
      listTodo(db, 'open', NOW).items.filter((i) => i.session.id === 'claude-todo');
    expect(open()).toHaveLength(2);
    archive(db, ['host-todo'], 'owner', NOW);
    for (const id of ['claude-todo-question', 'claude-todo-action']) {
      expect(getRecord(db, id)).toMatchObject({
        state: 'dropped',
        closedAt: NOW,
        closedBy: 'system',
        settledBy: 'archived',
        closedWhy: SESSION_ARCHIVED,
      });
    }
    expect(open()).toHaveLength(0);
    expect(
      listTodo(db, 'closed', NOW).items.filter((i) => i.session.id === 'claude-todo'),
    ).toHaveLength(2);
    unarchive(db, ['host-todo']);
    expect(getRecord(db, 'claude-todo-question')?.state).toBe('dropped');
  });

  test('removing a hosted session for good drops its open items, unless another record hosts it', () => {
    boardSession('claude-gone', NOW - DAY_MS);
    hosted('host-gone', join(box.work, 'gone'), 'claude-gone');
    hosted('host-gone-2', join(box.work, 'gone'), 'claude-gone');
    openItem('claude-gone', 'action', 'Rotate the staging key');
    deleteHosted(db, 'host-gone');
    expect(dropForRemoved(db, 'claude-gone', NOW)).toEqual([]);
    expect(getRecord(db, 'claude-gone-action')?.state).toBe('open');
    deleteHosted(db, 'host-gone-2');
    expect(dropForRemoved(db, 'claude-gone', NOW)).toEqual(['claude-gone']);
    expect(getRecord(db, 'claude-gone-action')).toMatchObject({
      state: 'dropped',
      settledBy: 'archived',
      closedWhy: SESSION_REMOVED,
    });
    expect(dropForRemoved(db, null, NOW)).toEqual([]);
  });

  test('by itself: untouched for the limit, unless pinned, running or waiting on the owner; a gone temporary folder at once', () => {
    const fact = (id: string, over: Partial<ArchiveFacts> = {}): ArchiveFacts => ({
      id,
      hosted: false,
      running: false,
      archived: false,
      pinned: false,
      cwd: null,
      touchedAt: NOW - 31 * DAY_MS,
      openItems: false,
      ...over,
    });
    const gone = '/tmp/vitrine-test-gone-folder';
    const chosen = autoArchive(
      [
        fact('old'),
        fact('recent', { touchedAt: NOW - 29 * DAY_MS }),
        fact('pinned', { pinned: true }),
        fact('asks', { openItems: true }),
        fact('runs', { hosted: true, running: true }),
        fact('done', { archived: true }),
        fact('tmp', { hosted: true, cwd: gone, touchedAt: NOW }),
        fact('kept-folder', { hosted: true, cwd: '/Users/me/work', touchedAt: NOW }),
      ],
      NOW,
      30,
      (cwd) => cwd === gone,
    );
    expect(chosen).toEqual([
      { id: 'old', why: 'untouched' },
      { id: 'tmp', why: 'gone' },
    ]);
    // 0: never by age; the gone folder still goes.
    expect(
      autoArchive([fact('old'), fact('tmp', { hosted: true, cwd: gone })], NOW, 0, () => true),
    ).toEqual([{ id: 'tmp', why: 'gone' }]);
  });

  test('the sweep archives from the store: old board sessions, gone temporary folders; not one with an open question', () => {
    setSettings(db, { sessionArchiveAfterDays: 30 });
    boardSession('claude-old', NOW - 40 * DAY_MS);
    boardSession('claude-asks', NOW - 40 * DAY_MS);
    openItem('claude-asks', 'question', 'Keep the old endpoint?');
    boardSession('claude-pinned', NOW - 40 * DAY_MS, { pinned: true });
    const temp = mkdtempSync(join(tmpdir(), 'vitrine-gone-'));
    hosted('host-tmp', temp, null, { startedAt: NOW });
    db.sqlite.query('UPDATE hosted_sessions SET created_at = ? WHERE id = ?').run(NOW, 'host-tmp');
    rmSync(temp, { recursive: true, force: true });
    const chosen = archiveUntouched(db, NOW);
    expect(chosen).toContainEqual({ id: 'claude-old', why: 'untouched' });
    expect(chosen).toContainEqual({ id: 'host-tmp', why: 'gone' });
    expect(chosen.map((c) => c.id)).not.toContain('claude-asks');
    expect(chosen.map((c) => c.id)).not.toContain('claude-pinned');
    expect(archivedAt('claude-old')).toMatchObject({ archived: 1, archived_why: 'untouched' });
    expect(getHosted(db, 'host-tmp')).toMatchObject({ archivedWhy: 'gone' });
  });

  test('a gone temporary folder archives a board-only session too, unless it waits on the owner; in batches', () => {
    const fact = (id: string, over: Partial<ArchiveFacts> = {}): ArchiveFacts => ({
      id,
      hosted: false,
      running: false,
      archived: false,
      pinned: false,
      cwd: '/tmp/vitrine-test-gone-board',
      touchedAt: NOW,
      openItems: false,
      ...over,
    });
    const gone = () => true;
    expect(
      autoArchive(
        [
          fact('board-tmp'),
          fact('board-asks', { openItems: true }),
          fact('board-live', { running: true }),
          fact('board-kept', { cwd: '/Users/me/work' }),
          fact('host-asks', { hosted: true, openItems: true }),
        ],
        NOW,
        30,
        gone,
      ),
    ).toEqual([{ id: 'board-tmp', why: 'gone' }]);
    // At most `perSweep` by this rule in one sweep; the next sweep takes the rest.
    const many = Array.from({ length: 5 }, (_, i) => fact(`board-${i}`));
    expect(autoArchive(many, NOW, 30, gone, 2).map((c) => c.id)).toEqual(['board-0', 'board-1']);

    // From the store: an ended board session in a gone temporary folder; not a live one.
    const folder = '/tmp/vitrine-test-gone-board';
    boardSession('claude-board-tmp', NOW, { cwd: folder });
    boardSession('claude-board-live', NOW, { cwd: folder });
    db.sqlite.query(`UPDATE sessions SET status = 'idle' WHERE id = 'claude-board-live'`).run();
    const chosen = archiveUntouched(db, NOW, undefined, { gone: (cwd) => cwd === folder });
    expect(chosen).toContainEqual({ id: 'claude-board-tmp', why: 'gone' });
    expect(chosen.map((c) => c.id)).not.toContain('claude-board-live');
    expect(archivedAt('claude-board-tmp')).toMatchObject({ archived: 1, archived_why: 'gone' });
    expect(archivedAt('claude-board-live')?.archived).toBe(0);
  });

  test('what archiving leaves open: pull request, uncommitted changes, open records, a live cache', async () => {
    const repo = join(box.work, 'leftover-repo');
    mkdirSync(repo, { recursive: true });
    expect((await child(['git', '-C', repo, 'init', '-q'])).code).toBe(0);
    writeFileSync(join(repo, 'notes.txt'), 'draft\n');
    boardSession('claude-left', NOW, { cwd: repo });
    store.setSession(db, 'claude-left', { prUrl: 'https://github.com/acme/shop/pull/7' });
    openItem('claude-left', 'action', 'Rotate the staging key');
    db.sqlite
      .query(
        `INSERT INTO activity (session_id, version, cache_at, cache_lifetime, cache_from, cache_tokens)
         VALUES ('claude-left', 1, ?, 3600000, 'default', 5000)`,
      )
      .run(NOW - 10 * 60_000);
    const [left] = await leftovers(
      db,
      [
        {
          id: 'claude-left',
          title: 'Left',
          cwd: repo,
          claudeSessionId: 'claude-left',
          working: true,
        },
      ],
      NOW,
    );
    expect(left).toMatchObject({
      id: 'claude-left',
      working: true,
      uncommitted: ['?? notes.txt'],
      uncommittedCount: 1,
      openRecords: [{ kind: 'action', text: 'Rotate the staging key' }],
    });
    expect(left?.pullRequest?.url).toBe('https://github.com/acme/shop/pull/7');
    expect(left?.cache?.expiresAt).toBe(NOW + 50 * 60_000);
    // A folder that is not a repository, and nothing else open: nothing to warn of.
    const [none] = await leftovers(
      db,
      [{ id: 'x', title: 'X', cwd: box.home, claudeSessionId: null, working: false }],
      NOW,
    );
    expect(none).toMatchObject({
      pullRequest: null,
      uncommitted: [],
      openRecords: [],
      cache: null,
    });
  });
});

// ------------------------------------------------------------------ the server, with a daemon

describe('the server with a session daemon', () => {
  let daemon: Daemon;
  let server: Bun.Server<BridgeSocket>;
  let base = '';
  let token = '';

  beforeAll(async () => {
    daemon = await startDaemon(box);
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      vaultFindSession: async () => null,
    });
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv),
    });
    base = `http://127.0.0.1:${server.port}/api/hosted-sessions`;
    token = terminalToken();
  });

  afterAll(async () => {
    server?.stop(true);
    await daemon?.stop();
  });

  const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json' },
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  };

  /** A session whose fake claude draws Claude Code's input box, ready and idle. */
  async function started(name: string): Promise<HostedSession> {
    const cwd = join(box.work, name);
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, '.input-box'), '');
    const s = await call('create', { cwd, title: name });
    await until(() => getHosted(db, s.id)?.claudeSessionId, `the session id of ${name}`);
    await until(async () => (await call('read', { id: s.id })).draft === '', `the box of ${name}`);
    return s;
  }

  test('long idle sessions sleep; working, waiting, typed-in, background and Keep awake ones do not', async () => {
    const plain = await started('idle-plain');
    const kept = await started('idle-kept');
    const busy = await started('idle-busy');
    const asks = await started('idle-asks');
    const typed = await started('idle-typed');
    const bg = await started('idle-bg');
    await api(`/${kept.id}/keep-awake`, { method: 'POST', body: JSON.stringify({ on: true }) });
    await call('prompt', { id: busy.id, text: 'busy 20' });
    await call('prompt', { id: asks.id, text: 'ask' });
    await call('send', { id: typed.id, data: 'half a thought' });
    await until(
      async () => (await call('read', { id: typed.id })).draft === 'half a thought',
      'the draft on screen',
    );
    await until(
      async () => (await call('get', { id: busy.id })).status === 'busy',
      'the busy session working',
    );
    await until(
      async () => (await call('get', { id: asks.id })).status === 'waiting',
      'the question',
    );
    const later = Date.now() + 10 * HOUR_MS;
    const verdicts = await sleepIdle(db, {
      now: later,
      limitMs: 6 * HOUR_MS,
      processes: async () => [
        {
          pid: 999_999,
          ppid: bg.pid ?? -1,
          args: "/bin/zsh -c -l source /Users/me/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'sleep 600'",
        },
      ],
      background: () => 0,
    });
    const why = (s: HostedSession) => {
      const v = verdicts.find((x) => x.id === s.id)?.verdict;
      return v ? (v.sleep ? 'sleep' : v.why) : 'absent';
    };
    expect(why(plain)).toBe('sleep');
    expect(why(kept)).toBe('keep-awake');
    expect(why(busy)).toBe('working');
    expect(why(asks)).toBe('waits');
    expect(why(typed)).toBe('draft');
    expect(why(bg)).toBe('background');
    for (const s of [kept, busy, asks, typed, bg]) {
      expect(getHosted(db, s.id)?.state).toBe('running');
    }
    // Asleep, saying why; it resumes the same Claude session when woken.
    const asleep = await call('get', { id: plain.id });
    expect(asleep).toMatchObject({ state: 'sleeping', sleptWhy: 'idle' });
    expect(asleep.sleptAt).toBeGreaterThan(0);
    const sid = getHosted(db, plain.id)?.claudeSessionId;
    await call('wake', { id: plain.id });
    await until(
      async () => (await call('read', { id: plain.id })).text.includes(`fake claude ${sid} ready`),
      'resumed',
    );
    expect((await call('get', { id: plain.id })).sleptWhy).toBeNull();
    // A key typed into it counts as a touch: started long ago, but typed in just now.
    await until(async () => (await call('get', { id: plain.id })).status === 'idle', 'ready');
    // Typed by a viewer (the browser), not sent by a command. Opened and started long ago.
    const viewer = await DaemonConnection.open({
      message: () => {},
      output: () => {},
      screen: () => {},
      close: () => {},
    });
    viewer.send({ t: 'attach', session: plain.id });
    await until(async () => (await call('get', { id: plain.id })).viewers === 1, 'the viewer');
    const long = Date.now() - 10 * HOUR_MS;
    updateHosted(db, plain.id, { startedAt: long, lastAttachedAt: long });
    viewer.input(new TextEncoder().encode('x'));
    await until(async () => (await call('get', { id: plain.id })).inputAt, 'the key typed');
    viewer.close();
    const again = await sleepIdle(db, { limitMs: 6 * HOUR_MS, background: () => 0 });
    expect(again.find((v) => v.id === plain.id)?.verdict).toEqual({ sleep: false, why: 'touched' });
    for (const s of [plain, kept, busy, asks, typed, bg]) await call('stop', { id: s.id });
  }, 90_000);

  test('archive through the endpoint puts a running session to sleep; open brings it back and wakes it', async () => {
    const s = await started('archive-me');
    const sid = getHosted(db, s.id)?.claudeSessionId as string;
    boardSession(sid, Date.now());
    const left = await api<SessionLeftoversResponse>(`/leftovers?ids=${s.id}`);
    expect(left.sessions[0]).toMatchObject({ id: s.id, working: false, uncommitted: [] });
    const archived = await api<HostedArchiveResponse>('/archive', {
      method: 'POST',
      body: JSON.stringify({ ids: [s.id], archived: true }),
    });
    expect(archived.sessions[0]).toMatchObject({
      id: s.id,
      state: 'sleeping',
      sleptWhy: 'archived',
      archivedWhy: 'owner',
    });
    expect(archivedAt(sid)?.archived).toBe(1);
    const opened = await api<HostedSessionResponse>(`/${s.id}/open`, {
      method: 'POST',
      body: '{}',
    });
    expect(opened.session.archivedAt).toBeNull();
    expect(opened.session.wakeAhead).toBe(0);
    await until(() => getHosted(db, s.id)?.state === 'running', 'the wake on open');
    expect(archivedAt(sid)?.archived).toBe(0);
    // Open on a running session changes nothing.
    const twice = await api<HostedSessionResponse>(`/${s.id}/open`, { method: 'POST', body: '{}' });
    expect(twice.session.state).toBe('running');
    await call('stop', { id: s.id });
  }, 60_000);

  test('Continue sends the short continue prompt', async () => {
    const s = await started('continue-me');
    await api<HostedSessionResponse>(`/${s.id}/continue`, { method: 'POST' });
    await until(
      async () =>
        (await call('read', { id: s.id })).text.includes(`reply: ${CONTINUE_PROMPT.slice(0, 30)}`),
      'the continue prompt answered',
    );
    await call('stop', { id: s.id });
  });

  test('Compact from the menu types /compact with its focus while idle; refused while it works', async () => {
    const s = await started('compact-me');
    const post = (body: unknown) =>
      fetch(`${base}/${s.id}/compact`, {
        method: 'POST',
        headers: { 'X-Vitrine-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await post({ focus: 'x'.repeat(501) })).status).toBe(400);
    await call('prompt', { id: s.id, text: 'busy 4' });
    await until(async () => (await call('get', { id: s.id })).status === 'busy', 'it working');
    const working = await post({ focus: 'the cart fix' });
    expect(working.status).toBe(409);
    expect(((await working.json()) as { error: string }).error).toContain('working');
    await until(async () => (await call('get', { id: s.id })).status === 'idle', 'idle again');
    await api<HostedSessionResponse>(`/${s.id}/compact`, {
      method: 'POST',
      body: JSON.stringify({ focus: '  the cart\n fix ' }),
    });
    await until(
      async () => (await call('read', { id: s.id })).text.includes('Compacted'),
      'the compaction',
    );
    // The focus reached Claude as one line, as the transcript records the command.
    const row = getHosted(db, s.id);
    const transcript = locateTranscript(row?.claudeSessionId ?? '', row?.cwd ?? '');
    expect(readFileSync(transcript ?? '', 'utf8')).toContain('<command-args>the cart fix<');
    await call('stop', { id: s.id });
  });

  test('when a session can be compacted from its menu', () => {
    const idle = { state: 'running', status: 'idle' };
    expect(compactBlock(idle, false)).toBeNull();
    expect(compactBlock(idle, true)).toBe('scheduled');
    expect(compactBlock({ state: 'running', status: 'busy' }, false)).toBe('working');
    expect(compactBlock({ state: 'running', status: 'waiting' }, false)).toBe('waits');
    expect(compactBlock({ state: 'running', status: null, dialog: 'trust' }, false)).toBe('waits');
    expect(compactBlock({ state: 'running', status: null }, false)).toBe('working');
    expect(compactBlock({ state: 'sleeping', status: null }, false)).toBe('asleep');
    expect(compactCommand(compactFocus(' a\n b ') ?? '')).toBe('/compact a b');
    expect(compactCommand('')).toBe('/compact');
  });

  test("an older daemon's answers get the record's life cycle from the store", () => {
    hosted('host-old', join(box.work, 'old'), null, {
      keepAwake: 1,
      archivedAt: NOW,
      archivedWhy: 'untouched',
    });
    const fromOld = { id: 'host-old', state: 'sleeping' } as HostedSession;
    expect(withLifecycle(db, [fromOld])[0]).toMatchObject({
      keepAwake: true,
      archivedAt: NOW,
      archivedWhy: 'untouched',
    });
  });
});

describe('an older session daemon', () => {
  test('answers `unknown method queueWake`: open wakes the session with `wake` instead', async () => {
    hosted('host-older', join(box.work, 'older'), null, { archivedAt: NOW, archivedWhy: 'owner' });
    const socket = join(box.root, 'older.sock');
    const asked: string[] = [];
    const view = (state: HostedSession['state']) =>
      ({ id: 'host-older', cwd: join(box.work, 'older'), state }) as HostedSession;
    // As a daemon before the wake queue answers: no queueWake, a wake that starts at once.
    const listener = Bun.listen<{ reader: FrameReader }>({
      unix: socket,
      socket: {
        open: (conn) => {
          conn.data = { reader: new FrameReader() };
        },
        data: (conn, chunk) => {
          for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
            const message = parseMessage(frame.payload);
            if (message?.t !== 'call') continue;
            const method = String(message.method);
            asked.push(method);
            const id = Number(message.id);
            conn.write(
              method === 'queueWake'
                ? jsonFrame({ t: 'result', id, ok: false, error: 'unknown method queueWake' })
                : jsonFrame({
                    t: 'result',
                    id,
                    ok: true,
                    value: view(method === 'wake' ? 'running' : 'sleeping'),
                  }),
            );
          }
        },
      },
    });
    try {
      const opened = await openSession(db, 'host-older', {}, { socket });
      expect(asked).toEqual(['get', 'queueWake', 'wake']);
      expect(opened.state).toBe('running');
      // Brought back from the archive all the same; the record's life cycle filled in.
      expect(opened.archivedAt).toBeNull();
      expect(getHosted(db, 'host-older')?.archivedAt).toBeNull();
    } finally {
      listener.stop(true);
    }
  });
});

describe('a paired device opening a session', () => {
  test("its wake carries no size: the Mac's terminal keeps its own; this Mac's does", async () => {
    hosted('host-phone', join(box.work, 'phone'), null);
    const socket = join(box.root, 'phone.sock');
    const sizes: string[] = [];
    const listener = Bun.listen<{ reader: FrameReader }>({
      unix: socket,
      socket: {
        open: (conn) => {
          conn.data = { reader: new FrameReader() };
        },
        data: (conn, chunk) => {
          for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
            const message = parseMessage(frame.payload);
            if (message?.t !== 'call') continue;
            const params = (message.params ?? {}) as { cols?: number; rows?: number };
            if (message.method === 'queueWake') sizes.push(`${params.cols} ${params.rows}`);
            const state = message.method === 'get' ? 'sleeping' : 'running';
            const value = { id: 'host-phone', cwd: join(box.work, 'phone'), state };
            conn.write(jsonFrame({ t: 'result', id: Number(message.id), ok: true, value }));
          }
        },
      },
    });
    const name = 'mac.example.ts.net';
    const login = 'ana@example.com';
    const context = {
      names: new Set(['127.0.0.1', 'localhost']),
      remote: new RemoteSwitch({ name, login }),
      devices: { find: () => ({ id: 'phone-1', login }), seen: () => {} },
    };
    const app = new Hono();
    lifecycleRoutes(
      app,
      db,
      { socket },
      (req) => req.json() as Promise<Record<string, unknown>>,
      (sessions) => sessions,
      () => {},
    );
    const open = (headers: Record<string, string>) => {
      const req = new Request(`http://${headers.Host}/api/hosted-sessions/host-phone/open`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Sec-Fetch-Site': 'same-origin',
          ...headers,
        },
        body: JSON.stringify({ cols: 40, rows: 12 }),
      });
      expect(gate(req, context, '127.0.0.1')).toBeNull();
      return app.fetch(req);
    };
    try {
      const phone = await open({
        Host: name,
        Origin: `https://${name}`,
        'X-Forwarded-For': '100.64.0.9',
        'X-Forwarded-Host': name,
        'X-Forwarded-Proto': 'https',
        'Tailscale-User-Login': login,
        Cookie: `${DEVICE_COOKIE}=paired`,
      });
      expect(phone.status).toBe(200);
      const mac = await open({ Host: '127.0.0.1', Origin: 'http://127.0.0.1' });
      expect(mac.status).toBe(200);
      expect(sizes).toEqual(['undefined undefined', '40 12']);
    } finally {
      listener.stop(true);
    }
  });
});
