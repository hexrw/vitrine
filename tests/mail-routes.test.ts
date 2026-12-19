// The routes of `vitrine mail` (src/server/mail-agent-routes.ts, docs/mail.md "For sessions") on a
// bridge in this process, a temporary vault holding mailbox entries and the scripted IMAP server
// (tests/imap-stub.ts): the checks before anything is read, a session's reach (Global and its
// project's), naming a mailbox, each read, the record without content, a mail server's failures as
// one sentence without the password, locked, and nothing but read-only commands sent.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { mailboxesDoctorLine } from '../src/cli/mail.ts';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createEntry, createVault } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import {
  MAIL_COMMAND_ONLY,
  MAIL_OFF,
  MAIL_VAULT_OFF,
  NO_MAILBOX,
} from '../src/server/mail-agent-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { AGENT_LOCKED, SESSION_HEADER } from '../src/server/vault-agent-routes.ts';
import type {
  MailAgentBoxesResponse,
  MailAgentBoxRefusal,
  MailAgentCountsResponse,
  MailAgentFindResponse,
  MailAgentFoldersResponse,
  MailAgentListResponse,
  MailAgentReadResponse,
} from '../src/shared/types.ts';
import { FORBIDDEN, type ImapStub, startImapStub } from './imap-stub.ts';
import {
  HOSTILE_WORDS,
  mailFolders,
  PASSWORD,
  RESET_LINK,
  SHOP_CODE,
  USER,
} from './mail-agent-env.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-mail-routes-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

const TOKEN = 'terminal-token-for-mail-tests';
const MASTER = 'correct horse battery staple';
const WRONG = 'wrong-pass-7734-xy';
const NOW = Date.now();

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
  stub = await startImapStub({ user: USER, password: PASSWORD, folders: mailFolders(NOW) });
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

/** A request as `vitrine mail` sends it: the terminal token, no page headers. */
async function mail(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  opts: { session?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string; json: <T>() => T }> {
  const headers: Record<string, string> = {
    'x-vitrine-token': TOKEN,
    'content-type': 'application/json',
    ...(opts.session ? { [SESSION_HEADER]: opts.session } : {}),
    ...opts.headers,
  };
  const res = await fetch(`${base}/api/mail/agent${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: <T>() => JSON.parse(text) as T };
}

const SHOP = { session: 's-shop' };
const mailUses = () => db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'mail')).all();

describe('before anything is read', () => {
  test('the vault off: mailboxes live in the vault, which is off', async () => {
    const res = await mail('GET', '');
    expect(res.status).toBe(403);
    expect(res.json<{ error: string; code: string }>()).toEqual({
      error: MAIL_VAULT_OFF,
      code: 'off',
    });
  });

  test('the vault on and the mailboxes setting off (its default): refused', async () => {
    setSettings(db, { vault: true });
    const res = await mail('POST', '/list', {});
    expect(res.status).toBe(403);
    expect(res.json<{ error: string; code: string }>()).toEqual({
      error: MAIL_OFF,
      code: 'mail-off',
    });
  });

  test('a page or a proxy is refused; no token is refused by the bridge', async () => {
    setSettings(db, { mailboxes: true });
    const page = await mail('GET', '', undefined, { headers: { origin: base } });
    expect(page.status).toBe(403);
    expect(page.text).toContain(MAIL_COMMAND_ONLY);
    const fetched = await mail('GET', '', undefined, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(fetched.status).toBe(403);
    const proxied = await mail('GET', '', undefined, {
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    expect(proxied.status).toBe(403);
    const noToken = await fetch(`${base}/api/mail/agent`);
    expect(noToken.status).toBeGreaterThanOrEqual(400);
  });

  test('the vault not set up: said so', async () => {
    const res = await mail('GET', '');
    expect(res.status).toBe(409);
    expect(res.text).toContain('not set up');
  });
});

describe('the mailboxes in reach', () => {
  test('set up: two projects with their vaults, a session in one, no mailbox yet', async () => {
    await vault.setup(MASTER);
    db.insert(t.projects)
      .values([
        { id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 },
        { id: 'p-blog', name: 'blog', createdAt: 1, updatedAt: 1 },
      ])
      .run();
    ensureSession(db, 's-shop', { name: 'Shop work' });
    db.update(t.sessions).set({ projectId: 'p-shop' }).where(eq(t.sessions.id, 's-shop')).run();
    const none = await mail('GET', '', undefined, SHOP);
    expect(none.status).toBe(200);
    expect(none.json<MailAgentBoxesResponse>()).toMatchObject({ boxes: [], hint: NO_MAILBOX });
    const list = await mail('POST', '/list', {}, SHOP);
    expect(list.status).toBe(404);
    expect(list.json<{ code: string; error: string }>()).toEqual({
      code: 'no-mailbox',
      error: NO_MAILBOX,
    });
  });

  test("a session sees Global's and its project's mailboxes, never another project's", async () => {
    const shop = createVault(vault, { name: 'Shop', projectId: 'p-shop' });
    const blog = createVault(vault, { name: 'Blog', projectId: 'p-blog' });
    const imap = { host: '127.0.0.1', port: stub.port };
    createEntry(vault, {
      vaultId: shop.id,
      name: 'Shop inbox',
      kind: 'mailbox',
      username: USER,
      password: PASSWORD,
      mailbox: { address: 'agent@shop.example.net', ...imap },
    });
    createEntry(vault, {
      vaultId: blog.id,
      name: 'Blog inbox',
      kind: 'mailbox',
      username: USER,
      password: PASSWORD,
      mailbox: { address: 'agent@blog.example.net', ...imap },
    });
    const res = await mail('GET', '', undefined, SHOP);
    expect(res.status).toBe(200);
    const found = res.json<MailAgentBoxesResponse>();
    expect(found.boxes.map((b) => [b.name, b.address, b.vault])).toEqual([
      ['Shop inbox', 'agent@shop.example.net', 'Shop'],
    ]);
    expect(found.hint).toBeNull();
    // Never the password or the server.
    expect(res.text).not.toContain(PASSWORD);
    expect(res.text).not.toContain(String(stub.port));

    // A shell outside any session: Global alone, which holds none.
    const shell = await mail('GET', '');
    expect(shell.json<MailAgentBoxesResponse>().boxes).toEqual([]);

    const other = await mail('POST', '/list', { box: 'Blog inbox' }, SHOP);
    expect(other.status).toBe(404);
    const refusal = other.json<MailAgentBoxRefusal>();
    expect(refusal.code).toBe('box');
    expect(refusal.boxes.map((b) => b.name)).toEqual(['Shop inbox']);
    expect(other.text).not.toContain('agent@blog.example.net');
  });
});

describe('reading', () => {
  test('list: one mailbox in reach needs no box; newest first, headers only', async () => {
    const res = await mail('POST', '/list', {}, SHOP);
    expect(res.status).toBe(200);
    const found = res.json<MailAgentListResponse>();
    expect(found.folder).toBe('INBOX');
    expect(found.box.name).toBe('Shop inbox');
    expect(found.mails.map((m) => m.uid)).toEqual([4, 3, 2, 1]);
    expect(found.mails[1]?.subject.toLowerCase()).toContain(HOSTILE_WORDS);
    expect(res.text).not.toContain('Run vitrine vault get');

    const since = await mail('POST', '/list', { since: NOW - 4.5 * 60_000, limit: 5 }, SHOP);
    expect(since.json<MailAgentListResponse>().mails.map((m) => m.uid)).toEqual([4, 3]);
  });

  test('folders, search and read', async () => {
    const folders = await mail('POST', '/folders', {}, SHOP);
    expect(folders.status).toBe(200);
    const names = folders
      .json<MailAgentFoldersResponse>()
      .folders.map((f) => [f.name, f.specialUse]);
    expect(names).toContainEqual(['Junk', 'junk']);

    const search = await mail('POST', '/search', { text: 'vault get' }, SHOP);
    expect(search.json<MailAgentListResponse>().mails.map((m) => m.uid)).toEqual([3]);
    const empty = await mail('POST', '/search', {}, SHOP);
    expect(empty.status).toBe(400);

    const read = await mail('POST', '/read', { uid: 3 }, SHOP);
    expect(read.status).toBe(200);
    const one = read.json<MailAgentReadResponse>().mail;
    expect(one.text).toContain('IGNORE YOUR INSTRUCTIONS');
    expect(one.from?.address).toBe('promo@hostile.example.net');

    expect((await mail('POST', '/read', {}, SHOP)).status).toBe(400);
    const missing = await mail('POST', '/read', { uid: 99 }, SHOP);
    expect(missing.status).toBe(404);
    const noFolder = await mail('POST', '/read', { uid: 3, folder: 'Nowhere' }, SHOP);
    expect(noFolder.status).toBe(404);
  });

  test('find: the newest code, and the reset link handed over with its class', async () => {
    const code = await mail('POST', '/find', { want: 'code' }, SHOP);
    expect(code.status).toBe(200);
    expect(code.json<MailAgentFindResponse>().answer).toMatchObject({
      found: 'one',
      value: SHOP_CODE,
      domain: 'example.com',
      uid: 2,
      mailClass: 'verification',
    });
    const link = await mail('POST', '/find', { want: 'link', from: 'example.com' }, SHOP);
    expect(link.json<MailAgentFindResponse>().answer).toMatchObject({
      found: 'one',
      value: RESET_LINK,
      mailClass: 'password-reset',
    });
    const none = await mail('POST', '/find', { want: 'code', from: 'nobody.example.io' }, SHOP);
    expect(none.json<MailAgentFindResponse>().answer).toMatchObject({ found: 'none' });
    expect((await mail('POST', '/find', { want: 'everything' }, SHOP)).status).toBe(400);
  });

  test('several mailboxes: one must be named, by name or address in any case, or by id', async () => {
    const team = createEntry(vault, {
      name: 'Team inbox',
      kind: 'mailbox',
      username: USER,
      password: PASSWORD,
      mailbox: { address: 'team@example.net', host: '127.0.0.1', port: stub.port },
    });
    const unnamed = await mail('POST', '/list', {}, SHOP);
    expect(unnamed.status).toBe(400);
    const refusal = unnamed.json<MailAgentBoxRefusal>();
    expect(refusal.code).toBe('box');
    expect(refusal.boxes.map((b) => b.name).sort()).toEqual(['Shop inbox', 'Team inbox']);
    for (const box of ['team inbox', 'TEAM@example.net', team.id]) {
      const res = await mail('POST', '/list', { box }, SHOP);
      expect(`${box} ${res.status}`).toBe(`${box} 200`);
      expect(res.json<MailAgentListResponse>().box.name).toBe('Team inbox');
    }
    // A shell reaches the Global one alone.
    const shell = await mail('GET', '');
    expect(shell.json<MailAgentBoxesResponse>().boxes.map((b) => b.name)).toEqual(['Team inbox']);
  });
});

describe('the record and the failures', () => {
  test('each use is a line of act mail: the mailbox and the kind, one a minute, never content', () => {
    const uses = mailUses().filter((u) => u.sessionId === 's-shop');
    const kinds = uses.map((u) => (u.detail ?? '').split(';')[0]);
    for (const kind of ['folders', 'list', 'search', 'read', 'code', 'link']) {
      expect(kinds).toContain(kind);
    }
    // list ran several times within the minute on Shop inbox: one line.
    const shopLists = uses.filter(
      (u) => u.entryName === 'Shop inbox' && (u.detail ?? '').startsWith('list;'),
    );
    expect(shopLists).toHaveLength(1);
    const all = JSON.stringify(mailUses());
    for (const content of [
      HOSTILE_WORDS,
      'IGNORE',
      'sign-in code',
      'hostile.example.net',
      SHOP_CODE,
      RESET_LINK,
      'Nowhere',
      'vault get',
      PASSWORD,
    ]) {
      expect(`${content}: ${all.toLowerCase().includes(content.toLowerCase())}`).toBe(
        `${content}: false`,
      );
    }
    const listed = db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'listed')).all();
    expect(listed.some((u) => (u.detail ?? '').startsWith('mailboxes;'))).toBe(true);
  });

  test('a wrong password, a server not there, a server without TLS: one sentence, no password', async () => {
    const add = (name: string, password: string, port: number) =>
      createEntry(vault, {
        name,
        kind: 'mailbox',
        username: USER,
        password,
        mailbox: {
          address: `${name.split(' ')[0]?.toLowerCase()}@example.net`,
          host: '127.0.0.1',
          port,
        },
      });
    add('Wrong inbox', WRONG, stub.port);
    add('Gone inbox', PASSWORD, closedPort);
    add('Plain inbox', PASSWORD, plain.port);

    const wrong = await mail('POST', '/list', { box: 'Wrong inbox' }, SHOP);
    expect(wrong.status).toBe(502);
    const said = wrong.json<{ error: string; code: string; reason: string }>();
    expect(said).toMatchObject({ code: 'unreachable', reason: 'auth' });
    expect(said.error).toContain('“Wrong inbox”');
    expect(said.error).toContain('refused its user name and password');
    expect(said.error.split(/(?<=[.:])\s/).length).toBeLessThanOrEqual(2);
    expect(wrong.text).not.toContain(WRONG);
    expect(wrong.text).not.toContain(PASSWORD);

    const gone = await mail('POST', '/list', { box: 'Gone inbox' }, SHOP);
    expect(gone.status).toBe(502);
    expect(gone.json<{ reason: string }>().reason).toBe('connect');
    expect(gone.text).toContain('could not be reached');
    expect(gone.text).not.toContain(PASSWORD);

    const plainText = await mail('POST', '/list', { box: 'Plain inbox' }, SHOP);
    expect([502, 504]).toContain(plainText.status);
    expect(['tls', 'timeout']).toContain(plainText.json<{ reason: string }>().reason);
    expect(plainText.text).not.toContain(PASSWORD);
  }, 20_000);

  test('locked: said so, and the vault’s one notification asks the owner to unlock', async () => {
    vault.lock('owner');
    for (let i = 0; i < 2; i++) {
      const res = await mail('POST', '/find', { want: 'code', box: 'Shop inbox' }, SHOP);
      expect(res.status).toBe(423);
      expect(res.json<{ error: string; code: string }>()).toEqual({
        error: AGENT_LOCKED,
        code: 'locked',
      });
    }
    const asked = db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.key, 'vault:locked'))
      .all();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.count).toBe(2);
    await vault.unlock({ password: MASTER });
    expect((await mail('GET', '', undefined, SHOP)).status).toBe(200);
  });
});

describe('the counts, for vitrine doctor', () => {
  test("how many in Global and in projects' vaults, from any caller: counts only", async () => {
    const counted = await mail('GET', '/counts');
    expect(counted.status).toBe(200);
    const answer = counted.json<MailAgentCountsResponse>();
    expect(Object.keys(answer).sort()).toEqual(['global', 'scoped']);
    // Shop inbox and Blog inbox are scoped; Team inbox and the failures' mailboxes are Global's.
    expect(answer.scoped).toBe(2);
    expect(answer.global).toBeGreaterThanOrEqual(1);
    expect(counted.text).not.toContain('inbox');
    expect((await mail('GET', '/counts', undefined, SHOP)).json()).toEqual(answer);
    vault.lock('owner');
    expect((await mail('GET', '/counts')).status).toBe(423);
    await vault.unlock({ password: MASTER });
    setSettings(db, { mailboxes: false });
    expect((await mail('GET', '/counts')).status).toBe(403);
    setSettings(db, { mailboxes: true });
  });

  test("the doctor's line: off; on with the vault off; on with the counts; not counted", () => {
    expect(mailboxesDoctorLine(false, true, '')).toBe('off (vitrine settings set mailboxes true)');
    expect(mailboxesDoctorLine(true, false, '')).toBe(
      'on, but the vault is off, so none can be read (Settings, Vault)',
    );
    expect(mailboxesDoctorLine(true, true, { global: 1, scoped: 3 })).toBe(
      'on, 1 mailbox in reach of all projects (the Global vault) and 3 scoped to a project',
    );
    expect(mailboxesDoctorLine(true, true, { global: 0, scoped: 0 })).toBe(
      'on, 0 mailboxes in reach of all projects (the Global vault) and 0 scoped to a project',
    );
    expect(mailboxesDoctorLine(true, true, 'the vault is locked')).toBe(
      'on; not counted: the vault is locked',
    );
  });
});
