// Vaultwarden accesses (src/core/vault/warden.ts, docs/vault.md "Vaultwarden") against a fake
// `bw` (tests/fake-bw.ts): kept sealed in the vault's file, every call in Vitrine's own app-data
// folder with its secrets in the environment only, names cached without a value, values and codes
// fetched for one use and recorded, locked with the vault, and failures in plain words with bw's
// words scrubbed. Also: a vault file without accesses (an older one) loads and is written back
// byte for byte.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VaultError } from '../src/core/vault/errors.ts';
import { formatVaultFile, parseVaultFile, vaultPath } from '../src/core/vault/file.ts';
import { PAGE, Vault, type VaultUseInput } from '../src/core/vault/vault.ts';
import { ENTRY_PREFIX, Warden, WardenError } from '../src/core/vault/warden.ts';
import { BW_CODE, BW_SECRETS, writeFakeBw } from './bw-stub.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-warden-'));
const DATA = join(ROOT, 'data');
const WARDEN_DIR = join(DATA, 'vaultwarden');
const MASTER = 'correct horse battery staple';
const SECRETS = Object.values(BW_SECRETS);
const COST = { N: 2 ** 14, r: 8, p: 1 };

const fake = writeFakeBw(ROOT);
const uses: VaultUseInput[] = [];
const vault = new Vault({
  dir: join(DATA, 'vault'),
  cost: COST,
  tickMs: 0,
  record: (use) => uses.push(use),
});
const warden = new Warden(vault, { dir: WARDEN_DIR, bw: () => fake.path, timeoutMs: 8000 });
const SESSION = { who: 'session' as const, sessionId: 's-1', hostedId: null };
let accessId = '';

const holdsSecret = (text: string) => SECRETS.some((s) => text.includes(s));

beforeAll(async () => {
  await vault.setup(MASTER);
});

afterAll(async () => {
  await warden.settled();
  vault.lock('stop');
  rmSync(ROOT, { recursive: true, force: true });
});

describe('a Vaultwarden access', () => {
  test('is sealed inside the vault file: nothing of it in the clear', () => {
    const access = warden.addAccess({
      name: 'Home server',
      url: 'https://vault.example.com/',
      clientId: BW_SECRETS.clientId,
      clientSecret: BW_SECRETS.clientSecret,
      password: BW_SECRETS.password,
    });
    accessId = access.id;
    expect(access).toMatchObject({ name: 'Home server', url: 'https://vault.example.com' });
    expect(access.global).toBe(true);
    expect(JSON.stringify(access)).not.toContain(BW_SECRETS.clientSecret);
    const text = readFileSync(vaultPath(join(DATA, 'vault')), 'utf8');
    expect(JSON.parse(text).accesses).toHaveLength(1);
    expect(holdsSecret(text)).toBe(false);
    expect(text).not.toContain('Home server');
    expect(text).not.toContain('vault.example.com');
    expect(uses.at(-1)).toMatchObject({ act: 'vault-add', vaultId: accessId });
    expect(() =>
      warden.addAccess({
        name: 'home SERVER',
        url: 'https://x.example',
        clientId: 'a',
        clientSecret: 'b',
        password: 'c',
      }),
    ).toThrow(VaultError);
    expect(() =>
      warden.addAccess({
        name: 'Other',
        url: 'ftp://x.example',
        clientId: 'a',
        clientSecret: 'b',
        password: 'c',
      }),
    ).toThrow(VaultError);
  });

  test('Test logs in, unlocks and syncs in Vitrine’s own folder, secrets in the environment only', async () => {
    const counts = await warden.check(accessId, PAGE, 'test');
    // A login and a secure note; the card is left out.
    expect(counts).toEqual({ items: 2, withCode: 1 });
    for (const call of fake.calls()) {
      // Every call, --version included, has its app-data folder, inside the test's data folder.
      expect(call.appDir).not.toBeNull();
      expect(call.appDir?.startsWith(`${WARDEN_DIR}/`)).toBe(true);
      expect(call.env).toContain('BITWARDENCLI_APPDATA_DIR');
    }
    const calls = fake.calls().filter((c) => !c.args.includes('--version'));
    expect(calls.map((c) => c.args[0])).toEqual(['config', 'login', 'unlock', 'sync', 'list']);
    for (const call of calls) {
      expect(call.args).toContain('--nointeraction');
      expect(holdsSecret(call.args.join(' '))).toBe(false);
      expect(
        call.env.some((name) => name.startsWith('VITRINE_') && name !== 'VITRINE_BW_PASSWORD'),
      ).toBe(false);
    }
    const env = (kind: string) => calls.find((c) => c.args[0] === kind)?.env ?? [];
    expect(env('login')).toEqual(expect.arrayContaining(['BW_CLIENTID', 'BW_CLIENTSECRET']));
    expect(env('login')).not.toContain('BW_SESSION');
    expect(env('unlock')).toContain('VITRINE_BW_PASSWORD');
    expect(calls.find((c) => c.args[0] === 'unlock')?.args).toEqual([
      'unlock',
      '--passwordenv',
      'VITRINE_BW_PASSWORD',
      '--raw',
      '--nointeraction',
    ]);
    expect(env('sync')).toContain('BW_SESSION');
    expect(env('sync')).not.toContain('BW_CLIENTSECRET');
    expect(env('list')).not.toContain('VITRINE_BW_PASSWORD');
    expect(holdsSecret(fake.logText())).toBe(false);
    expect(statSync(join(WARDEN_DIR, accessId)).mode & 0o777).toBe(0o700);
    expect(statSync(WARDEN_DIR).mode & 0o777).toBe(0o700);
    const [view] = warden.listAccesses();
    expect(view).toMatchObject({ open: true, items: 2, withCode: 1, failure: null });
    expect(view?.lastSyncAt).toBeGreaterThan(0);
    expect(uses.at(-1)).toMatchObject({ act: 'listed', vaultId: accessId, outcome: 'ok' });
  });

  test('the name cache holds names only, and is used while fresh', async () => {
    const cached = warden.cached(accessId) ?? [];
    expect(cached.map((i) => i.name).sort()).toEqual(['Billing notes', 'Staging admin']);
    const text = JSON.stringify(cached);
    expect(holdsSecret(text)).toBe(false);
    expect(text).not.toContain(BW_CODE);
    for (const item of cached) {
      for (const key of ['password', 'notes', 'totp', 'value', 'fields', 'login']) {
        expect(Object.keys(item)).not.toContain(key);
      }
    }
    const before = fake.calls().length;
    await warden.items(accessId);
    expect(fake.calls().length).toBe(before);
    const { entries } = await warden.entries(warden.accessesFor(null), 'staging.example');
    expect(entries.map((e) => [e.name, e.store, e.site])).toEqual([
      ['Staging admin', 'vaultwarden', 'https://staging.example.com'],
    ]);
    expect(entries[0]?.id).toBe(`${ENTRY_PREFIX}${accessId}:item-staging`);
  });

  test('a value and a code are fetched for one use and recorded with the store', async () => {
    const id = `${ENTRY_PREFIX}${accessId}:item-staging`;
    const value = await warden.value(id, 'password', SESSION, { act: 'run', note: 'program sh' });
    expect(value).toBe(BW_SECRETS.itemPassword);
    expect(await warden.value(id, 'api key', SESSION, { act: 'reveal', note: 'x' })).toBe(
      BW_SECRETS.fieldValue,
    );
    expect(await warden.value(id, 'username', SESSION, { act: 'reveal', note: 'x' })).toBe('admin');
    const code = await warden.code(id, SESSION, 'session found by its process');
    expect(code.code).toBe(BW_CODE);
    expect(code.period).toBe(30);
    expect(code.secondsLeft).toBeGreaterThan(0);
    expect(code.secondsLeft).toBeLessThanOrEqual(30);
    const gets = fake.calls().filter((c) => c.args[0] === 'get');
    expect(gets.map((c) => c.args.slice(0, 3))).toEqual([
      ['get', 'item', 'item-staging'],
      ['get', 'item', 'item-staging'],
      ['get', 'item', 'item-staging'],
      ['get', 'totp', 'item-staging'],
    ]);
    const recorded = uses.filter((u) => u.entryId === id);
    expect(recorded.map((u) => u.act)).toEqual(['run', 'reveal', 'reveal', 'code']);
    for (const use of recorded) {
      expect(use.vaultId).toBe(accessId);
      expect(use.detail).toContain('Vaultwarden Home server');
      expect(use.entryName).toBe('Staging admin');
      expect(holdsSecret(JSON.stringify(use))).toBe(false);
    }
    await expect(
      warden.value(id, 'no such field', SESSION, { act: 'reveal', note: 'x' }),
    ).rejects.toThrow(VaultError);
    await expect(
      warden.code(`${ENTRY_PREFIX}${accessId}:item-billing`, SESSION, null),
    ).rejects.toThrow(VaultError);
  });

  test('locking the vault drops the session and the names, and runs bw lock', async () => {
    vault.lock('owner');
    await warden.settled();
    const last = fake.calls().at(-1);
    expect(last?.args[0]).toBe('lock');
    expect(last?.env).not.toContain('BW_SESSION');
    expect(warden.cached(accessId)).toBeNull();
    await expect(warden.items(accessId)).rejects.toThrow(VaultError);
    await vault.unlock({ password: MASTER });
    expect(warden.listAccesses()[0]?.open).toBe(false);
  });

  test('a failing bw is said in plain words, its stderr scrubbed of every secret', async () => {
    fake.set({
      fail: {
        sync: `Error: request failed for ${BW_SECRETS.clientSecret} with session ${BW_SECRETS.session} and ${BW_SECRETS.password}`,
      },
    });
    const error = await warden.check(accessId, PAGE, 'sync').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WardenError);
    const message = (error as WardenError).message;
    expect(holdsSecret(message)).toBe(false);
    expect(message).toContain('••••');
    expect(warden.listAccesses()[0]?.failure).toBe('other');
    expect(holdsSecret(JSON.stringify(warden.listAccesses()))).toBe(false);
    expect(uses.at(-1)).toMatchObject({ act: 'listed', outcome: 'refused' });

    fake.set({
      fail: {
        sync: 'FetchError: request to https://vault.example.com failed, reason: getaddrinfo ENOTFOUND',
      },
    });
    expect(
      ((await warden.check(accessId, PAGE, 'sync').catch((e: unknown) => e)) as WardenError)
        .failure,
    ).toBe('unreachable');
    fake.set({});
  });

  test('a slow bw is stopped at the time limit', async () => {
    const quick = new Warden(vault, { dir: WARDEN_DIR, bw: () => fake.path, timeoutMs: 1500 });
    fake.set({ slow: { sync: 10_000 } });
    const started = Date.now();
    const error = await quick.check(accessId, PAGE, 'test').catch((e: unknown) => e);
    expect((error as WardenError).failure).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(9000);
    fake.set({});
  }, 20_000);

  test('wrong API key, wrong master password and a second step are told apart', async () => {
    const fresh = () => new Warden(vault, { dir: join(ROOT, 'other'), bw: () => fake.path });
    fake.set({ clientSecret: 'another-secret-entirely' });
    expect(
      (
        (await fresh()
          .check(accessId, PAGE, 'test')
          .catch((e: unknown) => e)) as WardenError
      ).failure,
    ).toBe('wrong-key');
    fake.set({ password: 'another master password' });
    rmSync(join(ROOT, 'other'), { recursive: true, force: true });
    expect(
      (
        (await fresh()
          .check(accessId, PAGE, 'test')
          .catch((e: unknown) => e)) as WardenError
      ).failure,
    ).toBe('wrong-password');
    fake.set({ twoStep: true });
    rmSync(join(ROOT, 'other'), { recursive: true, force: true });
    expect(
      (
        (await fresh()
          .check(accessId, PAGE, 'test')
          .catch((e: unknown) => e)) as WardenError
      ).failure,
    ).toBe('two-step');
    fake.set({});
    expect(holdsSecret(fake.logText())).toBe(false);
  });

  test('bw missing or too old is refused before anything runs', async () => {
    const missing = new Warden(vault, { dir: WARDEN_DIR, bw: () => join(ROOT, 'no-such-bw') });
    expect((await missing.bwInfo()).found).toBe(false);
    expect(
      ((await missing.check(accessId, PAGE, 'test').catch((e: unknown) => e)) as WardenError)
        .failure,
    ).toBe('missing');
    fake.set({ version: '1.22.1' });
    const old = new Warden(vault, { dir: WARDEN_DIR, bw: () => fake.path });
    expect((await old.bwInfo()).tooOld).toBe(true);
    const before = fake.calls().length;
    expect(
      ((await old.check(accessId, PAGE, 'test').catch((e: unknown) => e)) as WardenError).failure,
    ).toBe('too-old');
    // Nothing but the --version already asked ran.
    expect(fake.calls().length).toBe(before);
    fake.set({});
  });

  test('removing it logs out, deletes its folder and drops it from the file', async () => {
    await warden.check(accessId, PAGE, 'test');
    await warden.removeAccess(accessId);
    expect(fake.calls().at(-1)?.args[0]).toBe('logout');
    expect(existsSync(join(WARDEN_DIR, accessId))).toBe(false);
    expect(warden.listAccesses()).toEqual([]);
    expect(readFileSync(vaultPath(join(DATA, 'vault')), 'utf8')).not.toContain('"accesses"');
    expect(uses.at(-1)).toMatchObject({ act: 'vault-delete', vaultId: accessId });
  });

  test('only reads: nothing that writes to Vaultwarden ran, and nothing can', () => {
    const reads = [
      '--version',
      'config',
      'login',
      'unlock',
      'sync',
      'list',
      'get',
      'lock',
      'logout',
    ];
    const ran = new Set(fake.calls().map((c) => c.args[0] ?? ''));
    expect([...ran].filter((verb) => !reads.includes(verb))).toEqual([]);
    expect(ran.has('get')).toBe(true);
    // No call of warden.ts names a verb that writes.
    const source = readFileSync(join(import.meta.dir, '../src/core/vault/warden.ts'), 'utf8');
    expect(source).not.toMatch(/\['(create|edit|delete|import|send|move|restore|share|confirm)'/);
  });
});

describe('the vault file', () => {
  test('an older file (no accesses) loads, unlocks and is written back byte for byte', async () => {
    const dir = join(ROOT, 'older');
    const older = new Vault({ dir, cost: COST, tickMs: 0 });
    await older.setup(MASTER);
    older.lock('owner');
    const text = readFileSync(vaultPath(dir), 'utf8');
    expect(text).not.toContain('accesses');
    expect(formatVaultFile(parseVaultFile(text))).toBe(text);
    const again = new Vault({ dir, cost: COST, tickMs: 0 });
    expect((await again.unlock({ password: MASTER })).unlocked).toBe(true);
    expect(new Warden(again, { dir: join(ROOT, 'older-w') }).listAccesses()).toEqual([]);
    again.lock('stop');
  });

  test('a changed access record is refused as damaged', async () => {
    const dir = join(ROOT, 'tampered');
    const v = new Vault({ dir, cost: COST, tickMs: 0 });
    await v.setup(MASTER);
    new Warden(v, { dir: join(ROOT, 'tampered-w') }).addAccess({
      name: 'A',
      url: 'https://a.example',
      clientId: 'user.a',
      clientSecret: 'secret-a',
      password: 'password-a',
    });
    v.lock('stop');
    const file = parseVaultFile(readFileSync(vaultPath(dir), 'utf8'));
    const [record] = file.accesses ?? [];
    if (!record) throw new Error('no access record');
    // Its seal names its kind: as an entry it does not open.
    const swapped = { ...file, entries: [record], accesses: [] };
    await Bun.write(vaultPath(dir), formatVaultFile(swapped));
    const again = new Vault({ dir, cost: COST, tickMs: 0 });
    await expect(again.unlock({ password: MASTER })).rejects.toThrow(VaultError);
  });
});
