// The chat view's endpoints (src/server/chat-routes.ts) on a real server: the hooks' intake takes
// only Claude Code's requests (this machine, no page, the hook secret, a session of Claude Code's
// projects folder) and answers at once; a held PermissionRequest answered through the bridge with
// the terminal token, and not without it; the conversation and its events behind the Activity
// panel's checks; the bridge's writes refused without the token.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { switchesOf } from '../src/core/auto-accept.ts';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { setSettings } from '../src/core/settings.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { HOOK_HEADER, hookSecret } from '../src/hooks/chat-hooks.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { takeDraft } from '../src/server/chat-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type {
  ChatLiveState,
  ConversationResponse,
  SessionCallsResponse,
} from '../src/shared/types.ts';
import { jsonl, lines } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-chat-routes-')));
const claude = join(root, 'claude');
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = claude;
const socketBefore = process.env.VITRINE_SESSIONS_SOCKET;
process.env.VITRINE_SESSIONS_SOCKET = join(root, 'none.sock');

const CWD = '/srv/shop';
const SID = 'c0ffee00-0000-4000-8000-0000000000e1';
const TRANSCRIPT = join(claude, 'projects', encodeCwd(CWD), `${SID}.jsonl`);
const db = open();
const live = new ChatLive();
let server: Bun.Server<BridgeSocket>;
let base = '';
let secret = '';

beforeAll(() => {
  mkdirSync(join(claude, 'projects', encodeCwd(CWD)), { recursive: true });
  const L = lines({ sessionId: SID, cwd: CWD });
  writeFileSync(TRANSCRIPT, jsonl([L.typed(1, 'Hello'), L.said(2, 'msg_1', 'Hi **there**.')]));
  const app = createApp({ db, hub: new ChangeHub(), chat: live });
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    url: () => 'http://vitrine.test',
    chat: live,
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) =>
      bridge.handles(new URL(req.url).pathname)
        ? (bridge.fetch(req, srv) ?? new Response('upgraded'))
        : app.fetch(req, srv),
  });
  base = `http://127.0.0.1:${server.port}`;
  secret = hookSecret();
});

afterAll(() => {
  // Test files share one process: the next file's daemon must not be looked for here.
  if (socketBefore === undefined) delete process.env.VITRINE_SESSIONS_SOCKET;
  else process.env.VITRINE_SESSIONS_SOCKET = socketBefore;
  live.close();
  server?.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const event = (name: string, extra: Record<string, unknown> = {}) => ({
  session_id: SID,
  transcript_path: TRANSCRIPT,
  cwd: CWD,
  hook_event_name: name,
  ...extra,
});

const hook = (name: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/hooks/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [HOOK_HEADER]: secret, ...headers },
    body: JSON.stringify(body),
  });

const line = (index: number, delta: string, final = false) =>
  event('MessageDisplay', { turn_id: 't', message_id: 'm', index, final, delta });

/** Claude Code's input box as Ctrl+U changes it: the line the cursor is on, or the break before. */
function inputBox(text: string, { deaf = false } = {}) {
  let now = text;
  let presses = 0;
  return {
    presses: () => presses,
    io: {
      send: async (data: string) => {
        presses++;
        if (deaf || data !== '\x15') return;
        const cut = now.lastIndexOf('\n');
        now = cut < 0 ? '' : cut === now.length - 1 ? now.slice(0, -1) : now.slice(0, cut + 1);
      },
      read: async () => now,
      pause: async () => {},
    },
  };
}

describe('taking Claude Code’s draft', () => {
  test('a line at a time until the box is empty; what it held comes back', async () => {
    const box = inputBox('Write the numbers\nas words\nslowly');
    expect(await takeDraft(box.io)).toEqual({
      draft: 'Write the numbers\nas words\nslowly',
      cleared: true,
    });
    expect(await box.io.read()).toBe('');
    expect(box.presses()).toBe(5);
  });

  test('an empty box: nothing pressed; one that does not change: it stops and says so', async () => {
    const empty = inputBox('  ');
    expect(await takeDraft(empty.io)).toEqual({ draft: null, cleared: true });
    expect(empty.presses()).toBe(0);
    const deaf = inputBox('stuck', { deaf: true });
    expect(await takeDraft(deaf.io)).toEqual({ draft: 'stuck', cleared: false });
    expect(deaf.presses()).toBe(3);
  });
});

describe('the hooks intake', () => {
  test('takes a hook with the secret and answers at once with nothing', async () => {
    const res = await hook('MessageDisplay', line(0, 'Bread.\n'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(live.state(SID).messages[0]?.text).toBe('Bread.\n');
  });

  test('refuses without the secret, from a page, through a proxy or by another name', async () => {
    const before = live.state(SID).version;
    const refusals: Record<string, string>[] = [
      { [HOOK_HEADER]: '' },
      { [HOOK_HEADER]: 'b'.repeat(64) },
      { Origin: base },
      { 'Sec-Fetch-Site': 'same-origin' },
      { 'Sec-Fetch-Mode': 'no-cors' },
      { 'X-Forwarded-For': '203.0.113.9' },
      { Host: 'vitrine.test' },
    ];
    for (const headers of refusals) {
      const res = await hook('MessageDisplay', line(1, 'fake\n'), headers);
      expect(res.status).toBe(403);
    }
    expect(live.state(SID).version).toBe(before);
  });

  test('ignores an unknown session, a wrong event and a body too large, answering at once', async () => {
    const before = live.state(SID).version;
    const outside = { ...line(1, 'x\n'), transcript_path: join(root, `${SID}.jsonl`) };
    const renamed = { ...line(1, 'x\n'), transcript_path: TRANSCRIPT.replace(SID, 'other') };
    const helper = { ...line(1, 'x\n'), cwd: '/home/me/vitrine/data/vitrine-helper' };
    for (const body of [outside, renamed, { ...line(1, 'x\n'), hook_event_name: 'Stop' }]) {
      const res = await hook('MessageDisplay', body);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('');
    }
    await hook('MessageDisplay', helper);
    const huge = await hook('MessageDisplay', { ...line(1, 'x'.repeat(5 << 20)) });
    expect(huge.status).toBe(200);
    expect(live.state(SID).version).toBe(before);
    expect(live.state('other').heardAt).toBeNull();
  });
});

describe('a held PermissionRequest', () => {
  test('is answered from a page with the terminal token, and not without it', async () => {
    const asking = hook(
      'PermissionRequest',
      event('PermissionRequest', {
        tool_name: 'Bash',
        tool_input: { command: 'rm -rf build' },
        permission_suggestions: [],
      }),
    );
    let request = null as ChatLiveState['request'];
    for (let i = 0; i < 50 && !request; i++) {
      await Bun.sleep(10);
      request = live.state(SID).request;
    }
    if (!request) throw new Error('not held');
    const listed = (await (await fetch(`${base}/api/chat/requests`)).json()) as {
      requests: { id: string }[];
    };
    expect(listed.requests.map((r: { id: string }) => r.id)).toEqual([request.id]);
    const answer = (headers: Record<string, string>) =>
      fetch(`${base}/api/hosted-sessions/chat/requests/${request?.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ answer: { kind: 'deny', message: 'Not now.' } }),
      });
    expect((await answer({})).status).toBe(403);
    expect((await answer({ 'X-Vitrine-Token': 'nope' })).status).toBe(403);
    expect(live.state(SID).request?.id).toBe(request.id);
    const ok = await answer({ 'X-Vitrine-Token': terminalToken() });
    expect(await ok.json()).toMatchObject({ outcome: 'answered', ended: { how: 'answered' } });
    const res = await asking;
    expect(await res.json()).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'Not now.' },
      },
    });
  });

  test('ends when Claude Code cancels the hook (answered in the terminal)', async () => {
    const abort = new AbortController();
    const asking = hook(
      'PermissionRequest',
      event('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }),
    );
    void asking;
    const cancelled = fetch(`${base}/api/hooks/PermissionRequest`, {
      method: 'POST',
      signal: abort.signal,
      headers: { 'Content-Type': 'application/json', [HOOK_HEADER]: secret },
      body: JSON.stringify(
        event('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'pwd' } }),
      ),
    }).catch(() => null);
    let target: string | null = null;
    for (let i = 0; i < 50 && target !== 'pwd'; i++) {
      await Bun.sleep(10);
      target = live.state(SID).request?.target ?? null;
    }
    expect(target).toBe('pwd');
    abort.abort();
    await cancelled;
    for (let i = 0; i < 50 && live.state(SID).request; i++) await Bun.sleep(10);
    expect(live.state(SID).request).toBeNull();
    expect(live.state(SID).ended?.how).toBe('elsewhere');
  });
});

describe('the reads', () => {
  test('the conversation, and only for this server’s own pages', async () => {
    const res = await fetch(`${base}/api/sessions/${SID}/conversation`);
    const body = (await res.json()) as ConversationResponse;
    expect(body.items.map((i) => i.kind)).toEqual(['prompt', 'text']);
    const cross = await fetch(`${base}/api/sessions/${SID}/conversation`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(cross.status).toBe(403);
    const named = await fetch(`${base}/api/sessions/${SID}/chat/events`, {
      headers: { Host: 'evil.example' },
    });
    expect(named.status).toBe(403);
  });

  test('the events: the state now, then each change', async () => {
    const abort = new AbortController();
    const res = await fetch(`${base}/api/sessions/${SID}/chat/events`, { signal: abort.signal });
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');
    const decoder = new TextDecoder();
    let text = '';
    const states = () =>
      [...text.matchAll(/event: live\ndata: (.*)\n\n/g)].map(
        (m) => JSON.parse(m[1] ?? '{}') as ChatLiveState,
      );
    const until = async (n: number) => {
      while (states().length < n) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value);
      }
    };
    await until(1);
    await hook(
      'MessageDisplay',
      event('MessageDisplay', {
        turn_id: 't',
        message_id: 'm9',
        index: 0,
        final: false,
        delta: 'Rye.\n',
      }),
    );
    await until(2);
    expect(states()[1]).toMatchObject({ sessionId: SID, working: true });
    expect(states()[1]?.messages.at(-1)).toMatchObject({ id: 'm9', text: 'Rye.\n' });
    abort.abort();
  });

  test('a session’s own switch and Don’t accept, with the terminal token only', async () => {
    const row = createHosted(db, {
      cwd: CWD,
      state: 'running',
      origin: 'new',
      claudeSessionId: SID,
    });
    const put = (headers: Record<string, string>) =>
      fetch(`${base}/api/hosted-sessions/${row.id}/auto-accept`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ on: true }),
      });
    expect((await put({})).status).toBe(403);
    // While the setting accepts nothing, on would be kept and do nothing: refused, saying where.
    const moot = await put({ 'X-Vitrine-Token': terminalToken() });
    expect(moot.status).toBe(409);
    expect(await moot.json()).toEqual({
      error: 'Nothing is accepted yet: choose what in Settings, Permission prompts.',
    });
    setSettings(db, { autoAccept: 'edits', autoAcceptSessions: 'switched' });
    const res = await put({ 'X-Vitrine-Token': terminalToken() });
    expect(await res.json()).toEqual({
      autoAccept: { switch: true, on: true, kinds: 'edits', scope: 'switched', count: 0 },
    });
    setSettings(db, { autoAccept: 'nothing', autoAcceptSessions: 'hosted' });
    const keep = await fetch(`${base}/api/hosted-sessions/chat/requests/rnone1/keep`, {
      method: 'POST',
      headers: { 'X-Vitrine-Token': terminalToken() },
    });
    expect(await keep.json()).toEqual({ kept: false });
  });

  test('the switch acts on the session its address names, exactly, and on no other', async () => {
    const one = createHosted(db, { cwd: CWD, state: 'running', origin: 'new' });
    const two = createHosted(db, {
      cwd: CWD,
      state: 'running',
      origin: 'new',
      claudeSessionId: 'c0ffee00-0000-4000-8000-0000000000e2',
    });
    const put = (ref: string, on: boolean) =>
      fetch(`${base}/api/hosted-sessions/${ref}/auto-accept`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': terminalToken() },
        body: JSON.stringify({ on }),
      });
    const switched = () =>
      db.sqlite
        .query('SELECT hosted_id AS id FROM auto_accept_switches WHERE hosted_id IN (?, ?)')
        .all(one.id, two.id)
        .map((r) => (r as { id: string }).id);
    setSettings(db, { autoAccept: 'edits' });
    expect((await put(one.id, true)).status).toBe(200);
    expect(switched()).toEqual([one.id]);
    // A prefix, or the Claude session's id, could name another session: refused, nothing changes.
    expect((await put(two.id.slice(0, 8), true)).status).toBe(404);
    expect((await put('c0ffee00-0000-4000-8000-0000000000e2', true)).status).toBe(404);
    expect(switched()).toEqual([one.id]);
    expect((await put(one.id, false)).status).toBe(200);
    expect(switched()).toEqual([]);
    setSettings(db, { autoAccept: 'nothing' });
  });

  test('each switch is kept with who asked, for the Activity, and said in the log', async () => {
    const row = createHosted(db, {
      cwd: CWD,
      title: 'Ship the parser',
      state: 'running',
      origin: 'new',
      claudeSessionId: 'c0ffee00-0000-4000-8000-0000000000e3',
    });
    setSettings(db, { autoAccept: 'edits' });
    const said: string[] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => said.push(args.join(' '));
    try {
      const put = (on: boolean, headers: Record<string, string>) =>
        fetch(`${base}/api/hosted-sessions/${row.id}/auto-accept`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Vitrine-Token': terminalToken(),
            ...headers,
          },
          body: JSON.stringify({ on }),
        });
      // From the page: its own origin, the menu it came from, a browser a program drives.
      expect(
        (
          await put(true, {
            Origin: base,
            'Sec-Fetch-Site': 'same-origin',
            'X-Vitrine-Via': 'row',
            'X-Vitrine-Automated': '1',
            'User-Agent':
              'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
          })
        ).status,
      ).toBe(200);
      // A request without a page: a script with the token.
      expect((await put(false, { 'User-Agent': 'curl/8.7.1' })).status).toBe(200);
    } finally {
      console.log = log;
      setSettings(db, { autoAccept: 'nothing' });
    }
    expect(switchesOf(db, 'c0ffee00-0000-4000-8000-0000000000e3')).toEqual([
      { at: expect.any(Number), on: false, who: 'request', via: null, client: 'curl/8.7.1' },
      {
        at: expect.any(Number),
        on: true,
        who: 'page',
        via: 'row',
        client: 'HeadlessChrome 131, automated',
      },
    ]);
    // The Activity reads them with the calls, before the session has written a transcript too.
    const calls = (await (
      await fetch(`${base}/api/sessions/c0ffee00-0000-4000-8000-0000000000e3/calls`)
    ).json()) as SessionCallsResponse;
    expect(calls.missing).toBe(true);
    expect(calls.autoAcceptSwitches?.map((s) => s.on)).toEqual([false, true]);
    expect(said).toEqual([
      `vitrine: Accept prompts by itself on for “Ship the parser” (${row.id}), asked by a page, its row’s menu (HeadlessChrome 131, automated)`,
      `vitrine: Accept prompts by itself off for “Ship the parser” (${row.id}), asked by a request without a page (curl/8.7.1)`,
    ]);
  });

  test('the bridge’s writes refuse a request without the terminal token', async () => {
    for (const [method, path] of [
      ['POST', '/api/hosted-sessions/h1/chat/prompt'],
      ['POST', '/api/hosted-sessions/h1/chat/stop'],
      ['GET', '/api/hosted-sessions/h1/chat/draft'],
      ['POST', '/api/hosted-sessions/h1/chat/draft/take'],
    ] as const) {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ text: 'hi' }) } : {}),
      });
      expect(res.status).toBe(403);
    }
    const unknown = await fetch(`${base}/api/hosted-sessions/h1/chat/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': terminalToken() },
      body: JSON.stringify({ text: 'hi' }),
    });
    expect(unknown.status).toBe(404);
  });
});
