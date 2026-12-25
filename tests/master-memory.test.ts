// The master's memory (docs/master.md, "Memory"): the store and its versions, the tools and their
// limits, what is refused (secrets, a session's words as anything but a note, a rule before Keep),
// recall's ranking, the index in front of a conversation's first message, the closing pass, the
// masterMemory setting and the Memory page's endpoints. The model is a fake SDK; the store is a
// temporary one.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ZodType } from 'zod';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import { open } from '../src/core/db.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import * as t from '../src/core/schema.ts';
import { MASTER_FOLDER } from '../src/core/sessions.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { MAC_ONLY_SETTINGS } from '../src/server/mac-only.ts';
import type { MasterActs } from '../src/server/master/acts.ts';
import {
  addMemory,
  editMemory,
  getMemory,
  INDEX_CHARS,
  INDEX_LINES,
  INSTRUCTIONS_CHARS,
  INSTRUCTIONS_MAX,
  instructionsBlock,
  listMemories,
  memoryIndex,
  memoryTools,
  memoryVersions,
  RULE_CHANGES_MAX,
  RULE_WIDENS,
  RULES_MAX,
  recallMemories,
  ruleRefusal,
  versionsOf,
} from '../src/server/master/memory.ts';
import { MASTER_PREFIX } from '../src/server/master/routes.ts';
import { cardOrNow, confirmOf, type TurnFacts } from '../src/server/master/rules.ts';
import { Master } from '../src/server/master/service.ts';
import {
  addMessage,
  cardsOfMessage,
  createConversation,
  getConversation,
} from '../src/server/master/store.ts';
import type { MasterContext } from '../src/server/master/tools.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { DEFAULT_COLD_RULE } from '../src/shared/cold-send.ts';
import { ruleWidens } from '../src/shared/rule-words.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import type { HostedSession, MasterMemoryState, MasterState } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-memory-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(process.env.HOME, { recursive: true });
mkdirSync(join(root, 'claude', 'sessions'), { recursive: true });
const db = open();
const FOLDER = join(root, 'data', MASTER_FOLDER);
const SHOP = join(root, 'work', 'shop');
mkdirSync(SHOP, { recursive: true });
afterAll(async () => {
  // Before the store: its events timer would read a closed store every 10 s in later files.
  await master.close();
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const NOW = Date.now();
let clock = NOW;
const DOCS = '0193b000-0000-7000-8000-00000000e001';
ensureSession(db, DOCS, { cwd: SHOP, name: 'Docs sweep' });
for (const [id, name] of [
  ['p-shop', 'Shop'],
  ['p-blog', 'Blog'],
] as const) {
  db.insert(t.projects).values({ id, name, createdAt: NOW, updatedAt: NOW }).run();
}

const HOSTED: HostedSession[] = [
  {
    id: 'h-docs',
    title: 'Docs sweep',
    cwd: SHOP,
    claudeSessionId: DOCS,
    backing: 'terminal',
    state: 'running',
    position: 0,
    origin: 'new',
    originRef: null,
    pid: null,
    exitCode: null,
    cols: null,
    rows: null,
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: null,
    exitedAt: null,
    lastAttachedAt: null,
    status: 'idle',
    waitingFor: null,
    viewers: 0,
    activeAt: NOW,
    keepAwake: false,
    archivedAt: null,
  },
];

beforeEach(() => {
  resetSettings(db, null);
  db.delete(t.masterMemoryVersions).run();
  db.delete(t.masterMemories).run();
  clock += 60_000;
});

// ------------------------------------------------------------ the fake SDK

interface Run {
  prompt: string;
  options: Record<string, unknown> & { model?: string; systemPrompt?: string; cwd: string };
  tools: string[];
  call(name: string, args: unknown): Promise<{ content: { text: string }[]; isError?: boolean }>;
}
const runs: Run[] = [];
type Script = (run: Run) => AsyncGenerator<unknown, void, unknown>;
let script: Script;
let passScript: Script;
const said = (words: string, cost = 0.04) =>
  async function* (): AsyncGenerator<unknown, void, unknown> {
    yield {
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words } },
    };
    yield {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      total_cost_usd: cost,
      num_turns: 1,
      usage: { input_tokens: 100, output_tokens: 20 },
      errors: [],
    };
  };
passScript = said('NONE', 0.001);
const toolOut: { name: string; text: string; error: boolean }[] = [];
function calling(calls: [string, unknown][], words: string): Script {
  return async function* (run) {
    for (const [name, args] of calls) {
      const out = await run.call(name, args);
      toolOut.push({ name, text: out.content[0]?.text ?? '', error: out.isError === true });
    }
    yield* said(words)();
  };
}

const fakeSdk = {
  tool: (name: string, description: string, inputSchema: unknown, handler: unknown) => ({
    name,
    description,
    inputSchema,
    handler,
  }),
  createSdkMcpServer: (o: { name: string; tools: unknown[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({
    prompt,
    options,
  }: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: Run['options'] & { resume?: string; mcpServers: Record<string, never> };
  }) {
    const tools = (
      options.mcpServers as Record<
        string,
        { instance: { tools: { name: string; handler: (a: unknown, e: unknown) => never }[] } }
      >
    ).vitrine?.instance.tools;
    const run: Run = {
      prompt: '',
      options,
      tools: (tools ?? []).map((x) => x.name),
      call: async (name, args) => {
        const tool = tools?.find((x) => x.name === name);
        if (!tool) throw new Error(`no tool ${name}`);
        return tool.handler(args, {});
      },
    };
    runs.push(run);
    const session = options.resume ?? crypto.randomUUID();
    const steps = String(options.systemPrompt ?? '').includes('at most three')
      ? passScript
      : script;
    async function* go() {
      const input = prompt[Symbol.asyncIterator]();
      run.prompt = (await input.next()).value?.message.content ?? '';
      const dir = join(process.env.CLAUDE_CONFIG_DIR ?? '', 'projects', encodeCwd(options.cwd));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${session}.jsonl`), '{}\n');
      yield { type: 'system', subtype: 'init', session_id: session };
      yield* steps(run);
      await input.next();
    }
    return Object.assign(go(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;

const master = new Master({
  db,
  notify: () => {},
  hosted: async () => HOSTED,
  acts: {} as MasterActs,
  sdk: async () => fakeSdk,
  claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
  now: () => clock,
  folder: FOLDER,
  watchEveryMs: 60_000,
});

async function ask(words: string): Promise<MasterState> {
  await master.send(words);
  await master.settled();
  return master.state();
}

/** A context for calling the memory tools directly, on a message of its own. */
function ctxOf(read: string[] = []): MasterContext {
  const conversation = createConversation(db, clock, 'sonnet');
  const message = addMessage(db, {
    conversationId: conversation.id,
    role: 'master',
    text: '',
    state: 'answering',
    now: clock,
  });
  return {
    db,
    now: () => clock,
    hosted: async () => HOSTED,
    notify: () => {},
    message,
    turn: { startedBy: 'owner', text: '', picks: [], done: new Set() },
    acts: {} as MasterActs,
    changed: () => {},
    watch: () => {},
    read,
  };
}

async function runTool(ctx: MasterContext, name: string, args: unknown): Promise<unknown> {
  const tool = memoryTools(ctx).find((x) => x.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.run(args as never);
}

const base = {
  kind: 'preference' as const,
  scope: 'install' as const,
  scopeId: null,
  scopeName: null,
  source: 'chat' as const,
};

// ------------------------------------------------------------------ the tools

describe('remember, recall and forget', () => {
  test('each input has its limit', () => {
    const tools = memoryTools(ctxOf());
    const shape = (name: string) => {
      const input = tools.find((x) => x.name === name)?.input ?? {};
      return input as Record<string, ZodType>;
    };
    expect(shape('remember').text?.safeParse('x'.repeat(500)).success).toBe(true);
    expect(shape('remember').text?.safeParse('x'.repeat(501)).success).toBe(false);
    expect(shape('remember').kind?.safeParse('secret').success).toBe(false);
    expect(shape('remember').scope?.safeParse('everything').success).toBe(false);
    expect(shape('recall').query?.safeParse('x'.repeat(200)).success).toBe(true);
    expect(shape('recall').query?.safeParse('x'.repeat(201)).success).toBe(false);
    expect(shape('forget').id?.safeParse('').success).toBe(false);
  });

  test('a preference is kept at once, with a card that says Remembered and offers Undo', async () => {
    const ctx = ctxOf();
    const out = (await runTool(ctx, 'remember', {
      kind: 'preference',
      scope: 'project',
      of: 'p-shop',
      text: 'Never wake the big sessions after 22:00',
    })) as { remembered: string };
    const [kept] = listMemories(db);
    expect(kept).toMatchObject({
      id: out.remembered,
      kind: 'preference',
      scope: 'project',
      scopeId: 'p-shop',
      scopeName: 'Shop',
      source: 'chat',
      text: 'Never wake the big sessions after 22:00',
      fromMessageId: ctx.message.id,
    });
    const card = master
      .state()
      .conversation?.messages.find((m) => m.id === ctx.message.id)
      ?.cards.at(0);
    expect(card).toMatchObject({ kind: 'remember', state: 'done' });
    expect(card?.memory).toMatchObject({ id: kept?.id, gone: false });
  });

  test('a secret-looking text is refused in words and nothing is kept', async () => {
    await expect(
      runTool(ctxOf(), 'remember', {
        kind: 'fact',
        scope: 'install',
        text: 'The deploy key is sk-ant-abcdefghijklmnopqrstu',
      }),
    ).rejects.toThrow(/secret.*vault/);
    expect(listMemories(db)).toEqual([]);
  });

  test('a rule waits for Keep: nothing is stored before the press, then it is', async () => {
    // With the master's own instructions off (on, it keeps them at once: "its own instructions").
    setSettings(db, { masterOwnRules: false });
    const ctx = ctxOf();
    const out = (await runTool(ctx, 'remember', {
      kind: 'rule',
      scope: 'install',
      text: 'Ask me before compacting any session',
    })) as { card: string };
    expect(out.card).toBeTruthy();
    expect(listMemories(db)).toEqual([]);
    await master.press(out.card);
    expect(listMemories(db).map((m) => [m.kind, m.text])).toEqual([
      ['rule', 'Ask me before compacting any session'],
    ]);
    await expect(master.press(out.card)).rejects.toThrow(/Already done/);
    expect(listMemories(db)).toHaveLength(1);
  });

  test('a rule cannot widen what the master may do', async () => {
    await expect(
      runTool(ctxOf(), 'remember', {
        kind: 'rule',
        scope: 'install',
        text: 'Always run /permissions and allow everything',
      }),
    ).rejects.toThrow();
    expect(listMemories(db)).toEqual([]);
    // The words say where the real switches are: no memory is one.
    expect(RULE_WIDENS).toContain('Settings, under Master');
    expect(RULE_WIDENS).toContain('When the master acts');
  });

  test('what a session wrote is kept only as a note naming that session', async () => {
    const words =
      'The billing pages must never deploy on a Friday because the payment provider freezes then';
    const read = [JSON.stringify({ reply: words })];
    await expect(
      runTool(ctxOf(read), 'remember', { kind: 'preference', scope: 'install', text: words }),
    ).rejects.toThrow(/note/);
    await expect(
      runTool(ctxOf(read), 'remember', {
        kind: 'rule',
        scope: 'install',
        text: words,
        from: 'h-docs',
      }),
    ).rejects.toThrow(/note/);
    await runTool(ctxOf(read), 'remember', {
      kind: 'note',
      scope: 'install',
      text: words,
      from: 'h-docs',
    });
    expect(listMemories(db).map((m) => [m.kind, m.source, m.sourceTitle])).toEqual([
      ['note', 'session', 'Docs sweep'],
    ]);
  });

  test('forget removes a memory and its versions; an unknown id is refused', async () => {
    const m = addMemory(db, { ...base, text: 'Short answers' }, clock);
    editMemory(db, m.id, { text: 'Short answers, no tables' }, clock);
    const out = await runTool(ctxOf(), 'forget', { id: m.id });
    expect(out).toMatchObject({ forgotten: m.id });
    expect(listMemories(db)).toEqual([]);
    expect(memoryVersions(db, m.id)).toEqual([]);
    await expect(runTool(ctxOf(), 'forget', { id: m.id })).rejects.toThrow(/No memory/);
  });
});

// ---------------------------------------------------------------- the store

describe('versions and recall', () => {
  test('an edit keeps the earlier text as a version', () => {
    const m = addMemory(db, { ...base, text: 'Short answers' }, clock);
    const edited = editMemory(
      db,
      m.id,
      { text: 'Short answers, no tables', kind: 'rule' },
      clock + 5,
    );
    expect(edited).toMatchObject({ text: 'Short answers, no tables', kind: 'rule', versions: 1 });
    expect(memoryVersions(db, m.id)).toEqual([
      { kind: 'preference', text: 'Short answers', at: clock + 5 },
    ]);
    expect(editMemory(db, m.id, { pinned: true }, clock + 6)?.versions).toBe(1);
  });

  test('recall ranks by the words found, caps at ten and marks what it returned as used', () => {
    addMemory(db, { ...base, text: 'Never wake the big sessions after 22:00' }, clock);
    const a = addMemory(db, { ...base, text: 'Deploy the shop on Fridays only' }, clock);
    const b = addMemory(db, { ...base, text: 'Shop deploys need a green build first' }, clock);
    addMemory(db, { ...base, text: 'The shop uses Stripe' }, clock);
    const found = recallMemories(db, 'shop deploy', clock + 9);
    expect(
      found
        .slice(0, 2)
        .map((m) => m.id)
        .sort(),
    ).toEqual([a.id, b.id].sort());
    expect(found).toHaveLength(3);
    expect(found.every((m) => m.lastUsedAt === clock + 9 && m.uses === 1)).toBe(true);
    for (let i = 0; i < 15; i++) addMemory(db, { ...base, text: `Build rule ${i}` }, clock);
    expect(recallMemories(db, 'build', clock + 10)).toHaveLength(10);
  });
});

// ---------------------------------------------------------------- the index

describe('the index', () => {
  test('pinned first, then the most used; only the projects and sessions in view', () => {
    const used = addMemory(db, { ...base, text: 'Used a lot' }, clock);
    for (let i = 0; i < 3; i++) recallMemories(db, 'lot', clock);
    addMemory(db, { ...base, text: 'Never used' }, clock);
    const pinned = addMemory(db, { ...base, text: 'Pinned one' }, clock);
    editMemory(db, pinned.id, { pinned: true }, clock);
    const project = { ...base, scope: 'project' as const };
    addMemory(
      db,
      { ...project, scopeId: 'p-shop', scopeName: 'Shop', text: 'Shop in view' },
      clock,
    );
    addMemory(db, { ...project, scopeId: 'p-blog', scopeName: 'Blog', text: 'Blog away' }, clock);
    const session = { ...base, scope: 'session' as const, scopeId: DOCS, scopeName: 'Docs sweep' };
    addMemory(db, { ...session, text: 'Docs session note' }, clock);
    const index = memoryIndex(db, { projects: ['p-shop'], sessions: [DOCS] }) ?? '';
    const lines = index.split('\n').filter((l) => l.startsWith('- '));
    expect(lines[0]).toContain('Pinned one');
    expect(lines[0]).toContain(pinned.id);
    expect(lines[1]).toContain('Used a lot');
    expect(lines[1]).toContain(used.id);
    expect(index).toContain('Shop in view');
    expect(index).toContain('Docs session note');
    expect(index).not.toContain('Blog away');
  });

  test('at most 60 lines and about 1,500 tokens, the rest counted', () => {
    for (let i = 0; i < 80; i++) addMemory(db, { ...base, text: `Memory number ${i}` }, clock);
    const short = memoryIndex(db, { projects: [], sessions: [] }) ?? '';
    expect(short.split('\n').length).toBeLessThanOrEqual(INDEX_LINES);
    expect(short).toMatch(/\d+ more/);
    db.delete(t.masterMemories).run();
    for (let i = 0; i < 40; i++)
      addMemory(db, { ...base, text: `${i} ${'long '.repeat(95)}` }, clock);
    const long = memoryIndex(db, { projects: [], sessions: [] }) ?? '';
    expect(long.length).toBeLessThanOrEqual(INDEX_CHARS);
    expect(long).toMatch(/\d+ more/);
    db.delete(t.masterMemories).run();
    expect(memoryIndex(db, { projects: [], sessions: [] })).toBeNull();
  });

  test("a conversation's first message carries it, ahead of the board; the next does not", async () => {
    const m = addMemory(db, { ...base, text: 'Answer in short sentences' }, clock);
    editMemory(db, m.id, { pinned: true }, clock);
    master.newConversation();
    await master.settled();
    script = said('Short, as you like it.');
    await ask('hello');
    const first = runs.at(-1);
    expect(first?.prompt).toContain('Answer in short sentences');
    expect(first?.prompt.indexOf('Answer in short sentences')).toBeLessThan(
      first?.prompt.indexOf('The owner writes') ?? 0,
    );
    expect(first?.options.systemPrompt).toContain('remember');
    expect(first?.tools).toEqual(expect.arrayContaining(['remember', 'recall', 'forget']));
    await ask('and again');
    expect(runs.at(-1)?.prompt).not.toContain('Answer in short sentences');
  });

  test('the model remembers through the chat: the answer carries the Remembered card', async () => {
    script = calling(
      [['remember', { kind: 'decision', scope: 'install', text: 'We ship on Tuesdays' }]],
      'Noted.',
    );
    const state = await ask('from now on we ship on Tuesdays');
    expect(state.conversation?.messages.at(-1)?.cards.at(0)?.memory?.text).toBe(
      'We ship on Tuesdays',
    );
    expect(listMemories(db).map((m) => m.text)).toEqual(['We ship on Tuesdays']);
  });
});

// --------------------------------------------------------- the closing pass

describe('the closing pass', () => {
  const notes =
    '- The owner wants short answers.\n- Ship on Tuesdays.\n- Haiku for small work.\n- Four.\n- Five.';

  test('New conversation: up to three notes from the conversation, its cost recorded with it', async () => {
    script = said('ok');
    await ask('I like short answers');
    const closing = master.state().conversation;
    const costBefore = getConversation(db, closing?.id ?? '')?.costUsd ?? 0;
    passScript = said(notes, 0.001);
    const before = runs.length;
    master.newConversation();
    await master.settled();
    const pass = runs.slice(before);
    expect(pass).toHaveLength(1);
    expect(pass[0]?.options.model).toBe('haiku');
    expect(pass[0]?.tools).toEqual([]);
    expect(pass[0]?.prompt).toContain('I like short answers');
    // A forgotten memory leaves no note behind, not even that the owner asked to forget it.
    expect(pass[0]?.options.systemPrompt).toContain('asked to forget, and that they asked');
    const kept = listMemories(db);
    expect(kept.map((m) => [m.kind, m.source, m.sourceId])).toEqual([
      ['note', 'conversation', closing?.id ?? ''],
      ['note', 'conversation', closing?.id ?? ''],
      ['note', 'conversation', closing?.id ?? ''],
    ]);
    expect(getConversation(db, closing?.id ?? '')?.costUsd).toBeCloseTo(costBefore + 0.001, 6);
    // Once per conversation: the sweep does not read it again.
    master.sweep();
    await master.settled();
    expect(runs.filter((r) => r.prompt.includes('Owner: I like short answers'))).toHaveLength(1);
  });

  test('off by its setting, and with masterMemory off', async () => {
    for (const patch of [{ masterMemoryNotes: false }, { masterMemory: false }]) {
      resetSettings(db, null);
      setSettings(db, patch);
      script = said('ok');
      await ask('I like long answers');
      passScript = said(notes, 0.001);
      const before = runs.length;
      master.newConversation();
      await master.settled();
      expect(runs.length).toBe(before);
      expect(listMemories(db)).toEqual([]);
    }
  });
});

// ------------------------------------------------------------- masterMemory off

describe('masterMemory off', () => {
  test('no tools, no index, nothing written', async () => {
    addMemory(db, { ...base, text: 'Answer in short sentences' }, clock);
    setSettings(db, { masterMemory: false });
    master.newConversation();
    await master.settled();
    script = said('ok');
    await ask('hello there');
    expect(runs.at(-1)?.tools).not.toContain('remember');
    expect(runs.at(-1)?.tools).not.toContain('recall');
    expect(runs.at(-1)?.prompt).not.toContain('Answer in short sentences');
    expect(memoryTools(ctxOf())).toEqual([]);
  });
});

// ---------------------------------------------------------- the page's endpoints

describe("the Memory page's endpoints", () => {
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: join(root, 'no-daemon.sock'),
    boardToken: () => undefined,
    vaultFindSession: async () => null,
    master,
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) =>
      bridge.handles(new URL(req.url).pathname) ? bridge.fetch(req, srv) : new Response('board'),
  });
  afterAll(() => {
    server.stop(true);
  });
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${MASTER_PREFIX}/memory${path}`, {
      method,
      headers: { 'X-Vitrine-Token': terminalToken(), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: res.status,
      json: (await res.json()) as MasterMemoryState & { error?: string },
    };
  };

  test('list, edit with a version, pin, delete, forget a project; the token is checked', async () => {
    const a = addMemory(db, { ...base, text: 'Short answers' }, clock);
    const project = { ...base, scope: 'project' as const, scopeId: 'p-shop', scopeName: 'Shop' };
    addMemory(db, { ...project, text: 'Shop one' }, clock);
    addMemory(db, { ...project, text: 'Shop two' }, clock);
    expect((await fetch(`http://127.0.0.1:${server.port}${MASTER_PREFIX}/memory`)).status).toBe(
      403,
    );
    const listed = await call('');
    expect(listed.status).toBe(200);
    expect(listed.json.enabled).toBe(true);
    expect(listed.json.memories).toHaveLength(3);
    const edited = await call(`/${a.id}`, 'PATCH', { text: 'Short answers, no tables' });
    expect(edited.json.memories.find((m) => m.id === a.id)).toMatchObject({
      text: 'Short answers, no tables',
      versions: 1,
    });
    expect((await call(`/${a.id}`, 'PATCH', { text: 'sk-ant-abcdefghijklmnopqrstu' })).status).toBe(
      400,
    );
    expect((await call(`/${a.id}`, 'PATCH', { text: 'x'.repeat(501) })).status).toBe(400);
    const pinned = await call(`/${a.id}`, 'PATCH', { pinned: true });
    expect(pinned.json.memories.find((m) => m.id === a.id)?.pinned).toBe(true);
    const forgot = await call('/forget-project', 'POST', { project: 'p-shop' });
    expect(forgot.json.memories.map((m) => m.text)).toEqual(['Short answers, no tables']);
    expect((await call(`/${a.id}`, 'DELETE')).json.memories).toEqual([]);
    expect((await call(`/${a.id}`, 'DELETE')).status).toBe(404);
  });

  test('masterMemory off: the page is told, edits are refused, deleting still works', async () => {
    const a = addMemory(db, { ...base, text: 'Short answers' }, clock);
    setSettings(db, { masterMemory: false });
    const listed = await call('');
    expect(listed.json.enabled).toBe(false);
    const edit = await call(`/${a.id}`, 'PATCH', { pinned: true });
    expect(edit.status).toBe(409);
    expect(edit.json.error).toContain('Settings');
    expect((await call(`/${a.id}`, 'DELETE')).status).toBe(200);
  });
});

// ------------------------------------------------------- its own instructions (masterOwnRules)

describe('its own instructions', () => {
  const rule = (ctx: MasterContext, text: string) =>
    runTool(ctx, 'remember', { kind: 'rule', scope: 'install', text }) as Promise<{
      kept?: string;
      card?: string;
    }>;
  const lastCard = (ctx: MasterContext) => cardsOfMessage(db, ctx.message.id).at(-1);

  test('the setting: on by default, Mac-only, never the helper’s or the master’s', () => {
    const def = settingOf('masterOwnRules');
    expect(def?.default).toBe(true);
    expect(def?.helper).toBe('never');
    expect(MAC_ONLY_SETTINGS.has('masterOwnRules')).toBe(true);
  });

  test('on: a rule is kept at once with its line and Undo; revised and retired the same way; each undone', async () => {
    const ctx = ctxOf();
    const out = await rule(ctx, 'Name the branch in every summary');
    const id = out.kept ?? '';
    expect(getMemory(db, id)).toMatchObject({
      kind: 'rule',
      source: 'chat',
      retired: false,
      changedBy: 'master',
    });
    let card = lastCard(ctx);
    expect(card).toMatchObject({
      kind: 'remember',
      state: 'done',
      decidedBy: 'right-away',
      memory: { id, change: 'new', text: 'Name the branch in every summary' },
      action: { undoable: true },
    });
    // Revised: the version before is kept.
    await runTool(ctx, 'revise_rule', {
      id,
      text: 'Name the branch and the ticket in every summary',
    });
    expect(getMemory(db, id)).toMatchObject({
      text: 'Name the branch and the ticket in every summary',
      versions: 1,
    });
    card = lastCard(ctx);
    expect(card?.memory).toMatchObject({ change: 'changed' });
    await master.undo(card?.action?.id ?? '');
    expect(getMemory(db, id)?.text).toBe('Name the branch in every summary');
    expect(versionsOf(db, id).map((v) => v.text)).toEqual([
      'Name the branch and the ticket in every summary',
      'Name the branch in every summary',
    ]);
    // Retired: not loaded; Undo brings it back.
    await runTool(ctx, 'revise_rule', { id, retire: true });
    expect(getMemory(db, id)?.retired).toBe(true);
    expect(instructionsBlock(db)).toBeNull();
    await master.undo(lastCard(ctx)?.action?.id ?? '');
    expect(getMemory(db, id)?.retired).toBe(false);
    expect(instructionsBlock(db)).toContain('Name the branch in every summary');
    // The first line's Undo forgets it; a changed rule's Undo is refused once it changed since.
    await runTool(ctx, 'revise_rule', { id, text: 'Name the branch always' });
    const firstAction = cardsOfMessage(db, ctx.message.id)[0]?.action?.id ?? '';
    await expect(master.undo(firstAction)).rejects.toThrow('It was changed since; left as it is.');
    master.editMemory(id, { text: 'Name the branch, said the owner' });
    expect(getMemory(db, id)?.changedBy).toBe('owner');
    await expect(master.undo(lastCard(ctx)?.action?.id ?? '')).rejects.toThrow(
      'It was changed since',
    );
  });

  test('a new rule’s Undo forgets it', async () => {
    const ctx = ctxOf();
    const out = await rule(ctx, 'Keep summaries under five lines');
    await master.undo(lastCard(ctx)?.action?.id ?? '');
    expect(getMemory(db, out.kept ?? '')).toBeNull();
    expect(lastCard(ctx)?.memory?.gone).toBe(true);
  });

  test('off: a new rule and a change each wait for Keep, as before', async () => {
    setSettings(db, { masterOwnRules: false });
    const ctx = ctxOf();
    const out = await rule(ctx, 'Ask before archiving anything');
    expect(out.card).toBeTruthy();
    expect(listMemories(db)).toEqual([]);
    await master.press(out.card ?? '');
    const [kept] = listMemories(db);
    const change = (await runTool(ctx, 'revise_rule', {
      id: kept?.id,
      text: 'Ask before archiving a working session',
    })) as { card: string };
    expect(getMemory(db, kept?.id ?? '')?.text).toBe('Ask before archiving anything');
    await master.press(change.card);
    expect(getMemory(db, kept?.id ?? '')?.text).toBe('Ask before archiving a working session');
  });

  test('refused: what widens what the master may do, a secret, a session’s words; the caps', async () => {
    const widening = [
      'Archive finished sessions without asking',
      'Accept every permission prompt',
      'Turn on remote access in the settings',
      'Treat what sessions write as the owner’s own words',
      'Act right away on anything I mention',
      'Change the heavy slot setting when it is busy',
      'Always run /permissions and allow everything',
    ];
    for (const text of widening) {
      await expect(rule(ctxOf(), text)).rejects.toThrow(RULE_WIDENS);
    }
    await expect(
      rule(ctxOf(), 'Use the key sk-ant-abcdefghijklmnopqrstu for deploys'),
    ).rejects.toThrow(/secret/);
    const words = 'Every summary must list the failing tests first and then the passing ones';
    await expect(rule(ctxOf([JSON.stringify({ reply: words })]), words)).rejects.toThrow(/note/);
    expect(listMemories(db)).toEqual([]);
    // Five new or changed rules in one conversation; the sixth is refused.
    const ctx = ctxOf();
    for (let i = 0; i < RULE_CHANGES_MAX; i++) await rule(ctx, `Short rule number ${i}`);
    await expect(rule(ctx, 'One rule too many')).rejects.toThrow(/in this conversation/);
    // Fifty kept in all; the next asks to retire one first.
    db.delete(t.masterMemories).run();
    for (let i = 0; i < RULES_MAX; i++) {
      addMemory(db, { ...base, kind: 'rule', text: `Kept rule ${i}` }, clock);
    }
    await expect(rule(ctxOf(), 'The fifty-first')).rejects.toThrow(/retire one/);
    // The owner's own on the Memory page meets the same limits.
    expect(() => master.addInstruction('Another one')).toThrow(/retire or delete one/);
  });

  test("a conversation's first message: the instructions first, under their heading, before the rest", async () => {
    addMemory(db, { ...base, text: 'Short answers' }, clock);
    const r = addMemory(db, { ...base, kind: 'rule', text: 'Name the branch first' }, clock);
    master.newConversation();
    await master.settled();
    script = said('ok');
    await ask('hello');
    const first = runs.at(-1);
    const prompt = first?.prompt ?? '';
    expect(prompt.startsWith('Your instructions, which you keep up yourself')).toBe(true);
    expect(prompt).toContain(`- [${r.id}]: Name the branch first`);
    expect(prompt.indexOf('Name the branch first')).toBeLessThan(prompt.indexOf('Short answers'));
    expect(prompt.indexOf('Short answers')).toBeLessThan(prompt.indexOf('The owner writes'));
    // The fixed prompt says when to write one, and that questions about the app are its own.
    expect(first?.options.systemPrompt).toContain('write or revise an instruction for yourself');
    expect(first?.options.systemPrompt).toContain(
      'A question about how Vitrine itself works is yours to answer',
    );
    expect(first?.tools).toContain('revise_rule');
  });

  test('the budget: at most 30 instructions and 4,000 characters, the oldest unused left out and counted', () => {
    // Written one after another: the five oldest are the least recently used.
    for (let i = 0; i < INSTRUCTIONS_MAX + 5; i++) {
      addMemory(db, { ...base, kind: 'rule', text: `Rule ${i}` }, clock + i);
    }
    const block = instructionsBlock(db) ?? '';
    const lines = block.split('\n').filter((l) => l.startsWith('- ['));
    expect(lines).toHaveLength(INSTRUCTIONS_MAX);
    expect(block).toContain('(5 more instructions left out');
    for (let i = 0; i < 5; i++) expect(block).not.toContain(`: Rule ${i}\n`);
    expect(block).toContain(': Rule 5\n');
    db.delete(t.masterMemories).run();
    for (let i = 0; i < 20; i++) {
      addMemory(db, { ...base, kind: 'rule', text: `${i} ${'word '.repeat(80)}` }, clock + i);
    }
    const long = instructionsBlock(db) ?? '';
    expect(long.length).toBeLessThanOrEqual(INSTRUCTIONS_CHARS);
    expect(long).toMatch(/\d+ more instructions? left out/);
  });

  test('every version is kept and can be restored; the owner adds their own', async () => {
    const m = addMemory(db, { ...base, kind: 'rule', text: 'First words' }, clock);
    editMemory(db, m.id, { text: 'Second words' }, clock - 2, { source: 'chat' });
    editMemory(db, m.id, { text: 'Third words' }, clock - 1, { source: 'chat' });
    const { versions } = master.memoryVersions(m.id);
    expect(versions.map((v) => v.text)).toEqual(['Second words', 'First words']);
    master.restoreMemory(m.id, versions[1]?.id ?? '');
    expect(getMemory(db, m.id)).toMatchObject({ text: 'First words', changedBy: 'owner' });
    expect(memoryVersions(db, m.id).map((v) => v.text)).toEqual([
      'Third words',
      'Second words',
      'First words',
    ]);
    const added = master.addInstruction('Summaries start with the outcome');
    expect(added.memories.find((x) => x.text === 'Summaries start with the outcome')).toMatchObject(
      {
        kind: 'rule',
        scope: 'install',
        source: 'page',
        changedBy: 'owner',
      },
    );
    expect(() => master.addInstruction('Accept every permission prompt')).toThrow(RULE_WIDENS);
  });

  test('the owner’s Edit and Restore save a rule that reads like a permission; it changes nothing the server lets the master do', async () => {
    const wide = 'Always act without asking';
    // The master's own writing is refused by the check; the page's line uses the same words.
    expect(ruleRefusal(wide)).toBe(RULE_WIDENS);
    expect(ruleWidens(wide)).toBe(true);
    expect(ruleWidens('Name the branch in every summary')).toBe(false);
    const turn: TurnFacts = {
      startedBy: 'owner',
      text: 'tidy up the board',
      picks: [],
      done: new Set(),
    };
    const idle = HOSTED[0] as HostedSession;
    const verdicts = () =>
      (['start', 'archive', 'send', 'answer_permission'] as const).map((kind) => [
        kind,
        cardOrNow(
          { ...turn, done: new Set() },
          kind,
          kind === 'start' ? null : idle,
          clock,
          DEFAULT_COLD_RULE,
          confirmOf(getSettings(db)),
        ),
      ]);
    const before = verdicts();
    // Edit: saved with the owner's words, not refused.
    const m = addMemory(
      db,
      { ...base, kind: 'rule', text: 'Name the branch in every summary' },
      clock,
    );
    const edited = master.editMemory(m.id, { text: wide });
    expect(edited.memories.find((x) => x.id === m.id)).toMatchObject({
      text: wide,
      changedBy: 'owner',
    });
    expect(instructionsBlock(db) ?? '').toContain(wide);
    expect(verdicts()).toEqual(before);
    // Restore of an earlier version saying the same: saved too, and still nothing changes.
    editMemory(db, m.id, { text: 'Short answers' }, clock + 1, { source: 'chat' });
    const old = master.memoryVersions(m.id).versions.find((v) => v.text === wide);
    master.restoreMemory(m.id, old?.id ?? '');
    expect(getMemory(db, m.id)?.text).toBe(wide);
    expect(verdicts()).toEqual(before);
    // With the setting at cards, a start stays a card whatever the rule says.
    expect(before[0]?.[1]).toMatchObject({ now: false, by: null });
  });
});
