// Rewind to before this (src/server/rewind.ts, beforePrompt in src/core/branch.ts): the copy ends before
// the prompt, made by the Agent SDK's own forkSession from a made-up transcript in a temporary
// folder; how a session asleep, in a terminal and through the Agent SDK goes on in it (the fake
// daemon: nothing runs claude), every refusal, and Restore files.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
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
import { beforePrompt } from '../src/core/branch.ts';
import { open } from '../src/core/db.ts';
import { createHosted, getHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { branchesOf, parentOf } from '../src/core/session-links.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { NOT_IN_TRANSCRIPT } from '../src/server/branch.ts';
import {
  FIRST_PROMPT,
  NO_PROMPT,
  NO_TERMINAL,
  NOT_TAKEN,
  REWIND_REFUSED,
  rewindSession,
} from '../src/server/rewind.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { rewindBlock } from '../src/shared/rewind-now.ts';
import type { HostedRewindResponse } from '../src/shared/types.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';
import { jsonl } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-rewind-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const shop = join(root, 'shop');
const transcripts = join(root, 'claude', 'projects', encodeCwd(shop));
for (const folder of [shop, transcripts]) mkdirSync(folder, { recursive: true });
const db = open();
const TOKEN = 'rewind-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => undefined,
  // This process asks as the owner's page does; owner-only.test.ts asks as a session.
  vaultFindSession: async () => null,
  ownFeatures: [SDK_FEATURE, 'start-options'],
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  websocket: bridge.websocket,
  fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
});

afterAll(() => {
  bridge.close();
  server.stop(true);
  daemon.stop();
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
/** A made-up id, one per call. */
const id = (kind: string) => `${kind}-8888-4000-8000-${String(++made).padStart(12, '0')}`;

interface Line {
  type: string;
  uuid: string;
  [key: string]: unknown;
}

/** A conversation's lines, each naming the one before it, as Claude Code chains them. */
function talk(sessionId: string) {
  const all: Line[] = [];
  const add = (type: string, rest: Record<string, unknown>): Line => {
    const line: Line = {
      parentUuid: all.at(-1)?.uuid ?? null,
      isSidechain: false,
      type,
      uuid: id('cccccccc'),
      timestamp: new Date(Date.UTC(2026, 11, 1, 9, all.length)).toISOString(),
      cwd: shop,
      sessionId,
      version: '2.1.330',
      gitBranch: 'main',
      ...rest,
    };
    all.push(line);
    return line;
  };
  return {
    all,
    add,
    asks: (content: unknown) => add('user', { message: { role: 'user', content } }),
    says: (text: string) =>
      add('assistant', {
        message: {
          model: 'claude-opus-5-5',
          id: `m${all.length}`,
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 40, output_tokens: 10 },
        },
      }),
    measured: () => add('system', { subtype: 'turn_duration', durationMs: 7000 }),
  };
}

const fileOf = (sessionId: string) => join(transcripts, `${sessionId}.jsonl`);
const written = () => readdirSync(transcripts).length;
/** What a transcript says, in order: the prompts' and replies' words. */
const words = (sessionId: string): string[] =>
  readFileSync(fileOf(sessionId), 'utf8')
    .split('\n')
    .filter((line) => line.includes('"message"'))
    .map((line) => {
      const { content } = (JSON.parse(line) as { message: { content: unknown } }).message;
      if (typeof content === 'string') return content;
      return Array.isArray(content) ? String((content[0] as { text?: string }).text ?? '') : '';
    });

interface Answer {
  status: number;
  body: Partial<HostedRewindResponse> & { error?: string };
}
async function post(path: string, body: Record<string, unknown> = {}): Promise<Answer> {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Answer['body'] };
}
const rewind = (at: string) => post(`${row.id}/rewind`, { at });

let row: HostedRow;
let said: ReturnType<typeof talk>;
let sid = '';
let second: Line;

/** The session as the daemon runs it now. */
const runs = (over: Partial<Parameters<typeof updateHosted>[2]> = {}, status = 'idle') => {
  row = updateHosted(db, row.id, { state: 'running', ...over }) ?? row;
  const fake = daemon.add(row, { turn: false });
  Object.assign(fake.session, { status });
};
/** What Claude Code does with `/resume`: the record names the copy once its hook has run. */
const taken = async (): Promise<string> => {
  for (let i = 0; i < 200; i++) {
    const copy = /^\/resume (\S+)$/.exec(daemon.prompts(row.id).at(-1) ?? '')?.[1];
    if (copy) {
      updateHosted(db, row.id, { claudeSessionId: copy });
      const fake = daemon.sessions.get(row.id);
      if (fake) Object.assign(fake.session, { claudeSessionId: copy });
      return copy;
    }
    await Bun.sleep(10);
  }
  throw new Error('no /resume was typed');
};

beforeEach(() => {
  daemon.sessions.clear();
  daemon.asked.length = 0;
  daemon.draft = null;
  daemon.refuses.clear();
  sid = id('aaaaaaaa');
  row = createHosted(db, {
    cwd: shop,
    title: 'Cart prices',
    claudeSessionId: sid,
    state: 'sleeping',
    origin: 'new',
  });
  daemon.add(row);
  said = talk(sid);
  said.asks('Make the cart round prices');
  said.says('Rounded.');
  said.measured();
  second = said.asks('And the total');
  said.says('The total too.');
  writeFileSync(fileOf(sid), jsonl(said.all));
});

describe('POST /api/hosted-sessions/:id/rewind', () => {
  test('asleep: a copy that ends before the prompt takes the session’s place, nothing is typed', async () => {
    const original = readFileSync(fileOf(sid), 'utf8');
    const { status, body } = await rewind(second.uuid);
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    expect(body).toMatchObject({
      parentId: sid,
      at: said.all[1]?.uuid,
      prompt: 'And the total',
      images: 0,
    });
    const copy = String(getHosted(db, row.id)?.claudeSessionId);
    expect(copy).not.toBe(sid);
    expect(words(copy)).toEqual(['Make the cart round prices', 'Rounded.']);
    // The original is only read, and kept as the session before the rewind.
    expect(readFileSync(fileOf(sid), 'utf8')).toBe(original);
    expect(parentOf(db, copy)).toMatchObject({
      parentId: sid,
      kind: 'rewind',
      learned: 'vitrine',
      madeBy: 'owner',
      atUuid: said.all[1]?.uuid ?? '',
    });
    for (const method of ['prompt', 'stop', 'wake', 'create']) {
      expect(daemon.calls(method)).toHaveLength(0);
    }
  });

  test('in a terminal: /resume with the copy is typed, and the record follows', async () => {
    runs();
    const [{ status, body }, copy] = await Promise.all([rewind(second.uuid), taken()]);
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    expect(daemon.prompts(row.id)).toEqual([`/resume ${copy}`]);
    expect(body.session?.claudeSessionId).toBe(copy);
    expect(words(copy)).toEqual(['Make the cart round prices', 'Rounded.']);
  });

  test('Claude Code does not go on in the copy: said so, and nothing calls it rewound', async () => {
    runs();
    const files = written();
    const refused = rewindSession(
      { db, socket: daemon.socket, takes: { most: 40, every: 5 } },
      { ref: row.id, at: second.uuid },
    );
    const why = await refused.then(
      () => '',
      (error: Error) => error.message,
    );
    const copy = /\/resume (\S+)$/.exec(daemon.prompts(row.id)[0] ?? '')?.[1] ?? '';
    expect(why).toBe(NOT_TAKEN(copy));
    expect(written()).toBe(files + 1);
    expect(getHosted(db, row.id)?.claudeSessionId).toBe(sid);
    expect(branchesOf(db, sid)).toHaveLength(0);
  });

  test('through the Agent SDK: stopped, moved to the copy, and woken', async () => {
    runs({ backing: 'chat' });
    const { status, body } = await rewind(second.uuid);
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    const order = daemon.asked.map((a) => a.method).filter((m) => m === 'stop' || m === 'wake');
    expect(order).toEqual(['stop', 'wake']);
    expect(daemon.prompts(row.id)).toEqual([]);
    expect(getHosted(db, row.id)?.claudeSessionId).not.toBe(sid);
  });

  test('refused in words while the session cannot take it, with nothing copied', async () => {
    const refused = async (at = second.uuid) => {
      const files = written();
      const { status, body } = await rewind(at);
      expect(written()).toBe(files);
      expect(daemon.calls('prompt')).toHaveLength(0);
      return [status, body.error];
    };
    expect(await refused('../x')).toEqual([400, 'not a message’s id: ../x']);
    expect(await refused(id('dddddddd'))).toEqual([409, NOT_IN_TRANSCRIPT]);
    expect(await refused(said.all[0]?.uuid)).toEqual([409, FIRST_PROMPT]);
    expect(await refused(said.all[1]?.uuid)).toEqual([409, NO_PROMPT]);
    runs({}, 'busy');
    expect(await refused()).toEqual([409, REWIND_REFUSED.working]);
    runs({}, 'waiting');
    expect(await refused()).toEqual([409, REWIND_REFUSED.waits]);
    runs();
    daemon.draft = 'half a thought';
    expect(await refused()).toEqual([409, REWIND_REFUSED.draft]);
    expect((await post(`${row.id}/rewind`)).status).toBe(400);
  });
});

describe('what comes before a prompt', () => {
  test('the prompt whole, its images counted, and past a compaction its summary', () => {
    said.add('system', {
      subtype: 'compact_boundary',
      parentUuid: null,
      logicalParentUuid: said.all.at(-1)?.uuid,
    });
    const summary = said.add('user', {
      isCompactSummary: true,
      message: { role: 'user', content: 'What was done so far' },
    });
    const long = `Look at this\n${'and this '.repeat(4000)}`.trim();
    const asked = said.asks([
      { type: 'text', text: long },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } },
    ]);
    writeFileSync(fileOf(sid), jsonl(said.all));
    expect(beforePrompt(fileOf(sid), asked.uuid)).toEqual({
      at: summary.uuid,
      text: long,
      images: 1,
    });
  });

  test('when a session can take it: asleep always, a running one idle with an empty box', () => {
    const at = (status: string | null, over: Record<string, unknown> = {}) =>
      rewindBlock({ state: 'running', status, ...over });
    expect(rewindBlock({ state: 'sleeping', status: null })).toBeNull();
    expect(at('idle')).toBeNull();
    expect(at('busy')).toBe('working');
    expect(at('waiting')).toBe('waits');
    expect(at(null)).toBe('starting');
    expect(at(null, { dialog: 'trust' })).toBe('waits');
    expect(rewindBlock({ state: 'running', status: 'idle' }, 'half')).toBe('draft');
    expect(rewindBlock({ state: 'running', status: 'idle' }, '  ')).toBeNull();
  });
});

describe('POST /api/hosted-sessions/:id/restore-files', () => {
  test('types /rewind in a running terminal, refused as a rewind is', async () => {
    expect((await post(`${row.id}/restore-files`)).body.error).toBe(NO_TERMINAL);
    runs({}, 'busy');
    expect((await post(`${row.id}/restore-files`)).body.error).toBe(REWIND_REFUSED.working);
    runs();
    expect((await post(`${row.id}/restore-files`)).status).toBe(200);
    expect(daemon.prompts(row.id)).toEqual(['/rewind']);
    runs({ backing: 'chat' });
    expect((await post(`${row.id}/restore-files`)).body.error).toBe(NO_TERMINAL);
  });
});
