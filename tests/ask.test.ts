// Ask (src/server/ask.ts, src/core/asks.ts): the command line a question is run with, its answer
// priced and kept, one at a time per session and two on the machine, its time limit, Stop, and that
// the session asked is not touched: no row of it, no byte of its transcript. A stand-in for claude
// answers; the real one is never started.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASK_LIMIT_MS,
  ASKED_ALREADY,
  ASKED_ELSEWHERE,
  ASKS_KEPT,
  askArgv,
  askSpendToday,
  asksOf,
  beginAsk,
  CUT_OFF,
  coldCostUsd,
  dayReached,
  endAsk,
  NO_COMMAND,
  NO_QUESTION,
  NOT_ASKED,
  noOutcome,
  overBudget,
  readFromCache,
  readOutcome,
  TOO_MANY_ASKS,
  TOOK_TOO_LONG,
} from '../src/core/asks.ts';
import { checkStatement, parseRowsQuery } from '../src/core/data.ts';
import { SqliteData } from '../src/core/data-sqlite.ts';
import { open } from '../src/core/db.ts';
import { hooksOffIn } from '../src/core/hooks-off.ts';
import { createHosted, type HostedRow } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { dbPath } from '../src/core/paths.ts';
import { syncLive } from '../src/core/sessions.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession, getSession } from '../src/core/store.ts';
import {
  ASK_GUARD,
  askGuard,
  guardRefusal,
  guardSettings,
  UNGUARDED,
} from '../src/hooks/ask-guard.ts';
import {
  ASK_NOT_TRUSTED,
  ASK_TRANSCRIPT_GONE,
  hooksAreOff,
  NOTHING_TO_ASK,
  startAsk,
  stopAsks,
} from '../src/server/ask.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { startOptionsRecord } from '../src/shared/start-options.ts';
import type { SessionAsk, SessionAsksResponse } from '../src/shared/types.ts';
import { child, MAIN } from './run-cli.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

// Its real path, as Claude Code records a folder (macOS links its temporary folder).
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-ask-')));
const SET = {
  VITRINE_HOME: join(root, 'data'),
  CLAUDE_CONFIG_DIR: join(root, 'claude'),
  VITRINE_SESSION_CLAUDE: join(root, 'claude-stand-in'),
  ASK_STAND_IN: join(root, 'said'),
};
const before = Object.fromEntries(Object.keys(SET).map((key) => [key, process.env[key]]));
Object.assign(process.env, SET);
const shop = join(root, 'shop');
const transcripts = join(root, 'claude', 'projects', encodeCwd(shop));
const live = join(root, 'claude', 'sessions');
for (const folder of [shop, transcripts, live, SET.ASK_STAND_IN]) {
  mkdirSync(folder, { recursive: true });
}

// Where Claude Code keeps which folders it was told to trust.
const TRUST = join(root, 'claude', '.claude.json');
const trust = (...folders: string[]) =>
  writeFileSync(
    TRUST,
    JSON.stringify({
      projects: Object.fromEntries(folders.map((f) => [f, { hasTrustDialogAccepted: true }])),
    }),
  );

// Saves what it was started with, then answers with answer.json; "slowly" in the question: never;
// "logged out": as a claude without a login ends.
writeFileSync(
  SET.VITRINE_SESSION_CLAUDE,
  `#!/bin/sh
printf '%s\\n' "$@" > "$ASK_STAND_IN/args"
env > "$ASK_STAND_IN/env"
pwd > "$ASK_STAND_IN/cwd"
question=$(cat)
printf '%s' "$question" > "$ASK_STAND_IN/stdin"
case "$question" in
  *slowly*) sleep 600 ;;
  *'logged out'*) echo 'Please run /login' >&2; exit 1 ;;
esac
cat "$ASK_STAND_IN/answer.json"
`,
);
chmodSync(SET.VITRINE_SESSION_CLAUDE, 0o755);
const given = (name: string) => readFileSync(join(SET.ASK_STAND_IN, name), 'utf8');

/** What Claude Code prints for an answer that read the cache: 100,000 tokens of it. */
const ANSWER = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  num_turns: 1,
  result: 'The **discount** line is left.',
  session_id: 'whatever',
  total_cost_usd: 9,
  usage: {
    input_tokens: 10,
    output_tokens: 100,
    cache_read_input_tokens: 100_000,
    cache_creation_input_tokens: 0,
  },
  modelUsage: {
    'claude-opus-5-5': {
      inputTokens: 10,
      outputTokens: 100,
      cacheReadInputTokens: 100_000,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
      costUSD: 9,
    },
  },
};
/** Its price: 10 × $4, 100 × $20 and 100,000 × $0.20, each per million. */
const COST = 0.00004 + 0.002 + 0.02;

const db = open();
const TOKEN = 'ask-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => undefined,
  // This process asks as the owner's page does; owner-only.test.ts asks as a session.
  vaultFindSession: async () => null,
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  websocket: bridge.websocket,
  fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
});

afterEach(() => stopAsks());
afterAll(() => {
  bridge.close();
  server.stop(true);
  daemon.stop();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
const newId = () => `aaaaaaaa-7777-4000-8000-${String(++made).padStart(12, '0')}`;
const fileOf = (sessionId: string) => join(transcripts, `${sessionId}.jsonl`);

/** A conversation of one prompt and its reply, `tokens` in its context, `ago` ms old. */
function converse(sessionId: string, { tokens = 1000, ago = 60_000 } = {}): void {
  const at = Date.now() - ago;
  const base = { isSidechain: false, cwd: shop, sessionId, version: '2.1.330' };
  const lines = [
    {
      ...base,
      type: 'user',
      uuid: newId(),
      parentUuid: null,
      timestamp: new Date(at - 5000).toISOString(),
      message: { role: 'user', content: 'Lay out the cart' },
    },
    {
      ...base,
      type: 'assistant',
      uuid: newId(),
      timestamp: new Date(at).toISOString(),
      message: {
        model: 'claude-opus-5-5',
        id: 'm1',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'Laid out.' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 2,
          output_tokens: 10,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: tokens,
          cache_creation: { ephemeral_1h_input_tokens: tokens, ephemeral_5m_input_tokens: 0 },
        },
      },
    },
  ];
  writeFileSync(fileOf(sessionId), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
}

/** A sleeping hosted session with a conversation. */
function session(talk: Parameters<typeof converse>[1] = {}): HostedRow & { claude: string } {
  const claude = newId();
  ensureSession(db, claude, { cwd: shop });
  converse(claude, talk);
  const row = createHosted(db, {
    cwd: shop,
    title: 'Cart',
    claudeSessionId: claude,
    state: 'sleeping',
    origin: 'new',
    startOptions: startOptionsRecord({
      permissionMode: 'bypassPermissions',
      effort: 'high',
      addDirs: [root],
    }),
  });
  return { ...row, claude };
}

async function api<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T & { error?: string } }> {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as T & { error?: string } };
}
const ask = (ref: string, question: string) =>
  api<{ ask: SessionAsk }>('POST', `${ref}/ask`, { question });
const asks = async (ref: string) => (await api<SessionAsksResponse>('GET', `${ref}/asks`)).body;

/** The newest ask of a session, once it is over. */
async function answered(ref: string): Promise<SessionAsk> {
  for (let i = 0; i < 200; i++) {
    const newest = (await asks(ref)).asks[0];
    if (newest && newest.state !== 'running') return newest;
    await Bun.sleep(25);
  }
  throw new Error('the ask never ended');
}

/** Every row of the store but the asks', as text. */
function everythingElse(): string {
  const tables = db.sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as { name: string }[];
  return JSON.stringify(
    tables
      .filter(({ name }) => name !== 'session_asks')
      .map(({ name }) => [name, db.sqlite.query(`SELECT * FROM "${name}"`).all()]),
  );
}

beforeEach(() => {
  resetSettings(db, null);
  db.sqlite.exec('DELETE FROM session_asks');
  daemon.asked.length = 0;
  trust(shop);
  writeFileSync(join(SET.ASK_STAND_IN, 'answer.json'), JSON.stringify(ANSWER));
});

describe('the folder it runs in', () => {
  const started = () => readdirSync(SET.ASK_STAND_IN).includes('args');
  const put = (file: string, set: object | string) => {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, typeof set === 'string' ? set : JSON.stringify(set));
  };

  test('not asked where Claude Code was not told to trust it, by the command too', async () => {
    const s = session();
    trust();
    rmSync(join(SET.ASK_STAND_IN, 'args'), { force: true });
    expect(await ask(s.id, 'What is left?')).toMatchObject({
      status: 409,
      body: { error: ASK_NOT_TRUSTED },
    });
    expect(() => startAsk({ db }, { ref: s.id, question: 'What is left?' })).toThrow(
      ASK_NOT_TRUSTED,
    );
    expect(started()).toBe(false);
    expect(asksOf(db, s.claude)).toEqual([]);
    trust(shop);
    expect((await ask(s.id, 'What is left?')).status).toBe(202);
    expect((await answered(s.id)).state).toBe('answered');
  });

  test('not asked where the owner turned hooks off: the nearest file that says decides', async () => {
    const s = session();
    const user = join(SET.CLAUDE_CONFIG_DIR, 'settings.json');
    const shared = join(shop, '.claude', 'settings.json');
    const local = join(shop, '.claude', 'settings.local.json');
    try {
      expect(hooksOffIn(shop)).toBeNull();
      put(user, { disableAllHooks: true });
      expect(hooksOffIn(shop)).toBe(user);
      expect(await ask(s.id, 'What is left?')).toMatchObject({
        status: 409,
        body: { error: hooksAreOff(user) },
      });
      expect(asksOf(db, s.claude)).toEqual([]);
      put(shared, { disableAllHooks: false });
      expect(hooksOffIn(shop)).toBeNull();
      put(local, { disableAllHooks: true });
      expect(hooksOffIn(shop)).toBe(local);
      // Files that say nothing of it, or cannot be read, leave it to the next.
      put(local, { hooks: {} });
      put(shared, '{"disableAllHooks":');
      expect(hooksOffIn(shop)).toBe(user);
      put(user, { hooks: {} });
      expect((await ask(s.id, 'What is left?')).status).toBe(202);
      await answered(s.id);
    } finally {
      rmSync(user, { force: true });
      rmSync(join(shop, '.claude'), { recursive: true, force: true });
    }
  });
});

describe('the command line', () => {
  test('a copy that is never saved, capped and guarded, with nothing that changes the prompt', () => {
    const settings = guardSettings(['/opt/vitrine']);
    expect(
      askArgv({ claude: 'claude', sessionId: 's-1', copyId: 'c-1', capUsd: 0.5, settings }),
    ).toEqual([
      ...['claude', '-p', '--resume', 's-1', '--fork-session', '--session-id', 'c-1'],
      ...['--no-session-persistence', '--output-format', 'json', '--permission-mode', 'dontAsk'],
      ...['--max-budget-usd', '0.5', '--settings', settings],
    ]);
  });
});

describe('the guard: a question changes nothing', () => {
  const refusal = (tool_name: unknown) => askGuard({ tool_name, tool_input: {} });

  test('the tools that read go on to the usual permission check', () => {
    for (const tool of ['Read', 'Grep', 'Glob', 'LS']) expect(refusal(tool)).toBeNull();
  });

  test('every other is refused, one it does not know too, with a reason the model reads', () => {
    for (const tool of [
      ...['Bash', 'BashOutput', 'KillShell', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'],
      ...['WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill', 'SlashCommand', 'TodoWrite'],
      ...['mcp__vitrine__ask_owner', 'mcp__mail__send_message', 'mcp__files__Read'],
      ...['SomeToolOfNextYear', 'read', 'Read ', '', undefined, 7],
    ]) {
      expect([tool, JSON.parse(refusal(tool) ?? 'null')]).toEqual([
        tool,
        {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: ASK_GUARD,
          },
        },
      ]);
    }
    for (const input of [null, undefined, 'Read', []]) expect(askGuard(input)).toBeTruthy();
  });

  test('the hook it is started with sees every tool, and refuses when it cannot run', async () => {
    const hookOf = (self: string[]) => {
      const set = JSON.parse(guardSettings(self)) as {
        disableAllHooks: boolean;
        hooks: { PreToolUse: { matcher: string; hooks: Record<string, unknown>[] }[] };
      };
      expect(set.disableAllHooks).toBe(false);
      const [group] = set.hooks.PreToolUse;
      expect(group?.matcher).toBe('*');
      expect(group?.hooks[0]).toMatchObject({ type: 'command', onFailure: 'block' });
      return String(group?.hooks[0]?.command);
    };
    const run = (command: string, tool_name: string) =>
      child(['/bin/sh', '-c', command], {
        env: { ...process.env, VITRINE_ASK: '1' },
        stdin: new TextEncoder().encode(JSON.stringify({ tool_name, tool_input: {} })),
      });
    const guard = hookOf([process.execPath, MAIN]);
    expect(await run(guard, 'Read')).toMatchObject({ code: 0, out: '' });
    const refused = await run(guard, 'Edit');
    expect(refused.code).toBe(0);
    expect(refused.out).toContain('"permissionDecision":"deny"');
    // Exit 2 refuses the call; a path with a space and a quote in it stays one word.
    expect((await run(hookOf([join(root, "it's not here")]), 'Read')).code).toBe(2);
  });

  test('not asked at all where managed settings turn the guard off, or cannot be read', () => {
    expect(guardRefusal(null)).toBeNull();
    expect(guardRefusal('{"permissions":{}}')).toBeNull();
    for (const managed of [
      '{"disableAllHooks":true}',
      '{"allowManagedHooksOnly":true}',
      '{"disableAllHooks":',
    ]) {
      expect(guardRefusal(managed)).toBe(UNGUARDED);
      const s = session();
      expect(() =>
        startAsk({ db, managed: () => managed }, { ref: s.id, question: 'What is left?' }),
      ).toThrow(UNGUARDED);
      expect(asksOf(db, s.claude)).toEqual([]);
    }
  });
});

describe('what an answer cost', () => {
  const read = (over: Record<string, unknown>) =>
    readOutcome({ out: JSON.stringify({ ...ANSWER, ...over }), err: '' }, 1);

  test('its tokens at the price table’s prices, and whether the cache was read', () => {
    const outcome = read({});
    expect(outcome).toMatchObject({
      state: 'answered',
      answer: 'The **discount** line is left.',
      error: null,
      model: 'claude-opus-5-5',
      tokens: { input: 10, output: 100, cacheRead: 100_000, cacheWrite: 0 },
      cacheRead: true,
    });
    expect(outcome.costUsd).toBeCloseTo(COST, 6);
    // A model the table does not know: what Claude Code says it cost.
    const [usage] = Object.values(ANSWER.modelUsage);
    expect(read({ modelUsage: { 'claude-next-9': usage } }).costUsd).toBe(9);
    // With `verbose` on, Claude Code prints every message of the run.
    const all = [{ type: 'system' }, { type: 'assistant' }, ANSWER];
    expect(readOutcome({ out: JSON.stringify(all), err: '' }, 1).answer).toBe(ANSWER.result);
  });

  test('the cache is read when a turn’s conversation came from it, however many turns', () => {
    expect(readFromCache({ input: 10, cacheRead: 100_000, cacheWrite: 0 }, 1)).toBe(true);
    expect(readFromCache({ input: 10, cacheRead: 200_000, cacheWrite: 900 }, 2)).toBe(true);
    // Only the system part came from it; then a second turn that read what the first one wrote.
    expect(readFromCache({ input: 10, cacheRead: 12_000, cacheWrite: 300_000 }, 1)).toBe(false);
    expect(readFromCache({ input: 10, cacheRead: 312_000, cacheWrite: 300_500 }, 2)).toBe(false);
    expect(readFromCache({ input: 0, cacheRead: 0, cacheWrite: 0 }, 1)).toBeNull();
  });

  test('no answer: past the cap, an error in its words, or nothing that can be read', () => {
    const capped = read({ subtype: 'error_max_budget_usd', is_error: true, result: undefined });
    expect(capped).toMatchObject({ state: 'failed', answer: null, error: overBudget(1) });
    expect(capped.costUsd).toBeCloseTo(COST, 6);
    expect(read({ is_error: true, result: 'Credit balance is too low' }).error).toBe(
      'Credit balance is too low',
    );
    expect(readOutcome({ out: '', err: 'Please run /login\n' }, 1)).toMatchObject({
      state: 'failed',
      error: 'Please run /login',
      costUsd: null,
    });
  });

  test('reading a conversation again costs its cache’s write price', () => {
    expect(coldCostUsd('claude-opus-5-5', 400_000, 3_600_000)).toBeCloseTo(3.2, 6);
    expect(coldCostUsd('claude-opus-5-5', 400_000, 300_000)).toBeCloseTo(2, 6);
    expect(coldCostUsd('claude-next-9', 400_000, 3_600_000)).toBeNull();
  });
});

describe('asking', () => {
  test('answers from a copy, and touches nothing of the session', async () => {
    const s = session();
    const rows = everythingElse();
    const file = Bun.hash(readFileSync(fileOf(s.claude)));
    const started = await ask(s.id, '  What is left?  ');
    expect(started.status).toBe(202);
    expect(started.body.ask).toMatchObject({
      sessionId: s.claude,
      question: 'What is left?',
      state: 'running',
      answer: null,
    });
    const over = await answered(s.id);
    expect(over).toMatchObject({
      id: started.body.ask.id,
      state: 'answered',
      answer: 'The **discount** line is left.',
      cacheRead: true,
      model: 'claude-opus-5-5',
    });
    expect(over.costUsd).toBeCloseTo(COST, 6);
    expect(over.endedAt).toBeGreaterThanOrEqual(over.createdAt);

    expect(given('stdin')).toBe('What is left?');
    expect(given('cwd').trim()).toBe(shop);
    expect(given('env')).toContain('VITRINE_ASK=1\n');
    const args = given('args').trim().split('\n');
    expect(args.slice(0, 6)).toEqual([
      ...['-p', '--resume', s.claude, '--fork-session', '--session-id', over.id],
    ]);
    // Guarded; none of the session's own start options, its permission mode least of all.
    expect(args[args.indexOf('--settings') + 1]).toContain('hook pre-tool || exit 2');
    for (const none of ['bypassPermissions', '--model', '--effort'])
      expect(args).not.toContain(none);
    expect(args[args.indexOf('--max-budget-usd') + 1]).toBe('1');

    expect(everythingElse()).toBe(rows);
    expect(Bun.hash(readFileSync(fileOf(s.claude)))).toBe(file);
    expect(readdirSync(transcripts).filter((name) => name.includes(over.id))).toEqual([]);
    for (const method of ['prompt', 'wake', 'create']) expect(daemon.calls(method)).toEqual([]);
  });

  test('a session Vitrine does not run too, by its Claude session’s id', async () => {
    const claude = newId();
    ensureSession(db, claude, { cwd: shop });
    converse(claude);
    expect((await ask(claude, 'What is left?')).status).toBe(202);
    expect((await answered(claude)).state).toBe('answered');
  });

  test('refused in words before anything runs', async () => {
    const s = session();
    expect(await ask(s.id, '   ')).toMatchObject({ status: 400, body: { error: NO_QUESTION } });
    // A command would run, and its own shell lines meet no guard. A nested skill's name holds a
    // slash, as a path does: neither goes in first, and a path after a word does.
    for (const command of ['/deploy now', ' /apps/web:deploy', '/shop/cart.ts: what is it for?']) {
      expect(await ask(s.id, command)).toMatchObject({ status: 400, body: { error: NO_COMMAND } });
    }
    expect((await ask(s.id, 'What is /shop/cart.ts for?')).status).toBe(202);
    await answered(s.id);
    db.sqlite.exec('DELETE FROM session_asks');
    expect((await ask('no-such-session', 'What?')).status).toBe(404);
    rmSync(fileOf(s.claude));
    expect((await ask(s.id, 'What?')).body.error).toBe(ASK_TRANSCRIPT_GONE);
    const fresh = createHosted(db, { cwd: shop, state: 'sleeping', origin: 'new' });
    expect((await ask(fresh.id, 'What?')).body.error).toBe(NOTHING_TO_ASK);
    expect(asksOf(db, s.claude)).toEqual([]);
  });

  test('a conversation too dear to read again is refused; a cap that covers it is passed on', async () => {
    const cold = session({ tokens: 400_000, ago: 5 * 3_600_000 });
    const refused = await ask(cold.id, 'What is left?');
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('about $3.20');
    expect(refused.body.error).toContain('($1.00; Settings, Sessions)');
    // While its cache lives the same conversation costs cents.
    const warm = session({ tokens: 400_000 });
    expect((await ask(warm.id, 'What is left?')).status).toBe(202);
    await answered(warm.id);
    setSettings(db, { askSpendUsd: 5 });
    expect((await ask(cold.id, 'What is left?')).status).toBe(202);
    await answered(cold.id);
    const args = given('args').trim().split('\n');
    expect(args[args.indexOf('--max-budget-usd') + 1]).toBe('5');
    expect((await asks(cold.id)).capUsd).toBe(5);
  });

  test('once a day’s asks reached their cap nothing is asked, by the command too, until midnight', async () => {
    const s = session();
    setSettings(db, { askSpendUsd: 1, askSpendDayUsd: 2 });
    const now = Date.now();
    const spent = (state: 'answered' | 'stopped', costUsd: number | null, at = now) => {
      const { id } = beginAsk(db, { id: newId(), sessionId: `day-${made}`, question: 'What?' }, at);
      endAsk(db, id, { ...noOutcome(state, null), costUsd }, at);
    };
    // Yesterday's count for nothing; one stopped, its price unknown, counts as the most one may cost.
    spent('answered', 40, now - 26 * 3_600_000);
    spent('answered', 0.9);
    spent('stopped', null);
    expect(askSpendToday(db, 1, now)).toBeCloseTo(1.9, 9);
    expect((await ask(s.id, 'What is left?')).status).toBe(202);
    await answered(s.id);
    spent('answered', 0.2);
    expect(await ask(s.id, 'And now?')).toMatchObject({
      status: 409,
      body: { error: dayReached(2) },
    });
    expect(() => startAsk({ db }, { ref: s.id, question: 'And now?' })).toThrow(dayReached(2));
    setSettings(db, { askSpendDayUsd: 3 });
    expect((await ask(s.id, 'And now?')).status).toBe(202);
    await answered(s.id);
  });

  test('one at a time per session and two on the machine; Stop ends one and its process', async () => {
    const [a, b, c] = [session(), session(), session()];
    expect((await ask(a.id, 'Think slowly')).status).toBe(202);
    expect(await ask(a.id, 'And this?')).toMatchObject({
      status: 409,
      body: { error: ASKED_ALREADY },
    });
    expect((await ask(b.id, 'Think slowly')).status).toBe(202);
    expect(await ask(c.id, 'What?')).toMatchObject({
      status: 409,
      body: { error: TOO_MANY_ASKS },
    });
    const stopped = await api<{ ask: SessionAsk }>('POST', `${a.id}/ask/stop`);
    expect(stopped.body.ask).toMatchObject({ state: 'stopped', answer: null, error: null });
    expect((await api('POST', `${a.id}/ask/stop`)).body.error).toBe(NOT_ASKED);
    expect((await ask(c.id, 'What?')).status).toBe(202);
    expect((await answered(c.id)).state).toBe('answered');
  });

  test('ended at its time limit, and said so; a claude that fails says why', async () => {
    const s = session();
    const late = startAsk({ db, limitMs: 300 }, { ref: s.id, question: 'Think slowly' });
    expect(await late.done).toMatchObject({ state: 'timeout', error: TOOK_TOO_LONG });
    await ask(s.id, 'Are you logged out?');
    expect(await answered(s.id)).toMatchObject({ state: 'failed', error: 'Please run /login' });
  });

  test('the command prints the answer, and what it cost beside it', async () => {
    const s = session();
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: '' };
    const ran = await child([process.execPath, MAIN, 'session', 'ask', s.id, 'What is left?'], {
      env,
    });
    expect(ran.err).toBe('cost $0.02 at list price; read from its prompt cache\n');
    expect(ran.out).toBe('The **discount** line is left.\n');
    expect(ran.code).toBe(0);
    // Kept with the others: the page lists it.
    expect((await asks(s.id)).asks.map((a) => a.question)).toEqual(['What is left?']);
  });
});

describe('the asks kept', () => {
  const put = (sessionId: string, at: number) => {
    const one = beginAsk(db, { id: newId(), sessionId, question: `Asked ${at}` }, at);
    endAsk(db, one.id, noOutcome('stopped', null), at + 1);
    return one.id;
  };

  test('the newest of each session, the newest first', () => {
    const now = Date.now();
    const yesterday = now - 26 * 3_600_000;
    const other = put('session-b', yesterday);
    // A day's own are all kept, as its cap counts them; the next day's ask leaves the newest.
    for (let i = 0; i < ASKS_KEPT + 3; i++) put('session-a', yesterday + i);
    expect(asksOf(db, 'session-a')).toHaveLength(ASKS_KEPT + 3);
    put('session-a', now);
    const kept = asksOf(db, 'session-a');
    expect(kept).toHaveLength(ASKS_KEPT);
    expect(kept.slice(0, 2).map((a) => a.question)).toEqual([
      `Asked ${now}`,
      `Asked ${yesterday + ASKS_KEPT + 2}`,
    ]);
    expect(asksOf(db, 'session-b').map((a) => a.id)).toEqual([other]);
  });

  test('one whose Vitrine is gone, or far past its limit, is over and holds no place', async () => {
    const s = session();
    const begun = (sessionId: string, at = Date.now()) =>
      beginAsk(db, { id: newId(), sessionId, question: 'Left' }, at);
    const orphan = begun(s.claude);
    db.sqlite.query('UPDATE session_asks SET runner_pid = 2147483646 WHERE id = ?').run(orphan.id);
    expect(asksOf(db, s.claude)[0]).toMatchObject({ state: 'failed', error: CUT_OFF });
    begun('session-c', Date.now() - ASK_LIMIT_MS - 120_000);
    expect(asksOf(db, 'session-c')[0]?.state).toBe('failed');
    // One a command runs is another process's to stop.
    begun(s.claude);
    expect((await api('POST', `${s.id}/ask/stop`)).body.error).toBe(ASKED_ELSEWHERE);
  });

  test('theirs who asked: vitrine sql refuses the table however it is named, the Data page hides the words', () => {
    for (const sql of [
      'SELECT question, answer FROM session_asks',
      'SELECT * FROM "Session_Asks"',
      'WITH a AS (SELECT * FROM [session_asks]) SELECT * FROM a',
      'SELECT * FROM (SELECT * FROM (SELECT * FROM `session_asks`))',
      'SELECT s.id, a.answer FROM sessions s JOIN main.session_asks a ON a.session_id = s.id',
      'SELECT s.id, (SELECT answer FROM session_asks a WHERE a.session_id = s.id) FROM sessions s',
    ]) {
      expect(checkStatement(sql)).toMatchObject({
        error: expect.stringContaining('session_asks is not read here: what the owner asked'),
      });
    }
    expect(checkStatement('SELECT id FROM sessions')).toMatchObject({ kind: 'select' });
    const source = new SqliteData(dbPath());
    const table = source.table('session_asks');
    source.close();
    if (!table) throw new Error('no session_asks');
    expect(table.columns.filter((c) => c.masked).map((c) => c.name)).toEqual([
      'question',
      'answer',
    ]);
    for (const query of ['filter=answer:like:yes', 'filter=question:gt:m', 'sort=answer']) {
      expect(() => parseRowsQuery(new URLSearchParams(query), table)).toThrow(/is hidden here/);
    }
    const plain = parseRowsQuery(new URLSearchParams('sort=created_at&filter=model:null'), table);
    expect([plain.sort, plain.filters.length]).toEqual(['created_at', 1]);
  });

  test('the copy’s process is never taken for a session', () => {
    const copy = beginAsk(db, { id: newId(), sessionId: 's', question: 'What?' });
    const real = newId();
    // Two live files of processes that run: this test's own, and its parent's.
    for (const [sessionId, pid] of [
      [copy.id, process.pid],
      [real, process.ppid],
    ] as const) {
      writeFileSync(
        join(live, `${pid}.json`),
        JSON.stringify({ pid, sessionId, cwd: shop, status: 'busy', updatedAt: Date.now() }),
      );
    }
    try {
      syncLive(db);
      expect(getSession(db, copy.id)).toBeFalsy();
      expect(getSession(db, real)).toBeTruthy();
    } finally {
      for (const name of readdirSync(live)) rmSync(join(live, name));
    }
  });
});
