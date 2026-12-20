// The Vaultwarden accesses through the server (docs/vault.md, "Vaultwarden"), with a fake `bw`
// (tests/fake-bw.ts): the page's routes (off, locked, add, Test, entries, remove), `vitrine vault`'s
// routes (find, get, code, run from a Vaultwarden entry, recorded; scope by project; a name in
// both stores; locked) and `vitrine access`. No secret in any answer that is not the value asked
// for, nor in the fake's log.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import type { ProcessSession } from '../src/core/vault/caller.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { Warden } from '../src/core/vault/warden.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type {
  AccessResponse,
  VaultAgentAmbiguous,
  VaultAgentCodeResponse,
  VaultAgentGetResponse,
  VaultAgentListResponse,
  VaultAgentRunResponse,
  VaultEntriesResponse,
  VaultwardenAccessResponse,
  VaultwardenResponse,
  VaultwardenTestResponse,
} from '../src/shared/types.ts';
import { BW_CODE, BW_SECRETS, writeFakeBw } from './bw-stub.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-warden-routes-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

const TOKEN = 'terminal-token-for-tests';
const MASTER = 'correct horse battery staple';
const BUILT_IN = 'built-in-Pa55word-xyz';
const SECRETS = Object.values(BW_SECRETS);

const fake = writeFakeBw(ROOT);
const db = open(join(ROOT, 'vitrine.db'));
const vault = new Vault({
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
const warden = new Warden(vault, {
  dir: join(ROOT, 'data', 'vaultwarden'),
  bw: () => fake.path,
  timeoutMs: 8000,
});
let processSession: ProcessSession | null = null;
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';
let globalId = '';
let shopId = '';
/** Every answer's text, but those holding the value or code asked for. */
const answers: string[] = [];

beforeAll(() => {
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    token: () => TOKEN,
    vault,
    warden,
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
  db.insert(t.projects)
    .values([
      { id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 },
      { id: 'p-blog', name: 'blog', createdAt: 1, updatedAt: 1 },
    ])
    .run();
  for (const [id, projectId] of [
    ['s-shop', 'p-shop'],
    ['s-blog', 'p-blog'],
  ] as const) {
    ensureSession(db, id, { name: id });
    db.update(t.sessions).set({ projectId }).where(eq(t.sessions.id, id)).run();
  }
});

afterAll(async () => {
  await warden.settled();
  server?.stop(true);
  bridge?.close();
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

/** A request as the vault page sends it (`page`) or as `vitrine vault` does (`command`). */
async function send(
  as: 'page' | 'command',
  method: string,
  path: string,
  body?: unknown,
  keep = true,
): Promise<{ status: number; text: string; json: <T>() => T }> {
  const headers: Record<string, string> = { 'x-vitrine-token': TOKEN };
  if (as === 'page') {
    headers['sec-fetch-site'] = 'same-origin';
    headers.origin = base;
  }
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (keep) answers.push(text);
  return { status: res.status, text, json: <T>() => JSON.parse(text) as T };
}

const holdsSecret = (text: string) => SECRETS.some((s) => text.includes(s));

describe('Vaultwarden through the server', () => {
  test('with the vault off every route refuses, before anything runs', async () => {
    expect((await send('page', 'GET', '/api/vault/vaultwarden')).status).toBe(403);
    expect(
      (await send('page', 'POST', '/api/vault/vaultwarden', { name: 'x', url: 'https://x' }))
        .status,
    ).toBe(403);
    expect((await send('page', 'POST', '/api/vault/vaultwarden/x/test')).status).toBe(403);
    expect((await send('page', 'DELETE', '/api/vault/vaultwarden/x')).status).toBe(403);
    expect((await send('page', 'GET', '/api/vault/vaultwarden/entries?access=x')).status).toBe(403);
    expect((await send('command', 'GET', '/api/vault/agent')).status).toBe(403);
    expect((await send('command', 'POST', '/api/vault/agent/code', { entry: 'x' })).status).toBe(
      403,
    );
    await send('command', 'GET', '/api/access?q=staging');
    expect(fake.calls()).toEqual([]);
  });

  test('a command cannot reach the page’s Vaultwarden routes; locked answers 423', async () => {
    setSettings(db, { vault: true });
    expect((await send('page', 'POST', '/api/vault/setup', { password: MASTER })).status).toBe(201);
    expect((await send('command', 'GET', '/api/vault/vaultwarden')).status).toBe(403);
    await send('page', 'POST', '/api/vault/lock');
    expect((await send('page', 'GET', '/api/vault/vaultwarden')).status).toBe(423);
    expect((await send('page', 'POST', '/api/vault/unlock', { password: MASTER })).status).toBe(
      200,
    );
  });

  test('add (every session, one project), Test, the list and the entries: no secret answered', async () => {
    const add = (name: string, projectId?: string) =>
      send('page', 'POST', '/api/vault/vaultwarden', {
        name,
        url: 'https://vault.example.com',
        clientId: BW_SECRETS.clientId,
        clientSecret: BW_SECRETS.clientSecret,
        password: BW_SECRETS.password,
        ...(projectId ? { projectId } : {}),
      });
    const home = await add('Home server');
    expect(home.status).toBe(201);
    globalId = home.json<VaultwardenAccessResponse>().access.id;
    const shop = await add('Shop server', 'p-shop');
    shopId = shop.json<VaultwardenAccessResponse>().access.id;
    expect(shop.json<VaultwardenAccessResponse>().access).toMatchObject({
      global: false,
      projectId: 'p-shop',
    });
    expect((await add('Nowhere', 'no-such-project')).status).toBe(404);

    const tested = await send('page', 'POST', `/api/vault/vaultwarden/${globalId}/test`);
    expect(tested.json<VaultwardenTestResponse>()).toMatchObject({
      ok: true,
      items: 2,
      withCode: 1,
      failure: null,
    });
    const list = (await send('page', 'GET', '/api/vault/vaultwarden')).json<VaultwardenResponse>();
    expect(list.accesses.map((a) => a.name)).toEqual(['Home server', 'Shop server']);
    expect(list.bw).toMatchObject({ found: true, version: '2026.3.0', tooOld: false });
    const entries = (
      await send('page', 'GET', `/api/vault/vaultwarden/entries?access=${globalId}&q=staging`)
    ).json<VaultEntriesResponse>().entries;
    expect(entries.map((e) => [e.name, e.store, e.username])).toEqual([
      ['Staging admin', 'vaultwarden', 'admin'],
    ]);
    const synced = await send('page', 'POST', `/api/vault/vaultwarden/${shopId}/sync`);
    expect(synced.json<VaultwardenTestResponse>().ok).toBe(true);
  });

  test('scope: Global’s access for every caller, a project’s only for that project’s sessions', async () => {
    const names = async () => {
      const found = (
        await send('command', 'GET', '/api/vault/agent?q=staging')
      ).json<VaultAgentListResponse>();
      return {
        accesses: found.vaults.filter((v) => v.store === 'vaultwarden').map((v) => v.name),
        entries: found.entries.map((e) => `${e.name} @ ${e.vaultId === shopId ? 'shop' : 'home'}`),
      };
    };
    processSession = null;
    expect(await names()).toEqual({ accesses: ['Home server'], entries: ['Staging admin @ home'] });
    processSession = { sessionId: 's-blog', cwd: null, pid: 4242 };
    expect((await names()).accesses).toEqual(['Home server']);
    // Nor by its id: the same rule as the vault's own vaults.
    const foreign = await send('command', 'POST', '/api/vault/agent/code', {
      entry: `vaultwarden:${shopId}:item-staging`,
    });
    expect(foreign.status).toBe(404);
    processSession = { sessionId: 's-shop', cwd: null, pid: 4242 };
    expect((await names()).accesses).toEqual(['Home server', 'Shop server']);
    // The same name in two accesses of one kind: ambiguous, as two of the vault's own would be.
    const both = await send('command', 'POST', '/api/vault/agent/code', { entry: 'Staging admin' });
    expect(both.status).toBe(409);
    expect(both.json<VaultAgentAmbiguous>().matches.map((m) => m.store)).toEqual([
      'vaultwarden',
      'vaultwarden',
    ]);
    processSession = null;
  });

  test('code, get and run from a Vaultwarden entry, each recorded with its store', async () => {
    const code = await send(
      'command',
      'POST',
      '/api/vault/agent/code',
      { entry: 'staging ADMIN' },
      false,
    );
    expect(code.status).toBe(200);
    expect(code.json<VaultAgentCodeResponse>().code).toBe(BW_CODE);
    const got = await send(
      'command',
      'POST',
      '/api/vault/agent/get',
      { entry: 'Staging admin', field: 'notes' },
      false,
    );
    expect(got.json<VaultAgentGetResponse>().value).toBe(BW_SECRETS.notes);
    const ran = await send(
      'command',
      'POST',
      '/api/vault/agent/run',
      {
        program: 'deploy.sh',
        uses: [
          { entry: 'Staging admin', field: 'password' },
          { entry: 'Staging admin', field: 'api key' },
        ],
      },
      false,
    );
    expect(ran.json<VaultAgentRunResponse>().values).toEqual([
      BW_SECRETS.itemPassword,
      BW_SECRETS.fieldValue,
    ]);
    const rows = db.select().from(t.vaultUses).where(eq(t.vaultUses.vaultId, globalId)).all();
    const acts = rows.filter((r) => r.entryName === 'Staging admin').map((r) => r.act);
    expect(acts).toEqual(expect.arrayContaining(['code', 'reveal', 'run', 'run']));
    for (const row of rows) {
      expect(holdsSecret(JSON.stringify(row))).toBe(false);
      if (row.entryName) expect(row.detail).toContain('Vaultwarden');
    }
  });

  test('a name in both stores: Vitrine’s own first, the answer names the other', async () => {
    const added = await send('page', 'POST', '/api/vault/entries', {
      name: 'Staging admin',
      password: BUILT_IN,
    });
    expect(added.status).toBe(201);
    const got = await send(
      'command',
      'POST',
      '/api/vault/agent/get',
      { entry: 'Staging admin' },
      false,
    );
    const answer = got.json<VaultAgentGetResponse>();
    expect(answer.value).toBe(BUILT_IN);
    expect(answer.also?.map((a) => [a.store, a.vault])).toEqual([['vaultwarden', 'Home server']]);
    // vitrine access finds both, saying where each is kept.
    const access = (
      await send('command', 'GET', '/api/access?q=staging%20admin')
    ).json<AccessResponse>();
    const where = access.hits.filter((h) => h.kind === 'vault').map((h) => h.where);
    expect(where).toEqual(
      expect.arrayContaining(['the Global vault', 'Vaultwarden (Home server)']),
    );
  });

  test('locking the vault makes the accesses unusable and runs bw lock', async () => {
    await send('page', 'POST', '/api/vault/lock');
    await warden.settled();
    expect(fake.calls().some((c) => c.args[0] === 'lock')).toBe(true);
    const ran = fake.calls().length;
    const got = await send('command', 'POST', '/api/vault/agent/code', { entry: 'Staging admin' });
    expect(got.status).toBe(423);
    // Every route and command refuses while locked, and none starts bw.
    for (const [as, method, path, body] of [
      ['page', 'GET', '/api/vault/vaultwarden', undefined],
      ['page', 'POST', '/api/vault/vaultwarden', { name: 'x', url: 'https://x.example.com' }],
      ['page', 'POST', `/api/vault/vaultwarden/${globalId}/test`, undefined],
      ['page', 'POST', `/api/vault/vaultwarden/${globalId}/sync`, undefined],
      ['page', 'GET', `/api/vault/vaultwarden/entries?access=${globalId}`, undefined],
      ['page', 'DELETE', `/api/vault/vaultwarden/${globalId}`, undefined],
      ['command', 'GET', '/api/vault/agent?q=staging', undefined],
      ['command', 'POST', '/api/vault/agent/get', { entry: 'Staging admin', field: 'notes' }],
      [
        'command',
        'POST',
        '/api/vault/agent/run',
        { program: 'deploy.sh', uses: [{ entry: 'Staging admin', field: 'password' }] },
      ],
    ] as const) {
      expect([path, (await send(as, method, path, body)).status]).toEqual([path, 423]);
    }
    await send('command', 'GET', '/api/access?q=staging');
    expect(fake.calls().length).toBe(ran);
    await send('page', 'POST', '/api/vault/unlock', { password: MASTER });
  });

  test('bw failing: a plain refusal with its words scrubbed', async () => {
    fake.set({ fail: { unlock: `Invalid master password for ${BW_SECRETS.password}` } });
    const tested = await send('page', 'POST', `/api/vault/vaultwarden/${globalId}/test`);
    expect(tested.json<VaultwardenTestResponse>()).toMatchObject({
      ok: false,
      failure: 'wrong-password',
    });
    const got = await send('command', 'POST', '/api/vault/agent/code', { entry: 'Staging admin' });
    // The vault's own entry is still found: Vaultwarden that cannot be read is a note.
    expect(got.status).toBe(404);
    fake.set({});
  });

  test('removing an access logs out; no secret in any answer or in bw’s log', async () => {
    expect((await send('page', 'DELETE', `/api/vault/vaultwarden/${shopId}`)).status).toBe(200);
    expect(fake.calls().at(-1)?.args[0]).toBe('logout');
    for (const text of answers) expect(holdsSecret(text)).toBe(false);
    expect(holdsSecret(fake.logText())).toBe(false);
    // Nor in the store (settings rows and the record of uses included), nor in any file of the
    // data folder (connections.json, the sealed vault file) but bw's own app-data folders.
    expect(holdsSecret(Buffer.from(db.sqlite.serialize()).toString('latin1'))).toBe(false);
    const data = join(ROOT, 'data');
    for (const name of readdirSync(data, { recursive: true }) as string[]) {
      const file = join(data, name);
      if (name.startsWith('vaultwarden') || !statSync(file).isFile()) continue;
      expect([name, holdsSecret(readFileSync(file, 'latin1'))]).toEqual([name, false]);
    }
  });

  test('the Vaultwarden routes and the bw setting are Mac-only', () => {
    for (const [method, path] of [
      ['GET', '/api/vault/vaultwarden'],
      ['POST', '/api/vault/vaultwarden'],
      ['POST', '/api/vault/vaultwarden/:id/test'],
      ['POST', '/api/vault/vaultwarden/:id/sync'],
      ['DELETE', '/api/vault/vaultwarden/:id'],
      ['GET', '/api/vault/vaultwarden/entries'],
    ] as const) {
      expect(macOnlyRoute(method, path)).toBe(true);
    }
  });
});
