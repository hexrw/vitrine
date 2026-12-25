// Branch (src/server/branch.ts, src/core/branch.ts): the route copies a conversation with the Agent
// SDK's own forkSession, which only copies a file, here a made-up transcript in a temporary folder,
// and starts the copy through the daemon's create (the fake daemon: nothing runs claude). Where a
// session in the middle of a turn is cut, what a branch is called, and every refusal.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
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
import { finishedReply, finishedReplyIn, messageAt } from '../src/core/branch.ts';
import { conversation } from '../src/core/conversation.ts';
import { open } from '../src/core/db.ts';
import { createHosted, HostedError, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { branchesOf, learnLineage, parentOf } from '../src/core/session-links.ts';
import { recordSend, sendsOf, withSenders } from '../src/core/session-sends.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import {
  branchSession,
  NO_FINISHED_REPLY,
  NO_MESSAGE,
  NOT_IN_TRANSCRIPT,
  NOTHING_TO_BRANCH,
  TRANSCRIPT_GONE,
} from '../src/server/branch.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { branchTitle } from '../src/shared/branch-title.ts';
import { SDK_OFF } from '../src/shared/start-options.ts';
import type { HostedBranchResponse } from '../src/shared/types.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';
import { jsonl } from './transcript-lines.ts';

// Its real path, as Claude Code records a folder (macOS links its temporary folder).
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-branch-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const shop = join(root, 'shop');
const transcripts = join(root, 'claude', 'projects', encodeCwd(shop));
for (const folder of [shop, transcripts]) mkdirSync(folder, { recursive: true });
writeFileSync(
  join(root, 'claude', '.claude.json'),
  JSON.stringify({ projects: { [shop]: { hasTrustDialogAccepted: true } } }),
);
const db = open();
const TOKEN = 'branch-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const OWN = [SDK_FEATURE, 'start-options'];
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => undefined,
  // This process asks as the owner's page does; owner-only.test.ts asks as a session.
  vaultFindSession: async () => null,
  ownFeatures: OWN,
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
const id = (kind: string) => `${kind}-7777-4000-8000-${String(++made).padStart(12, '0')}`;
const START = Date.UTC(2026, 11, 1, 9, 0);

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
      timestamp: new Date(START + all.length * 60_000).toISOString(),
      cwd: shop,
      sessionId,
      version: '2.1.330',
      gitBranch: 'main',
      ...rest,
    };
    all.push(line);
    return line;
  };
  const reply = (stop: string | null, block: Record<string, unknown>, model = 'claude-opus-5-5') =>
    add('assistant', {
      message: {
        model,
        id: `m${all.length}`,
        type: 'message',
        role: 'assistant',
        content: [block],
        stop_reason: stop,
        usage: { input_tokens: 40, output_tokens: 10 },
      },
    });
  return {
    all,
    asks: (text: string) => add('user', { message: { role: 'user', content: text } }),
    says: (text: string, stop: string | null = 'end_turn', model?: string) =>
      reply(stop, { type: 'text', text }, model),
    calls: () =>
      reply('tool_use', {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Bash',
        input: { command: 'ls' },
      }),
    result: () =>
      add('user', {
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'cart.ts' }],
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
      const { message } = JSON.parse(line) as { message: { content: unknown } };
      const { content } = message;
      if (typeof content === 'string') return content;
      return Array.isArray(content) ? String((content[0] as { text?: string }).text ?? '') : '';
    });

interface Answer {
  status: number;
  body: Partial<HostedBranchResponse> & { error?: string };
}
async function branch(ref: string, body: Record<string, unknown> = {}): Promise<Answer> {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions/${ref}/branch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Answer['body'] };
}

const created = () => daemon.calls('create').at(-1)?.params;

let parent: HostedRow;
let said: ReturnType<typeof talk>;
let sid = '';

beforeEach(() => {
  resetSettings(db, null);
  daemon.sessions.clear();
  daemon.asked.length = 0;
  daemon.creates = (params) =>
    createHosted(db, {
      cwd: params.cwd,
      title: params.title ?? null,
      claudeSessionId: params.resume ?? null,
      backing: params.backing ?? 'terminal',
      state: 'running',
      origin: 'resume',
    });
  sid = id('aaaaaaaa');
  parent = createHosted(db, {
    cwd: shop,
    title: 'Cart prices',
    claudeSessionId: sid,
    state: 'sleeping',
    origin: 'new',
  });
  daemon.add(parent);
  said = talk(sid);
  said.asks('Make the cart round prices');
  said.says('Rounded.');
  said.asks('And the total');
  said.says('The total too.');
  writeFileSync(fileOf(sid), jsonl(said.all));
});

describe('POST /api/hosted-sessions/:id/branch', () => {
  test('copies the whole conversation and starts the copy as the original runs', async () => {
    const original = readFileSync(fileOf(sid), 'utf8');
    const { status, body } = await branch(parent.id, { prompt: 'Try the other layout' });
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    const copy = String(created()?.resume);
    expect(copy).not.toBe(sid);
    expect(created()).toMatchObject({
      cwd: shop,
      title: 'Cart prices (branch)',
      prompt: 'Try the other layout',
      model: 'claude-opus-5-5',
    });
    expect(created()?.backing).toBeUndefined();
    expect(words(copy)).toEqual(words(sid));
    // The original is only read.
    expect(readFileSync(fileOf(sid), 'utf8')).toBe(original);
    expect(body).toMatchObject({ parentId: sid, at: null, cut: false });
    // The list folds it under the original at once.
    expect(body.session).toMatchObject({ claudeSessionId: copy, parentId: sid, threadRoot: sid });
    expect(parentOf(db, copy)).toMatchObject({
      parentId: sid,
      kind: 'branch',
      learned: 'vitrine',
      madeBy: 'owner',
      atUuid: null,
    });
    expect(branchesOf(db, sid)).toHaveLength(1);
  });

  test('ends the copy at the message named, under the name given', async () => {
    const at = said.all[1]?.uuid;
    const { status, body } = await branch(parent.id, { at, name: '  The other\n layout ' });
    expect(status).toBe(201);
    expect(body).toMatchObject({ at, cut: false });
    const copy = String(created()?.resume);
    expect(words(copy)).toEqual(['Make the cart round prices', 'Rounded.']);
    expect(created()?.title).toBe('The other layout');
    expect(created()?.prompt).toBeNull();
    expect(parentOf(db, copy)?.atUuid).toBe(at ?? '');
  });

  test('a prompt another session sent keeps its sender in the copy, up to where it ends', async () => {
    const docs = {
      by: 'session' as const,
      sessionId: null,
      hostedId: null,
      title: 'Write the docs',
    };
    const sent = (text: string, minute: number) =>
      recordSend(db, parent, docs, { via: 'prompt', text }, START + minute * 60_000 - 1000);
    const senders = (sessionId: string) =>
      withSenders(
        db,
        sessionId,
        conversation(sessionId, 0, { locate: () => fileOf(sessionId) }).items,
      ).flatMap((i) => (i.kind === 'prompt' ? [[i.text, i.sentBy?.title ?? null]] : []));
    // Never opened in the chat: the send is not tied to its prompt yet.
    sent('And the total', 2);
    const { body } = await branch(parent.id);
    const copy = body.session?.claudeSessionId ?? '';
    expect(senders(copy)).toEqual([
      ['Make the cart round prices', null],
      ['And the total', 'Write the docs'],
    ]);
    expect(senders(sid)).toEqual(senders(copy));
    // It was sent to the original, so only its Activity lists it.
    expect(sendsOf(db, copy)).toEqual([]);
    expect(sendsOf(db, sid)).toHaveLength(1);
    // A branch of the branch has it from there; a copy that ends before it has nothing of it.
    const again = (await branch(body.session?.id ?? '')).body.session?.claudeSessionId ?? '';
    expect(senders(again)).toEqual(senders(copy));
    const early = await branch(parent.id, { at: said.all[1]?.uuid });
    const short = early.body.session?.claudeSessionId ?? '';
    expect(senders(short)).toEqual([['Make the cart round prices', null]]);
  });

  test('a session in the middle of a turn is copied to its last finished reply, and says so', async () => {
    setSettings(db, { sdkSessions: true });
    said.asks('Now the taxes');
    said.calls();
    writeFileSync(fileOf(sid), jsonl(said.all));
    const row = updateHosted(db, parent.id, { backing: 'chat', state: 'running' }) ?? parent;
    daemon.add(row, { turn: true });
    const { status, body } = await branch(parent.id);
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    expect(body).toMatchObject({ cut: true, at: said.all[3]?.uuid });
    expect(words(String(created()?.resume)).at(-1)).toBe('The total too.');
    // Through the Agent SDK as the original, with the model it runs now.
    expect(created()).toMatchObject({ backing: 'chat', model: 'model-one' });
  });

  test('one stopped in the middle of a tool call is cut before the call too', async () => {
    said.asks('Now the taxes');
    said.calls();
    writeFileSync(fileOf(sid), jsonl(said.all));
    const { body } = await branch(parent.id);
    expect(body.error).toBeUndefined();
    expect(body).toMatchObject({ cut: true, at: said.all[3]?.uuid });
    expect(words(String(created()?.resume)).at(-1)).toBe('The total too.');
  });

  test('copies the transcript of its own folder when another folder has one of that id', async () => {
    const elsewhere = join(root, 'claude', 'projects', '-another-folder');
    mkdirSync(elsewhere, { recursive: true });
    const older = talk(sid);
    older.asks('An older copy');
    older.says('Old.');
    writeFileSync(join(elsewhere, `${sid}.jsonl`), jsonl(older.all));
    try {
      const { body } = await branch(parent.id);
      expect(body.error).toBeUndefined();
      expect(words(String(created()?.resume))).toEqual(words(sid));
      expect(readdirSync(elsewhere)).toHaveLength(1);
    } finally {
      rmSync(elsewhere, { recursive: true });
    }
  });

  test('by its Claude session’s id, one Vitrine does not run too', async () => {
    const other = id('bbbbbbbb');
    const own = talk(other);
    own.asks('Write the notes');
    own.says('Written.');
    writeFileSync(fileOf(other), jsonl(own.all));
    ensureSession(db, other, { cwd: shop, name: 'Release notes' });
    const { status, body } = await branch(other);
    expect(body.error).toBeUndefined();
    expect(status).toBe(201);
    expect(created()?.title).toBe('Release notes (branch)');
    expect(body.parentId).toBe(other);
  });

  test('refused in words, with nothing copied and nothing started', async () => {
    const refused = async (ref: string, body: Record<string, unknown> = {}) => {
      const files = written();
      const answer = await branch(ref, body);
      expect(written()).toBe(files);
      expect(daemon.calls('create')).toHaveLength(0);
      return [answer.status, answer.body.error];
    };
    expect(await refused(parent.id, { at: '../x' })).toEqual([400, 'not a message’s id: ../x']);
    expect(await refused(parent.id, { name: 7 })).toEqual([400, 'name: text']);
    expect(await refused(parent.id, { at: id('dddddddd') })).toEqual([409, NOT_IN_TRANSCRIPT]);
    // A tool's call and its result are lines of the transcript, and no message to end at.
    const lines = [said.calls(), said.result()];
    writeFileSync(fileOf(sid), jsonl(said.all));
    for (const { uuid } of lines) {
      expect(await refused(parent.id, { at: uuid })).toEqual([409, NO_MESSAGE]);
    }
    expect((await refused('nobody-here'))[0]).toBe(404);

    // One that never ran, and one whose transcript was deleted.
    const empty = createHosted(db, { cwd: shop, state: 'sleeping', origin: 'new' });
    daemon.add(empty);
    expect(await refused(empty.id)).toEqual([409, NOTHING_TO_BRANCH]);
    rmSync(fileOf(sid));
    expect(await refused(parent.id)).toEqual([409, TRANSCRIPT_GONE]);

    // Its first reply is still being written.
    const first = talk(sid);
    first.asks('Make the cart round prices');
    writeFileSync(fileOf(sid), jsonl(first.all));
    setSettings(db, { sdkSessions: true });
    const row = updateHosted(db, parent.id, { backing: 'chat', state: 'running' }) ?? parent;
    daemon.add(row, { turn: true });
    expect(await refused(parent.id)).toEqual([409, NO_FINISHED_REPLY]);

    // Its kind may not start now.
    setSettings(db, { sdkSessions: false });
    expect(await refused(parent.id)).toEqual([409, SDK_OFF]);
  });

  test('a copy that did not start is named, to be started by hand, and leaves no link', async () => {
    daemon.creates = () => {
      throw new HostedError('too many sessions', 409);
    };
    const { status, body } = await branch(parent.id);
    expect(status).toBe(409);
    expect(body.error).toContain('too many sessions');
    const copy = /--resume ([\w-]+)$/.exec(String(body.error))?.[1] ?? '';
    expect(existsSync(fileOf(copy))).toBe(true);
    expect(branchesOf(db, sid)).toHaveLength(0);
    // Its transcript names the original, for when it is started by hand.
    expect(learnLineage(db, copy, fileOf(copy)).changed).toBe(true);
    expect(parentOf(db, copy)?.parentId).toBe(sid);
  });

  test('from away from the Mac it starts no looser than a new session would', async () => {
    const loose = JSON.stringify({ permissionMode: 'acceptEdits' });
    const row = updateHosted(db, parent.id, { startOptions: loose }) ?? parent;
    daemon.add(row);
    const deps = { db, socket: daemon.socket, own: OWN };
    await branchSession(deps, { ref: parent.id });
    expect(created()?.startOptions).toEqual({ permissionMode: 'acceptEdits' });
    await branchSession({ ...deps, remote: true }, { ref: parent.id });
    expect(created()?.startOptions).toEqual({});
  });
});

test('a queued prompt is a message to end at, a subagent’s line is not', () => {
  const path = join(root, 'queued.jsonl');
  const queued = { type: 'attachment', uuid: 'q-1', attachment: { type: 'queued_command' } };
  const inside = { type: 'user', uuid: 's-1', isSidechain: true, message: { content: 'x' } };
  writeFileSync(path, [queued, inside].map((l) => JSON.stringify(l)).join('\n'));
  expect(['q-1', 's-1', 'z-1'].map((at) => messageAt(path, at))).toEqual([
    'message',
    'other',
    'none',
  ]);
});

describe('the last finished reply', () => {
  const uuids = (t: ReturnType<typeof talk>) =>
    finishedReplyIn(t.all.map((l) => JSON.stringify(l)));

  test('is the last one that ended its turn', () => {
    const t = talk(id('aaaaaaaa'));
    t.asks('One');
    expect(uuids(t)).toBeNull();
    const one = t.says('Done.');
    expect(uuids(t)).toEqual({ uuid: one.uuid, last: true });
    t.asks('Two');
    expect(uuids(t)).toEqual({ uuid: one.uuid, last: false });
    t.says('Let me look.', 'tool_use');
    t.calls();
    t.result();
    t.says('API Error', 'stop_sequence', '<synthetic>');
    expect(uuids(t)).toEqual({ uuid: one.uuid, last: false });
    const two = t.says('Two is done.');
    expect(uuids(t)).toEqual({ uuid: two.uuid, last: true });
  });

  test('without a stop reason, the one the next prompt follows, or whose turn was measured', () => {
    const t = talk(id('aaaaaaaa'));
    t.asks('One');
    const one = t.says('Done.', null);
    expect(uuids(t)).toBeNull();
    t.asks('Two');
    expect(uuids(t)).toEqual({ uuid: one.uuid, last: false });
    // Words before a tool call end nothing.
    t.says('Let me look.', null);
    t.calls();
    t.result();
    expect(uuids(t)).toEqual({ uuid: one.uuid, last: false });
    const two = t.says('Two is done.', null);
    t.measured();
    expect(uuids(t)).toEqual({ uuid: two.uuid, last: true });
  });

  test('is found further back than the end that is read first', () => {
    const t = talk(id('aaaaaaaa'));
    t.asks('One');
    const one = t.says('Done.');
    t.asks('x'.repeat(5000));
    const path = join(root, 'long.jsonl');
    writeFileSync(path, jsonl(t.all));
    expect(finishedReply(path, 1000)).toEqual({ uuid: one.uuid, last: false });
    expect(finishedReply(join(root, 'none.jsonl'))).toBeNull();
  });
});

test('a branch is called after its original, and counts on from a branch', () => {
  expect(branchTitle('Cart prices')).toBe('Cart prices (branch)');
  expect(branchTitle('Cart prices (branch)')).toBe('Cart prices (branch 2)');
  expect(branchTitle(' Cart prices (branch 9) ')).toBe('Cart prices (branch 10)');
  expect(branchTitle('')).toBe('Branch');
});
