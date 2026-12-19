// The Vault page's Test of a mailbox (src/server/vault-routes.ts, src/core/mail/check.ts,
// docs/mail.md "The owner's side") on a bridge in this process, a temporary vault and the scripted
// IMAP server (tests/imap-stub.ts): the dialog's typed sign-in and a stored entry's, reached with
// the folders' count and the newest mail's time, a wrong password, a server not reached, TLS
// refused, a provider not supported yet, the page-only checks, the record, and never a mail's
// sender, subject or text in any answer or line of the record.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { createEntry } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { VaultMailboxTestResponse } from '../src/shared/types.ts';
import { FORBIDDEN, type ImapStub, type StubFolder, startImapStub } from './imap-stub.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-mailbox-test-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

const TOKEN = 'terminal-token-for-mailbox-tests';
const MASTER = 'correct horse battery staple';
const USER = 'owner';
const PASSWORD = 'app-pass-3318-kv';
const WRONG = 'wrong-pass-6620-qt';
const ADDRESS = 'owner@mail.example.net';
/** What a mail holds; none of it may reach an answer or the record. */
const MARKER_SUBJECT = 'Marker subject 7731 zebra';
const MARKER_SENDER = 'marker-sender@letters.example.org';
const MARKER_BODY = 'Marker body words 5521 quince';
const MARKERS = [MARKER_SUBJECT, MARKER_SENDER, MARKER_BODY, 'letters.example.org'];
/** Whole seconds: INTERNALDATE carries no milliseconds. */
const NEWEST = Math.floor(Date.now() / 1000) * 1000 - 60_000;

const crlf = (lines: string[]) => `${lines.join('\r\n')}\r\n`;
const mail = (subject: string, body: string) =>
  crlf([
    `From: Marker <${MARKER_SENDER}>`,
    `To: ${ADDRESS}`,
    `Subject: ${subject}`,
    'Date: Fri, 18 Dec 2026 10:00:00 +0000',
    'Message-ID: <m-7731@letters.example.org>',
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
  ]);

const FOLDERS: StubFolder[] = [
  {
    name: 'INBOX',
    flags: ['\\HasNoChildren'],
    mails: [
      { uid: 1, raw: mail('Older mail', 'older'), internalDate: NEWEST - 86_400_000 },
      { uid: 2, raw: mail(MARKER_SUBJECT, MARKER_BODY), internalDate: NEWEST },
    ],
  },
  { name: 'Sent', flags: ['\\HasNoChildren', '\\Sent'], mails: [] },
  { name: 'Junk', flags: ['\\HasNoChildren', '\\Junk'], mails: [] },
];

const db = open(join(ROOT, 'vitrine.db'));
const vault = new Vault({
  dir: join(ROOT, 'data', 'vault'),
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
let stub: ImapStub;
let plain: ImapStub;
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';
/** A port nothing listens on. */
let closedPort = 0;

beforeAll(async () => {
  stub = await startImapStub({ user: USER, password: PASSWORD, folders: FOLDERS });
  plain = await startImapStub({ user: USER, password: PASSWORD, folders: [], plain: true });
  const gone = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  closedPort = gone.port;
  gone.stop(true);
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    token: () => TOKEN,
    vault,
    vaultFindSession: async () => null,
    mailImap: { ca: stub.ca, deadlineMs: 5000 },
  });
  const b = bridge;
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: b.websocket,
    fetch: (req, srv) => b.fetch(req, srv) ?? new Response('upgraded'),
  });
  base = `http://127.0.0.1:${server.port}`;
  // The vault on; the `mailboxes` setting stays off (its default): Test is the owner's anyway.
  setSettings(db, { vault: true });
  await vault.setup(MASTER);
});

afterAll(async () => {
  // Nothing the reader wrote could change a mailbox or mark a mail read.
  expect(stub.violations).toEqual([]);
  expect(FORBIDDEN.test(stub.received())).toBe(false);
  await stub.close();
  await plain.close();
  server?.stop(true);
  bridge?.close();
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

/** A request as this board's page sends it, with any header changed or dropped (null). */
async function send(
  path: string,
  body: unknown,
  headers: Record<string, string | null> = {},
): Promise<{ status: number; text: string; json: <T>() => T }> {
  const all: Record<string, string | null> = {
    'x-vitrine-token': TOKEN,
    'sec-fetch-site': 'same-origin',
    origin: base,
    'content-type': 'application/json',
    ...headers,
  };
  const given: Record<string, string> = {};
  for (const [key, value] of Object.entries(all)) if (value !== null) given[key] = value;
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: given,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: <T>() => JSON.parse(text) as T };
}

const typed = (over: Record<string, unknown> = {}) =>
  send('/api/vault/mailbox-test', {
    address: ADDRESS,
    host: '127.0.0.1',
    port: stub.port,
    username: USER,
    password: PASSWORD,
    ...over,
  });

const mailUses = () => db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'mail')).all();

const holdsMail = (text: string) => MARKERS.some((m) => text.includes(m));

const NOT_REACHED = { reached: false, folders: null, newest: null };

describe('the dialog’s typed sign-in', () => {
  test('reached: the folders’ count and the newest mail’s time, nothing of the mail', async () => {
    const res = await typed();
    expect(res.status).toBe(200);
    expect(res.json<VaultMailboxTestResponse>()).toEqual({
      reached: true,
      folders: 3,
      newest: NEWEST,
      reason: null,
    });
    expect(holdsMail(res.text)).toBe(false);
    expect(res.text).not.toContain(PASSWORD);
    // The newest mail's headers were asked for and read by the server, never answered.
    expect(stub.commands.some((c) => /UID FETCH/i.test(c))).toBe(true);
  });

  test('a wrong password: auth, without the password', async () => {
    const res = await typed({ password: WRONG });
    expect(res.status).toBe(200);
    expect(res.json<VaultMailboxTestResponse>()).toEqual({ ...NOT_REACHED, reason: 'auth' });
    expect(res.text).not.toContain(WRONG);
  });

  test('a port nothing listens on: connect', async () => {
    const res = await typed({ port: closedPort });
    expect(res.json<VaultMailboxTestResponse>()).toEqual({ ...NOT_REACHED, reason: 'connect' });
  });

  test('a server without TLS: tls (or timeout, should the handshake hang)', async () => {
    const res = await typed({ port: plain.port });
    const answer = res.json<VaultMailboxTestResponse>();
    expect(answer.reached).toBe(false);
    expect(['tls', 'timeout']).toContain(answer.reason ?? '');
  });

  test('a provider the presets mark not yet is refused before any connection', async () => {
    const before = stub.commands.length;
    const res = await send('/api/vault/mailbox-test', {
      address: 'someone@outlook.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('Microsoft');
    expect(stub.commands.length).toBe(before);
  });

  test('no password, no address or a bad port: 400, nothing connects', async () => {
    const before = stub.commands.length;
    expect((await typed({ password: '' })).status).toBe(400);
    expect((await typed({ address: 'not an address' })).status).toBe(400);
    expect((await typed({ port: 70_000 })).status).toBe(400);
    expect(
      (await send('/api/vault/mailbox-test', { address: 'me@unknown.example', password: 'x' }))
        .status,
    ).toBe(400);
    expect(stub.commands.length).toBe(before);
  });

  test('nothing typed is recorded', () => {
    expect(mailUses()).toEqual([]);
  });
});

describe('a stored mailbox entry', () => {
  let boxId = '';
  let loginId = '';

  test('reached with its stored sign-in; recorded as the page’s mail act, detail test', async () => {
    boxId = createEntry(vault, {
      name: 'Owner inbox',
      kind: 'mailbox',
      username: USER,
      password: PASSWORD,
      mailbox: { address: ADDRESS, host: '127.0.0.1', port: stub.port },
    }).id;
    const res = await send(`/api/vault/entries/${boxId}/test`, {});
    expect(res.status).toBe(200);
    expect(res.json<VaultMailboxTestResponse>()).toEqual({
      reached: true,
      folders: 3,
      newest: NEWEST,
      reason: null,
    });
    expect(holdsMail(res.text)).toBe(false);
    const uses = mailUses();
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ who: 'page', entryId: boxId, detail: 'test', outcome: 'ok' });
    expect(holdsMail(JSON.stringify(uses))).toBe(false);
  });

  test('a port and a user name given over the stored ones', async () => {
    const away = await send(`/api/vault/entries/${boxId}/test`, { port: closedPort });
    expect(away.json<VaultMailboxTestResponse>()).toEqual({ ...NOT_REACHED, reason: 'connect' });
    const stranger = await send(`/api/vault/entries/${boxId}/test`, { username: 'someone-else' });
    expect(stranger.json<VaultMailboxTestResponse>()).toEqual({ ...NOT_REACHED, reason: 'auth' });
    expect(holdsMail(JSON.stringify(mailUses()))).toBe(false);
  });

  test('a bad port given is refused before the sign-in is taken: nothing recorded', async () => {
    const before = mailUses().length;
    const res = await send(`/api/vault/entries/${boxId}/test`, { port: 'many' });
    expect(res.status).toBe(400);
    expect(mailUses().length).toBe(before);
  });

  test('a login is not a mailbox, an unknown id is not found: 404, nothing recorded', async () => {
    loginId = createEntry(vault, { name: 'Staging admin', password: PASSWORD }).id;
    const before = mailUses().length;
    expect((await send(`/api/vault/entries/${loginId}/test`, {})).status).toBe(404);
    expect((await send('/api/vault/entries/no-such-entry/test', {})).status).toBe(404);
    expect(mailUses().length).toBe(before);
  });

  test('only this board’s page: no Sec-Fetch-Site or a proxy header is refused', async () => {
    const bare = await send(`/api/vault/entries/${boxId}/test`, {}, { 'sec-fetch-site': null });
    expect(bare.status).toBe(403);
    const proxied = await send('/api/vault/mailbox-test', {}, { 'x-forwarded-for': '203.0.113.9' });
    expect(proxied.status).toBe(403);
  });

  test('locked: 423 for both, nothing connects', async () => {
    vault.lock('owner');
    const before = stub.commands.length;
    expect((await send(`/api/vault/entries/${boxId}/test`, {})).status).toBe(423);
    expect((await typed()).status).toBe(423);
    expect(stub.commands.length).toBe(before);
  });

  test('the setting off: 403 before anything', async () => {
    setSettings(db, { vault: false });
    expect((await typed()).status).toBe(403);
  });
});
