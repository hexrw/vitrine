// Start fresh from the handoff (src/server/fresh.ts), asked for through the bridge with a fake
// daemon: what the new session starts with, what is refused, and that the other one is only read.
// Who may ask is in tests/gate.test.ts and tests/owner-only.test.ts.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { freshFacts } from '../src/core/fresh.ts';
import { createHosted, type HostedRow } from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { createRecord } from '../src/core/records.ts';
import { resetSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { NO_HANDOFF } from '../src/server/fresh.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { startOptionsRecord } from '../src/shared/start-options.ts';
import type { HostedFreshResponse } from '../src/shared/types.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';
import { jsonl } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-fresh-route-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const shop = join(root, 'shop');
const handoffs = join(shop, '.claude', 'handoffs');
const transcripts = join(root, 'claude', 'projects', encodeCwd(shop));
for (const folder of [handoffs, transcripts]) mkdirSync(folder, { recursive: true });
writeFileSync(
  join(root, 'claude', '.claude.json'),
  JSON.stringify({ projects: { [shop]: { hasTrustDialogAccepted: true } } }),
);
const db = open();
const TOKEN = 'fresh-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => undefined,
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

let n = 0;
let sid = '';
let from: HostedRow;

beforeEach(() => {
  resetSettings(db, null);
  daemon.sessions.clear();
  daemon.asked.length = 0;
  daemon.creates = (params) =>
    createHosted(db, {
      cwd: params.cwd,
      title: params.title ?? null,
      backing: params.backing ?? 'terminal',
      state: 'running',
      origin: 'new',
    });
  sid = `${String(++n).padStart(8, 'a')}-7777-4000-8000-000000000000`;
  ensureSession(db, sid, { cwd: shop, name: 'Cart prices' });
  from = createHosted(db, {
    cwd: shop,
    title: 'Cart prices',
    claudeSessionId: sid,
    state: 'sleeping',
    origin: 'new',
    startOptions: startOptionsRecord({ effort: 'high' }),
  });
  daemon.add(from);
  writeFileSync(
    join(transcripts, `${sid}.jsonl`),
    jsonl([
      {
        type: 'assistant',
        uuid: `cccccccc-7777-4000-8000-${String(n).padStart(12, '0')}`,
        parentUuid: null,
        isSidechain: false,
        timestamp: '2026-12-01T09:00:00.000Z',
        cwd: shop,
        sessionId: sid,
        message: {
          model: 'claude-opus-5-5',
          id: 'm1',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Rounded.' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 40, output_tokens: 10 },
        },
      },
    ]),
  );
});

async function fresh(ref: string) {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions/${ref}/fresh`, {
    method: 'POST',
    headers: { 'x-vitrine-token': TOKEN, 'content-type': 'application/json' },
    body: '{}',
  });
  return {
    status: res.status,
    body: (await res.json()) as Partial<HostedFreshResponse> & { error?: string },
  };
}
const created = () => daemon.calls('create').at(-1)?.params;

test('starts in the same folder, with its model and start options, on the handoff and the open goals', async () => {
  const handoff = join(handoffs, `2026-12-01-0910-${sid.slice(0, 8)}.md`);
  writeFileSync(handoff, '# Handoff\nThe total is still wrong.\n');
  createRecord(db, sid, { kind: 'goal', text: 'The cart rounds its total once' }, 'agent');
  const transcript = readFileSync(join(transcripts, `${sid}.jsonl`), 'utf8');
  const { status, body } = await fresh(from.id);
  expect(body.error).toBeUndefined();
  expect(status).toBe(201);
  expect(created()).toMatchObject({
    cwd: shop,
    title: 'Cart prices (fresh)',
    model: 'claude-opus-5-5',
    startOptions: { effort: 'high' },
  });
  // A new conversation: nothing is resumed.
  expect(created()?.resume ?? null).toBeNull();
  const prompt = String(created()?.prompt);
  expect(prompt).toContain(`Its handoff: ${handoff}: read it first.`);
  expect(prompt).toContain('Its goal: The cart rounds its total once');
  expect(body.from).toBe(sid);
  expect(freshFacts(db, sid).continuedIn).toMatchObject({ hostedId: body.session?.id });
  // The other one stays as it was: nothing typed, nothing woken, nothing written.
  expect(daemon.asked.map((a) => a.method)).not.toContain('prompt');
  expect(daemon.asked.map((a) => a.method)).not.toContain('wake');
  expect(readFileSync(join(transcripts, `${sid}.jsonl`), 'utf8')).toBe(transcript);
});

test('without a handoff nothing starts, and it says so', async () => {
  const { status, body } = await fresh(from.id);
  expect(status).toBe(409);
  expect(body.error).toBe(NO_HANDOFF);
  expect(created()).toBeUndefined();
  expect(freshFacts(db, sid)).toEqual({});
});

test('no such session', async () => {
  expect((await fresh('nothing-here')).status).toBe(404);
});
