// `vitrine mcp` (src/cli/mcp.ts): the ask_owner tool over MCP's stdio transport. In process
// against a temporary store: the tool and its limits, the session taken from the environment and
// never from the input, an answer within the wait returned and carried by no prompt, the
// recorded result when none comes and a later answer by the usual way, progress notifications,
// cancellation; and once as the real command, started as Claude Code starts it.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { ASK_DESCRIPTION, serveMcp } from '../src/cli/mcp.ts';
import { giveAnswer, takeForPrompt } from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { listRecords } from '../src/core/records.ts';
import type { QuestionRecord } from '../src/shared/types.ts';
import { MAIN } from './run-cli.ts';

setDefaultTimeout(30_000);
const HOME = mkdtempSync(join(tmpdir(), 'vitrine-mcp-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const FOLDER = join(HOME, 'shop');
let db: Db;

beforeAll(() => {
  mkdirSync(FOLDER, { recursive: true });
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

// biome-ignore lint/suspicious/noExplicitAny: JSON-RPC messages, read loosely
type Message = Record<string, any>;

/** A server in this process, as one session: send a message, read what came back. */
function server(sessionId: string | undefined, opts: { waitSeconds?: number } = {}) {
  const input = new PassThrough();
  const out: Message[] = [];
  const done = serveMcp({
    input,
    write: (line) => out.push(JSON.parse(line)),
    sessionId,
    cwd: FOLDER,
    waitSeconds: opts.waitSeconds ?? 5,
    progressMs: 40,
    pollMs: 20,
  });
  let next = 1;
  const send = (message: Message) =>
    input.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const request = async (method: string, params: Message = {}): Promise<Message> => {
    const id = next++;
    send({ id, method, params });
    for (let i = 0; i < 600; i++) {
      const found = out.find((m) => m.id === id);
      if (found) return found;
      await Bun.sleep(10);
    }
    throw new Error(`no answer to ${method}`);
  };
  const ask = (args: unknown, meta?: Message) =>
    request('tools/call', { name: 'ask_owner', arguments: args, ...(meta ? { _meta: meta } : {}) });
  return {
    out,
    send,
    request,
    ask,
    close: () => {
      input.end();
      return done;
    },
    nextId: () => next,
  };
}

const textOf = (m: Message): string => m.result?.content?.[0]?.text ?? '';
const questionsOf = (sid: string) =>
  listRecords(db, sid).filter((r): r is QuestionRecord => r.kind === 'question');
async function whenAsked(sid: string, text: string): Promise<QuestionRecord> {
  for (let i = 0; i < 300; i++) {
    const q = questionsOf(sid).find((r) => r.text === text);
    if (q) return q;
    await Bun.sleep(10);
  }
  throw new Error(`never asked: ${text}`);
}

describe('ask_owner', () => {
  test('one tool with a short description and a limited input', async () => {
    const s = server('mcp-a');
    const init = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
    });
    s.send({ method: 'notifications/initialized' });
    const listed = await s.request('tools/list');
    expect(listed.result.tools.map((t: Message) => t.name)).toEqual(['ask_owner']);
    expect(ASK_DESCRIPTION.split(/\s+/).length).toBeLessThanOrEqual(60);
    const schema = listed.result.tools[0].inputSchema;
    expect(schema.properties.questions.maxItems).toBe(4);
    expect(schema.properties.questions.items.additionalProperties).toBe(false);
    expect(schema.properties.questions.items.properties.detail.maxLength).toBe(4000);
    expect((await s.request('no/such')).error.code).toBe(-32601);
    await s.close();
  });

  test('input beyond the limits, or naming a session, is refused and asks nothing', async () => {
    const s = server('mcp-b');
    const q = { question: 'Which?', default: 'the first' };
    const cases: [unknown, RegExp][] = [
      [{ questions: Array(5).fill(q) }, /questions: at most 4/],
      [{ questions: [{ ...q, question: 'x'.repeat(2001) }] }, /question: at most 2000/],
      [{ questions: [{ ...q, session: 'someone-else' }] }, /unknown field session/],
      [{ questions: [q], session_id: 'someone-else' }, /unknown field session_id/],
      [
        { questions: [{ ...q, options: [{ label: 'A', tip: 'x'.repeat(151) }] }] },
        /tip: at most 150/,
      ],
      [{ questions: [{ ...q, attachments: [{ item: 1, path: 'a.png' }] }] }, /exactly one of/],
      [
        { questions: [{ ...q, attachments: [{ path: '/etc/hosts' }] }] },
        /outside the session's folder/,
      ],
      [{ questions: [] }, /at least one/],
    ];
    for (const [args, message] of cases) {
      const answer = await s.ask(args);
      expect(answer.result.isError).toBe(true);
      expect(textOf(answer)).toMatch(message);
    }
    expect(questionsOf('mcp-b')).toEqual([]);
    await s.close();
  });

  test('a process without a session id is refused', async () => {
    const s = server(undefined);
    const answer = await s.ask({ questions: [{ question: 'Which?', default: 'the first' }] });
    expect(answer.result.isError).toBe(true);
    expect(textOf(answer)).toContain('no Claude Code session id');
    await s.close();
  });

  test('answered within the wait: the answer comes back, with progress, and no prompt carries it', async () => {
    const s = server('mcp-c');
    const call = s.ask(
      {
        questions: [
          {
            question: 'Ship today?',
            default: 'ship tomorrow',
            detail: 'The **release** is ready.',
            options: [{ label: 'Today', tip: 'Before 5 pm' }, { label: 'Tomorrow' }],
            attachments: [{ mermaid: 'graph TD; a-->b', title: 'Release' }],
          },
        ],
      },
      { progressToken: 'p1' },
    );
    const q = await whenAsked('mcp-c', 'Ship today?');
    expect(q).toMatchObject({ sessionId: 'mcp-c', detail: 'The **release** is ready.' });
    expect(q.choices?.[0]?.tip).toBe('Before 5 pm');
    await Bun.sleep(150);
    giveAnswer(db, q.id, 'Today', 'now');
    const answer = await call;
    expect(answer.result.isError).toBeUndefined();
    expect(textOf(answer)).toContain('the owner answered: Today');
    const progress = s.out.filter((m) => m.method === 'notifications/progress');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[0].params).toMatchObject({ progressToken: 'p1', total: 5 });
    expect(questionsOf('mcp-c')[0]?.delivery).toMatchObject({ state: 'delivered', wait: 'taken' });
    expect(takeForPrompt(db, 'mcp-c', 'hello')).toBeNull();
    await s.close();
  });

  test('not answered within the wait: the recorded result once, and a later answer goes out as a prompt', async () => {
    const s = server('mcp-d', { waitSeconds: 1 });
    const answer = await s.ask({ questions: [{ question: 'Drop it?', default: 'keep it' }] });
    const q = questionsOf('mcp-d')[0];
    expect(textOf(answer)).toBe(
      `Recorded as q${q?.position}; the owner has not answered yet. Continue with your stated ` +
        'default or end your turn; the answer will arrive as a prompt.',
    );
    expect(s.out.filter((m) => m.id === answer.id)).toHaveLength(1);
    giveAnswer(db, q?.id ?? '', 'Drop it now', 'next');
    expect(takeForPrompt(db, 'mcp-d', 'next prompt')).toContain('Drop it now');
    await s.close();
  });

  test('a cancelled call answers nothing and lets go of its questions', async () => {
    const s = server('mcp-e', { waitSeconds: 20 });
    const id = s.nextId();
    void s.ask({ questions: [{ question: 'Cancel me?', default: 'go on' }] });
    const q = await whenAsked('mcp-e', 'Cancel me?');
    s.send({ method: 'notifications/cancelled', params: { requestId: id } });
    await Bun.sleep(200);
    expect(s.out.find((m) => m.id === id)).toBeUndefined();
    expect(db.sqlite.query('SELECT count(*) AS n FROM question_waits').get()).toEqual({ n: 0 });
    expect(questionsOf('mcp-e')[0]?.id).toBe(q.id);
    await s.close();
  });
});

describe('vitrine mcp, the command', () => {
  test('starts, answers initialize and tools/list on standard output, and stops when its input ends', async () => {
    const proc = Bun.spawn([process.execPath, MAIN, 'mcp'], {
      cwd: FOLDER,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, VITRINE_HOME: HOME, CLAUDE_CODE_SESSION_ID: 'mcp-f' },
    });
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ];
    proc.stdin.write(lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    proc.stdin.end();
    const timer = setTimeout(() => proc.kill(), 15_000);
    const out = await new Response(proc.stdout).text();
    clearTimeout(timer);
    expect(await proc.exited).toBe(0);
    const messages = out
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(messages.map((m) => m.id)).toEqual([1, 2]);
    expect(messages[1].result.tools[0].name).toBe('ask_owner');
  });
});
