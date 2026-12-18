// The vault page's routes on the terminals bridge (src/server/vault-routes.ts, docs/vault.md):
// off by default, owner-only, nothing named while locked, no secret in any answer but reveal.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { ProcessSession } from '../src/core/vault/caller.ts';
import { createEntry } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import {
  AGENT_COMMAND_ONLY,
  AGENT_LOCKED,
  AGENT_OFF,
  SESSION_HEADER,
} from '../src/server/vault-agent-routes.ts';
import { TOO_LARGE, VAULT_OFF, VAULT_PAGE_ONLY } from '../src/server/vault-routes.ts';
import type {
  VaultAgentCodeResponse,
  VaultAgentGetResponse,
  VaultAgentListResponse,
  VaultAgentRunResponse,
  VaultCodeResponse,
  VaultEntriesResponse,
  VaultEntryResponse,
  VaultExportResponse,
  VaultImportOpenResponse,
  VaultRevealResponse,
  VaultSetupResponse,
  VaultStatusResponse,
  VaultUsesResponse,
} from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-vault-routes-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

const TOKEN = 'terminal-token-for-tests';
const MASTER = 'correct horse battery staple';
const PASSWORD = 's3cret-Entry-Pa55word';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const NOTES = 'recovery codes: 1111-2222';
const FIELD_VALUE = 'pin-918273';
const SECRETS = [MASTER, PASSWORD, TOTP_SECRET, NOTES, FIELD_VALUE];

const db = open(join(ROOT, 'vitrine.db'));
const dir = join(ROOT, 'data', 'vault');
const vault = new Vault({
  dir,
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
/** The session the agent routes find above the connecting process; null: none found. */
let processSession: ProcessSession | null = null;
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';

beforeAll(() => {
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    token: () => TOKEN,
    vault,
    vaultFindSession: async () => processSession,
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

afterAll(() => {
  server?.stop(true);
  bridge?.close();
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

/** A request as this board's page sends it, with any header changed or dropped (null). */
async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string | null> = {},
): Promise<{ status: number; text: string; json: () => unknown }> {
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
    method,
    headers: given,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: () => JSON.parse(text) };
}

const holdsSecret = (text: string) => SECRETS.some((s) => text.includes(s));

describe('the vault routes', () => {
  test('with the setting off (the default) every route answers 403 and no file is made', async () => {
    for (const [method, path, body] of [
      ['GET', '/api/vault', undefined],
      ['POST', '/api/vault/setup', { password: MASTER }],
      ['POST', '/api/vault/unlock', { password: MASTER }],
      ['GET', '/api/vault/entries', undefined],
      ['GET', '/api/vault/uses', undefined],
    ] as const) {
      const res = await send(method, path, body);
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
      expect(res.json()).toEqual({ error: VAULT_OFF });
    }
    expect(existsSync(dir)).toBe(false);
  });

  test('set up, lock: while locked the status and the refusals name nothing', async () => {
    setSettings(db, { vault: true });
    const first = await send('GET', '/api/vault');
    expect(first.status).toBe(200);
    expect((first.json() as VaultStatusResponse).status).toMatchObject({
      setUp: false,
      unlocked: false,
    });

    expect((await send('POST', '/api/vault/setup', { password: 'short' })).status).toBe(400);
    const setup = await send('POST', '/api/vault/setup', { password: MASTER });
    expect(setup.status).toBe(201);
    const made = setup.json() as VaultSetupResponse;
    expect(made.recoveryKey).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
    expect(made.status).toMatchObject({ setUp: true, unlocked: true });
    expect(holdsSecret(setup.text)).toBe(false);
    expect((await send('POST', '/api/vault/setup', { password: MASTER })).status).toBe(409);

    const locked = await send('POST', '/api/vault/lock');
    expect((locked.json() as VaultStatusResponse).status.unlocked).toBe(false);
    const status = await send('GET', '/api/vault');
    expect(status.text.includes('Global')).toBe(false);
    for (const path of ['/api/vault/vaults', '/api/vault/entries', '/api/vault/uses']) {
      const res = await send('GET', path);
      expect(`${path} ${res.status}`).toBe(`${path} 423`);
      expect(res.text.includes('Global')).toBe(false);
      expect(res.json()).toMatchObject({ code: 'locked' });
    }
  });

  test('unlock: a wrong password is 401, the right one opens it', async () => {
    const wrong = await send('POST', '/api/vault/unlock', { password: 'not the master password' });
    expect(wrong.status).toBe(401);
    expect(wrong.json()).toMatchObject({ code: 'wrong-password' });
    expect(wrong.text.includes('not the master password')).toBe(false);
    expect((await send('POST', '/api/vault/unlock', {})).status).toBe(400);
    // A body over 4 MiB is refused before it is parsed.
    const huge = await send('POST', '/api/vault/unlock', { password: 'x'.repeat(5 * 1024 * 1024) });
    expect(huge.status).toBe(400);
    expect(huge.json()).toMatchObject({ error: TOO_LARGE, code: 'bad-input' });
    const right = await send('POST', '/api/vault/unlock', { password: MASTER });
    expect(right.status).toBe(200);
    expect((right.json() as VaultStatusResponse).status.unlocked).toBe(true);
  });

  let entryId = '';

  test('no list or change answer holds a secret; reveal and code are the only ways to a value', async () => {
    const added = await send('POST', '/api/vault/entries', {
      name: 'Staging admin',
      site: 'https://staging.example.com',
      username: 'me@example.com',
      password: PASSWORD,
      totp: TOTP_SECRET,
      notes: NOTES,
      fields: [{ name: 'PIN', value: FIELD_VALUE }],
    });
    expect(added.status).toBe(201);
    expect(holdsSecret(added.text)).toBe(false);
    entryId = (added.json() as VaultEntryResponse).entry.id;

    for (const path of [
      '/api/vault',
      '/api/vault/vaults',
      '/api/vault/entries',
      '/api/vault/entries?q=staging',
      `/api/vault/entries/${entryId}`,
      '/api/vault/uses',
    ]) {
      const res = await send('GET', path);
      expect(`${path} ${res.status}`).toBe(`${path} 200`);
      expect(holdsSecret(res.text)).toBe(false);
    }
    const changed = await send('PATCH', `/api/vault/entries/${entryId}`, { notes: NOTES });
    expect(changed.status).toBe(200);
    expect(holdsSecret(changed.text)).toBe(false);

    const reveal = await send('POST', `/api/vault/entries/${entryId}/reveal`, {
      field: 'password',
    });
    expect(reveal.status).toBe(200);
    expect((reveal.json() as VaultRevealResponse).value).toBe(PASSWORD);
    const field = await send('POST', `/api/vault/entries/${entryId}/reveal`, {
      field: 'field',
      name: 'PIN',
    });
    expect((field.json() as VaultRevealResponse).value).toBe(FIELD_VALUE);
    expect(
      (await send('POST', `/api/vault/entries/${entryId}/reveal`, { field: 'x' })).status,
    ).toBe(400);

    const code = await send('POST', `/api/vault/entries/${entryId}/code`);
    expect(code.status).toBe(200);
    const c = code.json() as VaultCodeResponse;
    expect(c.code).toMatch(/^\d{6}$/);
    expect(c).toMatchObject({ period: 30, digits: 6 });
    expect(holdsSecret(code.text)).toBe(false);
    // The open sheet asking again: answered and recorded as such.
    const again = await send('POST', `/api/vault/entries/${entryId}/code`, { refresh: true });
    expect(again.status).toBe(200);
    const asked = db
      .select()
      .from(t.vaultUses)
      .where(eq(t.vaultUses.entryId, entryId))
      .all()
      .find((u) => u.detail === 'asked again by the open page');
    expect(asked?.act).toBe('code');
  });

  test('a project vault needs a project the store knows', async () => {
    const res = await send('POST', '/api/vault/vaults', {
      name: 'Billing',
      projectId: 'no-such-project',
    });
    expect(res.status).toBe(404);
  });

  test('the record lists every act and no secret, in its answer and in the store', async () => {
    const res = await send('GET', `/api/vault/uses?entry=${entryId}`);
    const uses = (res.json() as VaultUsesResponse).uses;
    expect(uses.map((u) => u.act).reverse()).toEqual([
      'add',
      'change',
      'reveal',
      'reveal',
      'code',
      'code', // the open page asking again
    ]);
    const all = (await send('GET', '/api/vault/uses')).json() as VaultUsesResponse;
    expect(all.uses.some((u) => u.act === 'unlock' && u.outcome === 'refused')).toBe(true);
    db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(join(ROOT, 'vitrine.db')).toString('latin1');
    expect(holdsSecret(bytes)).toBe(false);
  });

  test('a request from elsewhere is refused: another site, a command, a proxy', async () => {
    const otherSite = await send('GET', '/api/vault', undefined, {
      origin: 'http://attacker.example.com',
    });
    expect(otherSite.status).toBe(403);
    const crossSite = await send('GET', '/api/vault/entries', undefined, {
      'sec-fetch-site': 'cross-site',
    });
    expect(crossSite.status).toBe(403);
    // The terminal token without a page's Sec-Fetch-Site: a command, not the page.
    const command = await send('GET', '/api/vault/entries', undefined, {
      'sec-fetch-site': null,
      origin: null,
    });
    expect(command.status).toBe(403);
    expect(command.json()).toEqual({ error: VAULT_PAGE_ONLY });
    const proxied = await send(
      'POST',
      `/api/vault/entries/${entryId}/reveal`,
      { field: 'password' },
      { 'x-forwarded-for': '203.0.113.9' },
    );
    expect(proxied.status).toBe(403);
    expect(holdsSecret(proxied.text)).toBe(false);
    const noToken = await send('GET', '/api/vault/entries', undefined, { 'x-vitrine-token': null });
    expect(noToken.status).toBe(403);
  });

  test('export: the master password again; csv answers values, vitrine a sealed file; recorded, never a value', async () => {
    await vault.unlock({ password: MASTER });
    const wrong = await send('POST', '/api/vault/export', {
      password: 'not the master password',
      format: 'csv',
    });
    expect(wrong.status).toBe(401);
    const csv = await send('POST', '/api/vault/export', { password: MASTER, format: 'csv' });
    expect(csv.status).toBe(200);
    const plain = csv.json() as VaultExportResponse;
    expect(plain.count).toBe(plain.entries?.length ?? -1);
    expect(plain.entries?.some((e) => e.password === PASSWORD)).toBe(true);

    const sealed = await send('POST', '/api/vault/export', {
      password: MASTER,
      format: 'vitrine',
      filePassword: 'the export file password',
    });
    expect(sealed.status).toBe(200);
    expect(holdsSecret(sealed.text)).toBe(false);
    const file = (sealed.json() as VaultExportResponse).file ?? '';
    const opened = await send('POST', '/api/vault/import/open', {
      file,
      password: 'the export file password',
    });
    expect(opened.status).toBe(200);
    expect((opened.json() as VaultImportOpenResponse).entries).toEqual(plain.entries ?? []);
    const notIt = await send('POST', '/api/vault/import/open', {
      file,
      password: 'not the file one',
    });
    expect(notIt.status).toBe(401);
    expect(
      (await send('POST', '/api/vault/export', { password: MASTER, format: 'zip' })).status,
    ).toBe(400);

    const rows = db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'export')).all();
    expect(rows.filter((r) => r.outcome === 'ok').map((r) => r.detail)).toEqual([
      `csv; ${plain.count} entries`,
      `vitrine; ${plain.count} entries`,
    ]);
    expect(holdsSecret(JSON.stringify(rows))).toBe(false);

    // A command, not the page: refused as every page route is; the sessions' routes have none.
    const command = await send(
      'POST',
      '/api/vault/export',
      { password: MASTER, format: 'csv' },
      { 'sec-fetch-site': null, origin: null },
    );
    expect(command.status).toBe(403);
    const session = await agent('POST', '/export', { password: MASTER, format: 'csv' });
    expect(session.status).not.toBe(200);
    expect(holdsSecret(session.text)).toBe(false);
  });

  test('import: a batch through the entries route, all or none, each add recorded as an import', async () => {
    const batch = await send('POST', '/api/vault/entries', {
      entries: [
        { name: 'Imported one', site: 'one.example.com' },
        { name: 'Imported two', totp: TOTP_SECRET },
      ],
      note: 'import',
    });
    expect(batch.status).toBe(201);
    const made = batch.json() as VaultEntriesResponse;
    expect(made.entries.map((e) => e.name)).toEqual(['Imported one', 'Imported two']);
    expect(holdsSecret(batch.text)).toBe(false);

    const refused = await send('POST', '/api/vault/entries', {
      entries: [{ name: 'Fine' }, { name: 'Bad', totp: 'not base32 !' }],
    });
    expect(refused.status).toBe(400);
    const said = refused.json() as { error: string; code: string };
    expect(said.code).toBe('bad-input');
    expect(said.error.startsWith('Entry 2: ')).toBe(true);
    const all = (await send('GET', '/api/vault/entries')).json() as VaultEntriesResponse;
    expect(all.entries.map((e) => e.name)).not.toContain('Fine');

    const adds = db
      .select()
      .from(t.vaultUses)
      .where(eq(t.vaultUses.act, 'add'))
      .all()
      .filter((r) => r.entryName?.startsWith('Imported'));
    expect(adds.map((r) => r.detail?.endsWith('import'))).toEqual([true, true]);
  });

  test('a new recovery key: the master password again, answered once; it opens the vault', async () => {
    const wrong = await send('POST', '/api/vault/recovery', {
      password: 'not the master password',
    });
    expect(wrong.status).toBe(401);
    expect((await send('POST', '/api/vault/recovery', { recoveryKey: 'AAAA-BBBB' })).status).toBe(
      400,
    );
    const made = await send('POST', '/api/vault/recovery', { password: MASTER });
    expect(made.status).toBe(200);
    const { recoveryKey } = made.json() as VaultSetupResponse;
    expect(recoveryKey.length).toBeGreaterThan(40);
    expect((await send('POST', '/api/vault/lock')).status).toBe(200);
    expect((await send('POST', '/api/vault/unlock', { recoveryKey })).status).toBe(200);
    const uses = db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'recovery-key')).all();
    expect(uses.filter((u) => u.outcome === 'ok')).toHaveLength(1);
    expect(holdsSecret(JSON.stringify(uses)) || JSON.stringify(uses).includes(recoveryKey)).toBe(
      false,
    );
  });

  test('the file changed on disk: 423 changed, nothing written over it, the status says so', async () => {
    await vault.unlock({ password: MASTER });
    const other = new Vault({ dir, cost: { N: 2 ** 14, r: 8, p: 1 }, tickMs: 0 });
    await other.unlock({ password: MASTER });
    createEntry(other, { name: 'Written elsewhere' });
    other.lock();
    const onDisk = readFileSync(join(dir, 'vault.json'), 'utf8');
    const res = await send('POST', '/api/vault/entries', { name: 'Would overwrite' });
    expect(res.status).toBe(423);
    expect(res.json()).toMatchObject({ code: 'changed' });
    expect(readFileSync(join(dir, 'vault.json'), 'utf8')).toBe(onDisk);
    const status = (await send('GET', '/api/vault')).json() as VaultStatusResponse;
    expect(status.status).toMatchObject({ unlocked: false, changedOnDisk: true });
    expect((await send('POST', '/api/vault/unlock', { password: MASTER })).status).toBe(200);
    const names = ((await send('GET', '/api/vault/entries')).json() as VaultEntriesResponse)
      .entries;
    expect(names.map((e) => e.name)).toContain('Written elsewhere');
  });

  test('wrong master passwords in a row: the next try waits, 429 saying how long', async () => {
    await send('POST', '/api/vault/lock');
    for (let i = 0; i < 3; i++) {
      const res = await send('POST', '/api/vault/unlock', { password: 'not the master password' });
      expect(res.status).toBe(401);
    }
    const soon = await send('POST', '/api/vault/unlock', { password: MASTER });
    expect(soon.status).toBe(429);
    expect(soon.json()).toMatchObject({ code: 'too-soon' });
    expect(soon.text).toContain('wait 1 s');
    const status = (await send('GET', '/api/vault')).json() as VaultStatusResponse;
    expect(status.status.retryAt ?? 0).toBeGreaterThan(Date.now());
    await Bun.sleep(1100);
    expect((await send('POST', '/api/vault/unlock', { password: MASTER })).status).toBe(200);
  });

  test('turning the setting off locks it and refuses again', async () => {
    setSettings(db, { vault: false });
    expect((await send('GET', '/api/vault/entries')).status).toBe(403);
    expect(vault.status().unlocked).toBe(false);
  });
});

// ------------------------------------------------------------------- the routes of `vitrine vault`

const SHOP_PASSWORD = 'shop-Pa55word-7781';
const BLOG_PASSWORD = 'blog-Pa55word-5521';
const MAIL_KEY = 'mail-api-key-3141592';
const AGENT_SECRETS = [...SECRETS, SHOP_PASSWORD, BLOG_PASSWORD, MAIL_KEY];
const holdsAgentSecret = (text: string) => AGENT_SECRETS.some((s) => text.includes(s));

/** A request as `vitrine vault` sends it: the terminal token, no page headers. */
function agent(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  session: string | null = null,
): ReturnType<typeof send> {
  return send(method, `/api/vault/agent${path}`, body, {
    'sec-fetch-site': null,
    origin: null,
    ...(session ? { [SESSION_HEADER]: session } : {}),
  });
}

const sessionUses = (sid: string) =>
  db.select().from(t.vaultUses).where(eq(t.vaultUses.sessionId, sid)).all();

describe('the routes of vitrine vault', () => {
  const ids: Record<string, string> = {};

  test('with the setting off they answer off, before anything else', async () => {
    setSettings(db, { vault: false });
    const res = await agent('GET', '');
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: AGENT_OFF, code: 'off' });
  });

  test('set up for the cases below: two projects, their vaults, entries in each', async () => {
    setSettings(db, { vault: true });
    expect((await send('POST', '/api/vault/unlock', { password: MASTER })).status).toBe(200);
    // The page's cases above left their entry in Global: the cases below see only their own.
    const left = (await send('GET', '/api/vault/entries')).json() as VaultEntriesResponse;
    for (const entry of left.entries) {
      expect((await send('DELETE', `/api/vault/entries/${entry.id}`)).status).toBe(200);
    }
    db.insert(t.projects)
      .values([
        { id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 },
        { id: 'p-blog', name: 'blog', createdAt: 1, updatedAt: 1 },
      ])
      .run();
    ensureSession(db, 's-shop', { name: 'Shop work' });
    db.update(t.sessions).set({ projectId: 'p-shop' }).where(eq(t.sessions.id, 's-shop')).run();
    for (const [name, projectId] of [
      ['Shop', 'p-shop'],
      ['Blog', 'p-blog'],
    ] as const) {
      const res = await send('POST', '/api/vault/vaults', { name, projectId });
      expect(res.status).toBe(201);
      ids[name] = (res.json() as { vault: { id: string } }).vault.id;
    }
    for (const [name, input] of [
      ['Shop admin', { vaultId: ids.Shop, password: SHOP_PASSWORD, totp: TOTP_SECRET }],
      ['Blog admin', { vaultId: ids.Blog, password: BLOG_PASSWORD }],
      [
        'Global mail',
        {
          username: 'bot@example.com',
          fields: [{ name: 'key', value: MAIL_KEY }],
          password: PASSWORD,
        },
      ],
      ['Twin', { password: PASSWORD }],
      ['Twin', { vaultId: ids.Shop, password: PASSWORD }],
    ] as const) {
      const res = await send('POST', '/api/vault/entries', { name, ...input });
      expect(res.status).toBe(201);
      ids[name] = (res.json() as VaultEntryResponse).entry.id;
    }
  });

  test('a page cannot use them: they answer a command on this machine only', async () => {
    const res = await send('GET', '/api/vault/agent');
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ error: AGENT_COMMAND_ONLY, code: 'refused' });
    const proxied = await send('GET', '/api/vault/agent', undefined, {
      'sec-fetch-site': null,
      origin: null,
      'x-forwarded-for': '203.0.113.9',
    });
    expect(proxied.status).toBe(403);
    expect(
      (await send('GET', '/api/vault/agent', undefined, { 'x-vitrine-token': null })).status,
    ).toBe(403);
  });

  test('the caller: by its process first, else the id it sent, else a shell that sees Global alone', async () => {
    processSession = { sessionId: 's-shop', cwd: null, pid: 4242 };
    const byProcess = (
      await agent('GET', '', undefined, 's-other')
    ).json() as VaultAgentListResponse;
    expect(byProcess.caller).toEqual({
      sessionId: 's-shop',
      projectId: 'p-shop',
      foundBy: 'process',
    });
    expect(byProcess.vaults.map((v) => v.name)).toEqual(['Global', 'Shop']);
    expect(byProcess.entries.map((e) => e.name).sort()).toEqual([
      'Global mail',
      'Shop admin',
      'Twin',
      'Twin',
    ]);

    processSession = null;
    const sent = await agent('GET', '?q=admin', undefined, 's-shop');
    expect(holdsAgentSecret(sent.text)).toBe(false);
    const list = sent.json() as VaultAgentListResponse;
    expect(list.caller.foundBy).toBe('sent');
    expect(list.entries.map((e) => e.name)).toEqual(['Shop admin']);

    const shell = (await agent('GET', '')).json() as VaultAgentListResponse;
    expect(shell.caller).toEqual({ sessionId: null, projectId: null, foundBy: 'shell' });
    // A session can look like a shell (a command outside its process tree, no id sent): Global only.
    expect(shell.vaults.map((v) => v.name)).toEqual(['Global']);
    expect(shell.entries.map((e) => e.name).sort()).toEqual(['Global mail', 'Twin']);
    expect((await agent('POST', '/get', { entry: 'Shop admin' })).status).toBe(404);
    expect((await agent('POST', '/get', { entry: ids['Blog admin'] })).status).toBe(404);

    // A session the store does not know: Global only.
    const stranger = (
      await agent('GET', '', undefined, 's-unknown')
    ).json() as VaultAgentListResponse;
    expect(stranger.vaults.map((v) => v.name)).toEqual(['Global']);
  });

  test("a session of one project reads Global and its own, never another project's", async () => {
    processSession = { sessionId: 's-shop', cwd: null, pid: 4242 };
    const other = await agent('POST', '/get', { entry: 'Blog admin' });
    expect(other.status).toBe(404);
    expect(holdsAgentSecret(other.text)).toBe(false);
    const byId = await agent('POST', '/get', { entry: ids['Blog admin'] });
    expect(byId.status).toBe(404);
    expect(holdsAgentSecret(byId.text)).toBe(false);

    const own = await agent('POST', '/get', { entry: 'shop ADMIN' });
    expect(own.status).toBe(200);
    expect((own.json() as VaultAgentGetResponse).value).toBe(SHOP_PASSWORD);
    const global = await agent('POST', '/get', { entry: 'Global mail', field: 'key' });
    expect((global.json() as VaultAgentGetResponse).value).toBe(MAIL_KEY);
    const user = await agent('POST', '/get', { entry: 'Global mail', field: 'username' });
    expect((user.json() as VaultAgentGetResponse).value).toBe('bot@example.com');
    // The 2FA secret itself is never handed to a session: codes only.
    expect((await agent('POST', '/get', { entry: 'Shop admin', field: 'totp' })).status).toBe(404);
  });

  test('code: the current code of an entry in reach, and the seconds left', async () => {
    const res = await agent('POST', '/code', { entry: 'Shop admin' });
    expect(res.status).toBe(200);
    const code = res.json() as VaultAgentCodeResponse;
    expect(code.code).toMatch(/^\d{6}$/);
    expect(code.secondsLeft).toBeGreaterThan(0);
    expect(code.entry.name).toBe('Shop admin');
    expect(holdsAgentSecret(res.text)).toBe(false);
  });

  test('a name that fits several entries answers their names and no value', async () => {
    const res = await agent('POST', '/get', { entry: 'twin' });
    expect(res.status).toBe(409);
    expect(holdsAgentSecret(res.text)).toBe(false);
    const answer = res.json() as { code: string; matches: { name: string; vault: string }[] };
    expect(answer.code).toBe('ambiguous');
    expect(answer.matches.map((m) => m.vault).sort()).toEqual(['Global', 'Shop']);
  });

  test('run: every entry is found before any value goes out', async () => {
    const ok = await agent('POST', '/run', {
      program: '/usr/bin/env',
      uses: [
        { entry: 'Shop admin', field: 'password' },
        { entry: 'Global mail', field: 'key' },
      ],
    });
    expect(ok.status).toBe(200);
    expect((ok.json() as VaultAgentRunResponse).values).toEqual([SHOP_PASSWORD, MAIL_KEY]);
    const before = sessionUses('s-shop').filter((u) => u.act === 'run').length;
    const refused = await agent('POST', '/run', {
      program: 'env',
      uses: [
        { entry: 'Shop admin', field: 'password' },
        { entry: 'Blog admin', field: 'password' },
      ],
    });
    expect(refused.status).toBe(404);
    expect(holdsAgentSecret(refused.text)).toBe(false);
    expect(sessionUses('s-shop').filter((u) => u.act === 'run').length).toBe(before);
  });

  test('add: into the project vault by default, a generated password never answered, the owner told', async () => {
    const res = await agent('POST', '/add', {
      name: 'New signup',
      site: 'https://app.example.com',
      username: 'bot@example.com',
      generate: true,
    });
    expect(res.status).toBe(201);
    const { entry } = res.json() as VaultEntryResponse;
    expect(entry).toMatchObject({ vaultId: ids.Shop, hasPassword: true, createdBy: 's-shop' });
    expect(res.text.includes('"password"')).toBe(false);
    const told = db.select().from(t.notifications).where(eq(t.notifications.kind, 'vault')).all();
    expect(told.map((n) => n.key)).toContain(`vault:add:${entry.id}`);

    expect((await agent('POST', '/add', { name: 'new SIGNUP', generate: true })).status).toBe(409);
    const global = await agent('POST', '/add', {
      name: 'Given login',
      password: 'given-Pa55word',
      vault: 'global',
    });
    expect((global.json() as VaultEntryResponse).entry.vaultId).not.toBe(ids.Shop);
    expect((await agent('POST', '/add', { name: 'x', vault: 'Blog' })).status).toBe(404);
    expect(
      (await agent('POST', '/add', { name: 'y', password: 'p-123456789', generate: true })).status,
    ).toBe(400);
  });

  test('the record: each use with the session, how it was found, at most one listed line a minute, no value', async () => {
    processSession = null;
    await agent('GET', '', undefined, 's-shop');
    await agent('GET', '?q=mail', undefined, 's-shop');
    const uses = sessionUses('s-shop');
    expect(uses.every((u) => u.who === 'session')).toBe(true);
    expect(uses.filter((u) => u.act === 'listed')).toHaveLength(1);
    const acts = new Set(uses.map((u) => u.act));
    for (const act of ['listed', 'reveal', 'code', 'run', 'add']) expect(acts.has(act)).toBe(true);
    expect(uses.find((u) => u.act === 'run')?.detail).toContain('program env');
    expect(uses.some((u) => u.detail?.includes('session found by its process'))).toBe(true);
    const shell = db.select().from(t.vaultUses).where(eq(t.vaultUses.who, 'shell')).all();
    expect(shell.length).toBeGreaterThan(0);
    for (const u of [...uses, ...shell]) expect(holdsAgentSecret(JSON.stringify(u))).toBe(false);
  });

  test('locked: says so, and raises one notification however often it is asked', async () => {
    vault.lock('owner');
    for (let i = 0; i < 2; i++) {
      const res = await agent('POST', '/code', { entry: 'Shop admin' }, 's-shop');
      expect(res.status).toBe(423);
      expect(res.json()).toEqual({ error: AGENT_LOCKED, code: 'locked' });
    }
    expect((await agent('GET', '')).status).toBe(423);
    const asked = db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.key, 'vault:locked'))
      .all();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.count).toBe(3);
  });
});
