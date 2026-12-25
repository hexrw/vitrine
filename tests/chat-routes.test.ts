// The chat view's endpoints (src/server/chat-routes.ts) on a real server: the hooks' intake takes
// only Claude Code's requests (this machine, no page, the hook secret, a session of Claude Code's
// projects folder) and answers at once; a held PermissionRequest answered through the bridge with
// the terminal token, and not without it; the conversation and its events behind the Activity
// panel's checks; the bridge's writes refused without the token.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginAsk } from '../src/core/asks.ts';
import { ATTACHMENT_MAX } from '../src/core/attachments.ts';
import { switchesOf } from '../src/core/auto-accept.ts';
import { open } from '../src/core/db.ts';
import { createHosted, deleteHosted, updateHosted } from '../src/core/hosted.ts';
import { encodeCwd, locateTranscript } from '../src/core/indexer.ts';
import { HELPER_FOLDER, MASTER_FOLDER } from '../src/core/paths.ts';
import { setSettings } from '../src/core/settings.ts';
import type { ProcessSession } from '../src/core/vault/caller.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { HOOK_HEADER, hookSecret } from '../src/hooks/chat-hooks.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { takeDraft } from '../src/server/chat-routes.ts';
import { NO_SESSION_ANSWERS } from '../src/server/owner-table.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type {
  ChatAttachment,
  ChatHooksInstallResponse,
  ChatHooksResponse,
  ChatLiveState,
  ConversationFindResponse,
  ConversationResponse,
  SessionCallsResponse,
} from '../src/shared/types.ts';
import { deviceRequest, LOOPBACK } from './device-request.ts';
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
let bridge: TerminalBridge;
/** The Claude Code session a request is found below; null: the owner's. */
let above: ProcessSession | null = null;
let base = '';
let secret = '';

beforeAll(() => {
  mkdirSync(join(claude, 'projects', encodeCwd(CWD)), { recursive: true });
  const L = lines({ sessionId: SID, cwd: CWD });
  writeFileSync(TRANSCRIPT, jsonl([L.typed(1, 'Hello'), L.said(2, 'msg_1', 'Hi **there**.')]));
  const app = createApp({ db, hub: new ChangeHub(), chat: live });
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    chat: live,
    vaultFindSession: async () => above,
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

describe('a session run through the Agent SDK', () => {
  const SDK_SID = 'c0ffee00-0000-4000-8000-0000000000e5';
  const asSdk = (body: Record<string, unknown>) => ({
    ...body,
    session_id: SDK_SID,
    transcript_path: TRANSCRIPT.replace(SID, SDK_SID),
  });
  const asked = asSdk(
    event('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } }),
  );
  let hosted = '';
  beforeAll(() => {
    const row = createHosted(db, {
      cwd: CWD,
      state: 'running',
      origin: 'new',
      claudeSessionId: SDK_SID,
    });
    hosted = row.id;
    updateHosted(db, row.id, { backing: 'chat' });
  });
  afterAll(() => deleteHosted(db, hosted));

  test('its PermissionRequest is answered at once with nothing and never held', async () => {
    const res = await hook('PermissionRequest', asked);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(live.state(SDK_SID).request).toBeNull();
    expect(live.requests()).toEqual([]);
  });

  test('its MessageDisplay is ignored', async () => {
    const res = await hook('MessageDisplay', asSdk(line(0, 'Bread.\n')));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(live.state(SDK_SID)).toMatchObject({ messages: [], version: 0, heardAt: null });
  });

  test('the same session in a terminal is taken as before', async () => {
    updateHosted(db, hosted, { backing: 'terminal' });
    await hook('MessageDisplay', asSdk(line(0, 'Bread.\n')));
    expect(live.state(SDK_SID).messages[0]?.text).toBe('Bread.\n');
    updateHosted(db, hosted, { backing: 'chat' });
  });
});

test('the copy of a session that answers an Ask: nothing it sends is shown or held', async () => {
  const id = 'a5c0a5c0-0000-4000-8000-000000000001';
  beginAsk(db, { id, sessionId: SID, question: 'What is left?' });
  const asCopy = (body: ReturnType<typeof event>) => ({
    ...body,
    session_id: id,
    transcript_path: body.transcript_path.replace(SID, id),
  });
  for (const [name, body] of [
    ['MessageDisplay', line(0, 'Bread.\n')],
    ['PermissionRequest', event('PermissionRequest', { tool_name: 'Bash', tool_input: {} })],
  ] as const) {
    const res = await hook(name, asCopy(body));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  }
  expect(live.state(id)).toMatchObject({ messages: [], request: null, heardAt: null });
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
    // The session itself, which can fetch the token: its prompt still waits for the owner.
    above = { sessionId: SID, cwd: CWD, pid: 2 };
    try {
      const path = `/api/hosted-sessions/chat/requests/${request.id}`;
      const own = await bridge.fetch(
        new Request(`${base}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': terminalToken() },
          body: JSON.stringify({ answer: { kind: 'allow' } }),
        }),
        {
          requestIP: () => ({ address: '127.0.0.1', port: 50999 }),
        } as unknown as Bun.Server<BridgeSocket>,
      );
      expect(own?.status).toBe(403);
      expect(await own?.json()).toEqual({ error: NO_SESSION_ANSWERS });
      expect(live.state(SID).request?.id).toBe(request.id);
    } finally {
      above = null;
    }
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

  test('a paired device approves a plan only into the mode that asks; the Mac into any', async () => {
    const input = { plan: '1. Add the tax line.' };
    const suggestions = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }];
    const held = async (tool_name: string, tool_input: object) => {
      const asking = hook(
        'PermissionRequest',
        event('PermissionRequest', { tool_name, tool_input, permission_suggestions: suggestions }),
      );
      for (let i = 0; i < 50 && !live.state(SID).request; i++) await Bun.sleep(10);
      const id = live.state(SID).request?.id ?? '';
      return { path: `/api/hosted-sessions/chat/requests/${id}`, asking };
    };
    const headers = { 'X-Vitrine-Token': terminalToken() };
    const byDevice = async (path: string, answer: object) => {
      const req = deviceRequest(path, { method: 'POST', body: { answer }, headers });
      const res = await bridge.fetch(req, LOOPBACK as unknown as Bun.Server<BridgeSocket>);
      return { status: res?.status, body: (await res?.json()) as { error?: string } };
    };
    const byMac = (path: string, answer: object) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ answer }),
      });

    const first = await held('ExitPlanMode', input);
    for (const mode of ['auto', 'acceptEdits', 'bypassPermissions']) {
      const no = await byDevice(first.path, { kind: 'approve', mode });
      expect(`${mode} ${no.status}`).toBe(`${mode} 403`);
      expect(no.body.error).toContain('is chosen only at the Mac');
    }
    expect(live.state(SID).request).not.toBeNull();
    expect((await byDevice(first.path, { kind: 'approve', mode: 'default' })).status).toBe(200);
    await first.asking;

    // The same mode by a permission card's "always" choice.
    const second = await held('Write', { file_path: '/work/shop/a.md', content: 'x' });
    expect((await byDevice(second.path, { kind: 'always', suggestion: 0 })).status).toBe(403);
    expect((await byDevice(second.path, { kind: 'allow' })).status).toBe(200);
    await second.asking;

    const third = await held('ExitPlanMode', input);
    expect((await byMac(third.path, { kind: 'approve', mode: 'auto' })).status).toBe(200);
    expect(JSON.stringify(await (await third.asking).json())).toContain('"mode":"auto"');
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
    // A name that is not this server's in Host: the gate refuses it first (tests/gate.test.ts).
  });

  test('none of the helper’s or the master’s, whose ids name no session', async () => {
    for (const [name, id] of [
      [HELPER_FOLDER, 'c0ffee00-0000-4000-8000-0000000000f1'],
      [MASTER_FOLDER, 'c0ffee00-0000-4000-8000-0000000000f2'],
    ] as const) {
      const folder = join(root, 'data', name);
      const dir = join(claude, 'projects', encodeCwd(folder));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${id}.jsonl`), readFileSync(TRANSCRIPT, 'utf8'));
      expect(locateTranscript(id, null)).toBeNull();
      expect(locateTranscript(id, folder)).toBeNull();
      const res = await fetch(`${base}/api/sessions/${id}/conversation`);
      expect(((await res.json()) as ConversationResponse).items).toEqual([]);
      rmSync(dir, { recursive: true, force: true });
    }
    // A folder only named so is a project like another.
    const elsewhere = join(root, 'work', HELPER_FOLDER);
    const dir = join(claude, 'projects', encodeCwd(elsewhere));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'c0ffee00-0000-4000-8000-0000000000f3.jsonl');
    writeFileSync(path, readFileSync(TRANSCRIPT, 'utf8'));
    expect(locateTranscript('c0ffee00-0000-4000-8000-0000000000f3', null)).toBe(path);
    rmSync(dir, { recursive: true, force: true });
  });

  test('find: where words are, behind the same checks', async () => {
    const text = (await (
      await fetch(`${base}/api/sessions/${SID}/conversation`)
    ).json()) as ConversationResponse;
    const word = (text.items.find((i) => i.kind === 'text') as { text: string }).text
      .split(/\s+/)
      .find((w) => w.length > 3) as string;
    const res = await fetch(
      `${base}/api/sessions/${SID}/conversation/find?q=${encodeURIComponent(word)}`,
    );
    const body = (await res.json()) as ConversationFindResponse;
    expect(body.found.map((f) => f.kind)).toContain('text');
    expect(body.next).toBeNull();
    const cross = await fetch(`${base}/api/sessions/${SID}/conversation/find?q=${word}`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(cross.status).toBe(403);
    expect((await fetch(`${base}/api/sessions/..%2Fx/conversation/find?q=ab`)).status).toBe(404);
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
    // The heartbeat's first, with the time until the next: the page watches for it from here on.
    expect(text).toContain('event: beat\ndata: 20000\n\n');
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

  test('attachments: kept under the data folder by a name the server makes, checked on their bytes', async () => {
    const row = createHosted(db, {
      cwd: CWD,
      state: 'running',
      origin: 'new',
      claudeSessionId: SID,
    });
    const PNG = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
        '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5e2d5b40000000049454e44ae426082',
      'hex',
    );
    const upload = (bytes: Uint8Array | string, name: string, token = terminalToken()) =>
      fetch(`${base}/api/hosted-sessions/${row.id}/chat/attachments`, {
        method: 'POST',
        headers: { 'X-Vitrine-Token': token, 'X-Vitrine-Name': encodeURIComponent(name) },
        body: bytes,
      });
    const folder = join(root, 'data', 'attachments', row.id);
    // An image, told by its bytes whatever its name says; the name it had is only shown.
    const image = await upload(PNG, '../../../etc/passwd.png');
    expect(image.status).toBe(201);
    const kept = (await image.json()) as ChatAttachment;
    expect(kept).toMatchObject({
      kind: 'image',
      type: 'image/png',
      bytes: PNG.length,
      original: '../../../etc/passwd.png',
    });
    expect(kept.name).toMatch(/^\d{8}-\d{6}-[a-z0-9]{8}\.png$/);
    expect(kept.path).toBe(join(folder, kept.name));
    expect(readFileSync(kept.path)).toEqual(PNG);
    // Text keeps a known extension; a name with .. goes nowhere but the folder.
    const text = (await (
      await upload('# Notes\nrye', '..%2F..%2Fnotes.md')
    ).json()) as ChatAttachment;
    expect(text).toMatchObject({ kind: 'text', type: 'text/plain' });
    expect(text.path.startsWith(`${folder}/`)).toBe(true);
    expect(text.name.endsWith('.md')).toBe(true);
    // Not kept: bytes of another kind, nothing, too much; and never without the token.
    expect((await upload(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1]), 'tool')).status).toBe(415);
    expect((await upload('', 'empty.txt')).status).toBe(400);
    expect((await upload(new Uint8Array(ATTACHMENT_MAX + 1).fill(0x61), 'big.txt')).status).toBe(
      413,
    );
    expect((await upload(PNG, 'x.png', 'nope')).status).toBe(403);
    // An iPhone's photo is kept as the JPEG sips makes of it (a script here); refused without one.
    const photo = Buffer.from('\0\0\0\x14ftypheic\0\0\0\0heicinvented', 'latin1');
    const sipsBefore = process.env.VITRINE_SIPS_BIN;
    try {
      const fake = join(root, 'fake-sips');
      writeFileSync(
        fake,
        `#!/bin/sh\nfor out in "$@"; do :; done\nprintf '\\377\\330\\377\\340' > "$out"\n`,
        { mode: 0o755 },
      );
      process.env.VITRINE_SIPS_BIN = fake;
      const turned = await upload(photo, 'IMG_0001.HEIC');
      expect(turned.status).toBe(201);
      const jpeg = (await turned.json()) as ChatAttachment;
      expect(jpeg).toMatchObject({
        kind: 'image',
        type: 'image/jpeg',
        bytes: 4,
        original: 'IMG_0001.HEIC',
      });
      expect(jpeg.name.endsWith('.jpg')).toBe(true);
      process.env.VITRINE_SIPS_BIN = join(root, 'no-such-sips');
      const refused = await upload(photo, 'IMG_0002.HEIC');
      expect(refused.status).toBe(415);
      expect(((await refused.json()) as { error: string }).error).toContain('on a Mac');
    } finally {
      if (sipsBefore === undefined) delete process.env.VITRINE_SIPS_BIN;
      else process.env.VITRINE_SIPS_BIN = sipsBefore;
    }
    // The image is served back as an image, sandboxed; text never is; a name not the server's is not.
    const served = await fetch(`${base}/api/chat/attachments/${row.id}/${kept.name}`);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.headers.get('content-security-policy')).toContain('sandbox');
    expect((await fetch(`${base}/api/chat/attachments/${row.id}/${text.name}`)).status).toBe(404);
    expect(
      (await fetch(`${base}/api/chat/attachments/${row.id}/..%2F..%2Fvitrine.db`)).status,
    ).toBe(404);
    expect((await fetch(`${base}/api/chat/attachments/..%2F/${kept.name}`)).status).toBe(404);
    // Taken out of the box before sending: the file goes.
    const gone = await fetch(
      `${base}/api/hosted-sessions/${row.id}/chat/attachments/${text.name}`,
      {
        method: 'DELETE',
        headers: { 'X-Vitrine-Token': terminalToken() },
      },
    );
    expect(await gone.json()).toEqual({ removed: true });
    expect(existsSync(text.path)).toBe(false);
  });

  test('the bridge’s writes refuse a request without the terminal token', async () => {
    for (const [method, path] of [
      ['POST', '/api/hosted-sessions/chat/hooks/install'],
      ['POST', '/api/hosted-sessions/h1/chat/prompt'],
      ['POST', '/api/hosted-sessions/h1/chat/stop'],
      ['GET', '/api/hosted-sessions/h1/chat/draft'],
      ['GET', '/api/hosted-sessions/h1/chat/screen'],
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
    // A one-time id that is not text of at most 128 characters is refused before anything.
    for (const sendId of [42, '', 'x'.repeat(129)]) {
      const wrong = await fetch(`${base}/api/hosted-sessions/h1/chat/prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': terminalToken() },
        body: JSON.stringify({ text: 'hi', sendId }),
      });
      expect(wrong.status).toBe(400);
    }
  });
});

describe('whether the hooks reach this server', () => {
  const settings = () => join(claude, 'settings.json');
  const state = async () =>
    (await (await fetch(`${base}/api/chat/hooks`)).json()) as ChatHooksResponse;

  test('not in the settings: missing; Install writes them here; a call is heard', async () => {
    rmSync(settings(), { force: true });
    const before = await state();
    expect(before.hooks.map((h) => [h.event, h.state])).toEqual([
      ['MessageDisplay', 'missing'],
      ['PermissionRequest', 'missing'],
    ]);
    expect(before).toMatchObject({
      file: settings(),
      unreadable: null,
      command: 'vitrine hooks install',
    });
    expect(before.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(before.startedAt).toBeLessThanOrEqual(Date.now());

    writeFileSync(settings(), '{ "model": "opus" }\n');
    const install = await fetch(`${base}/api/hosted-sessions/chat/hooks/install`, {
      method: 'POST',
      headers: { 'X-Vitrine-Token': terminalToken() },
    });
    const installed = (await install.json()) as ChatHooksInstallResponse;
    expect(installed.changed).toBe(true);
    expect(installed.hooks.map((h) => h.state)).toEqual(['here', 'here']);
    expect(JSON.parse(readFileSync(settings(), 'utf8')).model).toBe('opus');
    const again = await fetch(`${base}/api/hosted-sessions/chat/hooks/install`, {
      method: 'POST',
      headers: { 'X-Vitrine-Token': terminalToken() },
    });
    expect(((await again.json()) as ChatHooksInstallResponse).changed).toBe(false);

    expect((await hook('MessageDisplay', line(0, 'Hello\n'))).status).toBe(200);
    expect((await state()).heardAt).toBeGreaterThanOrEqual(before.startedAt);
  });

  test('another port or an old secret is said; a call with an old secret is refused and kept', async () => {
    const other = (await state()).base?.replace(/:\d+$/, ':1') ?? '';
    writeFileSync(
      settings(),
      JSON.stringify({
        hooks: {
          MessageDisplay: [
            {
              hooks: [
                {
                  type: 'http',
                  url: `${other}/api/hooks/MessageDisplay`,
                  headers: { [HOOK_HEADER]: secret },
                },
              ],
            },
          ],
          PermissionRequest: [
            {
              hooks: [
                {
                  type: 'http',
                  url: `${(await state()).base}/api/hooks/PermissionRequest`,
                  headers: { [HOOK_HEADER]: 'f'.repeat(64) },
                },
              ],
            },
          ],
        },
      }),
    );
    expect((await state()).hooks.map((h) => h.state)).toEqual(['elsewhere', 'secret']);
    expect(
      (await hook('MessageDisplay', line(1, 'x\n'), { [HOOK_HEADER]: 'f'.repeat(64) })).status,
    ).toBe(403);
    expect((await state()).refused).toMatchObject({ why: 'missing or wrong hook secret' });
    writeFileSync(settings(), '{ not json');
    expect((await state()).unreadable).toBeTruthy();
  });
});
