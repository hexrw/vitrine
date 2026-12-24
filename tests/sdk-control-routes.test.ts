// The routes only a session through the Agent SDK takes, with the fake daemon: its permission mode
// and model changed (what each refuses and to whom, the daemon's words passed through), and a
// prompt with images as content blocks (their order, their limits, once per press, Send now).
// Nothing runs claude.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveAttachment } from '../src/core/attachments.ts';
import { open } from '../src/core/db.ts';
import { createHosted, deleteHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import {
  CONTROL_NEEDS_SDK,
  IMAGES_NEED_SDK,
  NO_SUCH_IMAGE,
} from '../src/server/sdk-control-routes.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import { imagesRefusal, PROMPT_IMAGES, remoteModeRefusal } from '../src/shared/sdk-control.ts';
import { RESTART_FIRST, SDK_NO_BYPASS } from '../src/shared/start-options.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-sdk-control-')));
const home = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = join(root, 'data');
const db = open();
const TOKEN = 'sdk-control-token';
const BOARD = 'sdk-control-board-token';
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const chat = new ChatLive();
const bridge = new TerminalBridge({
  db,
  host: '127.0.0.1',
  socket: daemon.socket,
  token: () => TOKEN,
  boardToken: () => BOARD,
  // This process asks as the owner's page does; owner-only.test.ts asks as a session.
  vaultFindSession: async () => null,
  chat,
  ownFeatures: [SDK_FEATURE, 'start-options'],
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  websocket: bridge.websocket,
  fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
});

let row: HostedRow;
let terminal: HostedRow;

/** The status, then the error's words or null; `away`: a caller beyond this machine. */
async function ask(
  id: string,
  route: 'control' | 'send',
  body: unknown,
  away = false,
): Promise<[number, string | null]> {
  const url = `http://127.0.0.1:${server.port}/api/hosted-sessions/${id}/sdk/${route}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Vitrine-Token': TOKEN,
      ...(away ? { 'X-Forwarded-For': '203.0.113.9', 'X-Vitrine-Board-Token': BOARD } : {}),
    },
    body: JSON.stringify(body),
  });
  const said = (await res.json()) as { error?: string };
  return [res.status, said.error ?? null];
}

beforeEach(() => {
  daemon.features = ['start-options', SDK_FEATURE];
  daemon.unknown.clear();
  daemon.refuses.clear();
  daemon.sessions.clear();
  if (row) deleteHosted(db, row.id);
  if (terminal) deleteHosted(db, terminal.id);
  const made = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
  row = updateHosted(db, made.id, { backing: 'chat' }) ?? made;
  terminal = createHosted(db, { cwd: root, state: 'running', origin: 'new' });
  daemon.add(row);
  daemon.add(terminal);
  daemon.asked.length = 0;
});

afterAll(() => {
  chat.close();
  bridge.close();
  server.stop(true);
  daemon.stop();
  if (home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = home;
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const mode = (value: unknown, away = false) =>
  ask(row.id, 'control', { method: 'setPermissionMode', value }, away);
const model = (value: unknown, away = false) =>
  ask(row.id, 'control', { method: 'setModel', value }, away);
const controls = () => daemon.calls('sdkControl').map((a) => [a.params.method, a.params.args]);

describe('the mode and the model', () => {
  test('each goes to the daemon in the SDK’s own words', async () => {
    expect(await mode('plan')).toEqual([200, null]);
    expect(await mode('manual')).toEqual([200, null]);
    expect(await model('sonnet')).toEqual([200, null]);
    expect(await model('default')).toEqual([200, null]);
    expect(controls()).toEqual([
      ['setPermissionMode', ['plan']],
      ['setPermissionMode', ['default']],
      ['setModel', ['sonnet']],
      ['setModel', [null]],
    ]);
  });

  test('bypass is refused, and anything that is no mode, model or method', async () => {
    expect(await mode('bypassPermissions')).toEqual([409, SDK_NO_BYPASS]);
    for (const value of ['dontAsk', 'yolo', '', null, 1]) expect((await mode(value))[0]).toBe(400);
    for (const value of ['--flag', '', null]) expect((await model(value))[0]).toBe(400);
    expect((await ask(row.id, 'control', { method: 'stopTask', value: 't1' }))[0]).toBe(400);
    expect(controls()).toEqual([]);
  });

  test('away from the Mac only a mode that asks more; any model', async () => {
    expect(await mode('plan', true)).toEqual([200, null]);
    expect(await mode('manual', true)).toEqual([200, null]);
    expect(await mode('acceptEdits', true)).toEqual([403, remoteModeRefusal('acceptEdits')]);
    expect(await mode('auto', true)).toEqual([403, remoteModeRefusal('auto')]);
    expect(await mode('bypassPermissions', true)).toEqual([409, SDK_NO_BYPASS]);
    expect(await model('opus', true)).toEqual([200, null]);
    expect(controls()).toHaveLength(3);
    // At the Mac they are the owner's to choose.
    expect([await mode('acceptEdits'), await mode('auto')]).toEqual([
      [200, null],
      [200, null],
    ]);
  });

  test('a terminal, a refusal of the daemon’s and an older daemon: each in words', async () => {
    const body = { method: 'setPermissionMode', value: 'plan' };
    expect(await ask(terminal.id, 'control', body)).toEqual([409, CONTROL_NEEDS_SDK]);
    expect((await ask('nobody', 'control', body))[0]).toBe(404);
    daemon.refuses.set('sdkControl', 'The session does not run.');
    expect(await mode('plan')).toEqual([409, 'The session does not run.']);
    daemon.unknown.add('sdkControl');
    expect(await mode('plan')).toEqual([409, RESTART_FIRST]);
  });
});

/** A file that is a PNG by its first bytes, kept as the box's upload keeps one. */
const PNG = [0x89, 0x50, 0x4e, 0x47];
function image(bytes = 16): { name: string; data: string } {
  const file = new Uint8Array(bytes);
  file.set(PNG);
  const { name } = saveAttachment(row.id, file, 'shot.png');
  return { name, data: Buffer.from(file).toString('base64') };
}
const block = (data: string) => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data },
});
const sent = () => daemon.calls('sdkSend').map((a) => a.params);

describe('a prompt with images', () => {
  test('the text, then the images in their order; waiting its turn unless now', async () => {
    const [a, b] = [image(16), image(20)];
    const names = [b.name, a.name];
    expect(await ask(row.id, 'send', { text: 'What is wrong here?', images: names })).toEqual([
      200,
      null,
    ]);
    expect(await ask(row.id, 'send', { text: ' ', images: [a.name], now: true })).toEqual([
      200,
      null,
    ]);
    const text = { type: 'text', text: 'What is wrong here?' };
    expect(sent()).toEqual([
      { id: row.id, content: [text, block(b.data), block(a.data)], priority: 'next' },
      { id: row.id, content: [block(a.data)], priority: 'now' },
    ]);
  });

  test('one press is sent once', async () => {
    const body = { text: 'Look', images: [image().name], sendId: 'press-1' };
    await ask(row.id, 'send', body);
    await ask(row.id, 'send', body);
    expect(sent()).toHaveLength(1);
  });

  test('what is no image here, or too much, is refused in words and nothing is sent', async () => {
    const note = saveAttachment(row.id, new TextEncoder().encode('a note'), 'note.txt').name;
    const send = (images: unknown, text = 'Look') => ask(row.id, 'send', { text, images });
    expect(await send([note])).toEqual([409, NO_SUCH_IMAGE]);
    expect(await send(['20260101-000000-aaaaaaaa.png'])).toEqual([409, NO_SUCH_IMAGE]);
    expect(await send(['../../config.json'])).toEqual([409, NO_SUCH_IMAGE]);
    expect(await send([image(PROMPT_IMAGES.each + 1).name])).toEqual([
      400,
      `${imagesRefusal([PROMPT_IMAGES.each + 1])}.`,
    ]);
    // By its size alone, before its bytes say whether it is an image.
    const log = saveAttachment(row.id, new Uint8Array(PROMPT_IMAGES.each + 1).fill(97), 'log.txt');
    expect((await send([log.name]))[0]).toBe(400);
    const large = image(PROMPT_IMAGES.each).name;
    expect((await send([large, large, large]))[1]).toContain('together');
    const { name } = image();
    expect((await send(Array(PROMPT_IMAGES.count + 1).fill(name)))[0]).toBe(400);
    for (const images of [[1], 'shot.png', {}]) expect((await send(images))[0]).toBe(400);
    expect((await send([], ' '))[0]).toBe(400);
    expect(sent()).toEqual([]);
  });

  test('a terminal, a refusal of the daemon’s and an older daemon: each in words', async () => {
    const body = { text: 'Look', images: [image().name] };
    expect(await ask(terminal.id, 'send', body)).toEqual([409, IMAGES_NEED_SDK]);
    daemon.refuses.set('sdkSend', 'The session could not start.');
    expect(await ask(row.id, 'send', body)).toEqual([409, 'The session could not start.']);
    daemon.unknown.add('sdkSend');
    expect(await ask(row.id, 'send', body)).toEqual([409, RESTART_FIRST]);
  });

  test('a device may send one', async () => {
    expect((await ask(row.id, 'send', { text: 'Look', images: [image().name] }, true))[0]).toBe(
      200,
    );
  });
});
