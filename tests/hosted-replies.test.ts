// What Claude wrote lately in a hosted session, read from the end of its transcript
// (src/core/replies.ts): grouping a reply's text blocks, the prompt it answers, a tail read from
// the middle of a file, and the endpoint, which follows the Claude session the terminal runs now
// (a new one after /clear).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { readReplies, repliesIn } from '../src/core/replies.ts';
import { call } from '../src/daemon/client.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { HostedRepliesResponse } from '../src/shared/types.ts';
import { type Daemon, FAKE_REPLY, sandbox, startDaemon, until } from './sessions-env.ts';

setDefaultTimeout(30_000);

const box = sandbox('vitrine-replies-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();

/** Transcript lines as Claude Code 2.1 writes them (one content block per assistant line). */
const user = (text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'user',
    timestamp: '2026-12-07T10:00:00.000Z',
    promptSource: 'typed',
    message: { role: 'user', content: text },
    ...extra,
  });
const assistant = (id: string, block: Record<string, unknown>, at = '2026-12-07T10:00:05.000Z') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at,
    message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [block] },
  });
const text = (t: string) => ({ type: 'text', text: t });
const tool = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } };
const result = JSON.stringify({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a' }],
  },
});

describe('the replies in a transcript', () => {
  test("a reply is one message's text blocks, with the prompt it answers; tools and subagents are left out", () => {
    const replies = repliesIn([
      user('Draft a note to Ana'),
      assistant('msg_1', text('Let me look first.')),
      assistant('msg_1', tool),
      result,
      assistant('msg_2', text('> Hi Ana,\n>\n> the fix is ready.')),
      assistant('msg_2', text('Want me to send it?'), '2026-12-07T10:00:09.000Z'),
      JSON.stringify({ ...JSON.parse(assistant('msg_3', text('a subagent'))), isSidechain: true }),
      user('Thanks'),
      assistant('msg_4', text('You are welcome.')),
      '{"type":"assistant","message":{"id":"msg_5","content":[{"type":"text","te',
    ]);
    expect(replies.map((r) => r.id)).toEqual(['msg_1', 'msg_2', 'msg_4']);
    expect(replies[1]).toEqual({
      id: 'msg_2',
      at: Date.parse('2026-12-07T10:00:09.000Z'),
      text: '> Hi Ana,\n>\n> the fix is ready.\n\nWant me to send it?',
      prompt: 'Draft a note to Ana',
    });
    expect(replies[2]?.prompt).toBe('Thanks');
  });

  test('a long prompt is cut; a reply before any prompt in the part read has none', () => {
    const long = 'x'.repeat(400);
    const [first, second] = repliesIn([
      assistant('msg_a', text('before')),
      user(long),
      assistant('msg_b', text('after')),
    ]);
    expect(first?.prompt).toBeNull();
    expect(second?.prompt).toBe(`${'x'.repeat(300)}…`);
  });

  test('the end of a long file: newest first, the cut line left out, read again only once it changed', () => {
    const path = join(box.root, 'tail.jsonl');
    const lines = [user('one'), assistant('msg_1', text('first reply'))];
    for (let i = 2; i <= 40; i++) lines.push(assistant(`msg_${i}`, text(`reply ${i}`)));
    writeFileSync(path, `${lines.join('\n')}\n`);
    const read = readReplies(path, 2000);
    expect(read.cut).toBe(true);
    expect(read.replies[0]?.text).toBe('reply 40');
    expect(read.replies.some((r) => r.id === 'msg_1')).toBe(false);
    expect(readReplies(path, 2000)).toBe(read);
    appendFileSync(path, `${assistant('msg_41', text('reply 41'))}\n`);
    expect(readReplies(path, 2000).replies[0]?.text).toBe('reply 41');
    const whole = readReplies(path, 1 << 20);
    expect(whole.cut).toBe(false);
    expect(whole.replies.at(-1)?.text).toBe('first reply');
    expect(readReplies(join(box.root, 'none.jsonl'))).toEqual({ replies: [], cut: false });
  });
});

describe('GET /api/hosted-sessions/:id/replies', () => {
  let daemon: Daemon;
  let server: Bun.Server<BridgeSocket>;
  let base = '';

  beforeAll(async () => {
    daemon = await startDaemon(box);
    const bridge = new TerminalBridge({ db, host: '127.0.0.1', url: () => 'http://vitrine.test' });
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv),
    });
    base = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    server?.stop(true);
    await daemon?.stop();
    db.sqlite.close();
    box.cleanup();
  });

  const replies = async (id: string) => {
    const res = await fetch(`${base}/api/hosted-sessions/${id}/replies`, {
      headers: { 'X-Vitrine-Token': terminalToken() },
    });
    return { status: res.status, body: (await res.json()) as HostedRepliesResponse };
  };

  test('follows the Claude session the terminal runs: its replies, then a new one after /clear', async () => {
    const cwd = join(box.work, 'replies');
    mkdirSync(cwd, { recursive: true });
    const session = await call('create', { cwd, title: 'Replies' });
    const first = await until(() => getHosted(db, session.id)?.claudeSessionId, 'the session id');
    const empty = await replies(session.id);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({
      id: session.id,
      claudeSessionId: first,
      replies: [],
      more: false,
    });

    await call('prompt', { id: session.id, text: 'quote' });
    const one = await until(
      async () =>
        (await replies(session.id)).body.replies.length > 0 ? replies(session.id) : null,
      'the reply',
    );
    expect(one.body.claudeSessionId).toBe(first);
    expect(one.body.replies).toHaveLength(1);
    expect(one.body.replies[0]).toMatchObject({ text: FAKE_REPLY, prompt: 'quote' });

    // /clear: a new Claude session, whose conversation has no reply yet.
    await call('prompt', { id: session.id, text: '/clear' });
    const cleared = await until(async () => {
      const r = await replies(session.id);
      return r.body.claudeSessionId !== first ? r : null;
    }, 'the new Claude session');
    expect(cleared.body.claudeSessionId).toBe(`fake-clear-${session.pid}`);
    expect(cleared.body.replies).toEqual([]);

    await call('prompt', { id: session.id, text: 'quote' });
    const again = await until(async () => {
      const r = await replies(session.id);
      return r.body.replies.length > 0 ? r : null;
    }, 'the reply after /clear');
    expect(again.body.replies).toHaveLength(1);
    expect(again.body.replies[0]?.text).toBe(FAKE_REPLY);
  });

  test('a session removed, or never there: no replies and gone, an answer and not a 404', async () => {
    // A page that shows a session asks once more as the news of its removal comes in.
    const cwd = join(box.work, 'replies-gone');
    mkdirSync(cwd, { recursive: true });
    const session = await call('create', { cwd, title: 'Gone' });
    expect((await replies(session.id)).body.gone).toBeUndefined();
    await call('remove', { id: session.id });
    const gone = { claudeSessionId: null, replies: [], more: false, gone: true };
    expect(await replies(session.id)).toEqual({ status: 200, body: { id: session.id, ...gone } });
    expect(await replies('no-such-session')).toEqual({
      status: 200,
      body: { id: 'no-such-session', ...gone },
    });
  });
});
