// The vault's file, crypto, unlocked state, contents, codes and record (src/core/vault/,
// docs/vault.md). Everything lives in temporary folders; scrypt runs at a cheap cost here (the
// file stores it, so reading works the same as at the real cost).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { open } from '../src/core/db.ts';
import {
  createEntry,
  createVault,
  deleteEntry,
  deleteVault,
  entryCode,
  getEntry,
  listEntries,
  listVaults,
  revealValue,
  updateEntry,
  vaultsFor,
} from '../src/core/vault/contents.ts';
import { base32Encode, checksum, KDF_COST, kdfInBounds } from '../src/core/vault/crypto.ts';
import { VaultError, type VaultErrorCode } from '../src/core/vault/errors.ts';
import { vaultPath } from '../src/core/vault/file.ts';
import { parseTotp, type Totp, totpCode } from '../src/core/vault/totp.ts';
import { listUses, recordUse } from '../src/core/vault/uses.ts';
import { Vault, type VaultOptions } from '../src/core/vault/vault.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-vault-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const CHEAP = { N: 2 ** 14, r: 8, p: 1 };
const MASTER = 'correct horse battery staple';
const PASSWORD = 's3cret-Entry-Pa55word';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const NOTES = 'recovery codes: 1111-2222';
const FIELD_VALUE = 'pin-918273';

let folders = 0;
const newVault = (options: VaultOptions = {}) =>
  new Vault({ dir: join(ROOT, `vault-${++folders}`), cost: CHEAP, tickMs: 0, ...options });

/** The code a VaultError carries, or 'none' when the call did not throw one. */
async function refusal(run: () => unknown): Promise<VaultErrorCode | 'none'> {
  try {
    await run();
    return 'none';
  } catch (error) {
    if (error instanceof VaultError) return error.code;
    throw error;
  }
}

const SAMPLE = {
  name: 'Staging admin',
  site: 'https://staging.example.com',
  username: 'me@example.com',
  password: PASSWORD,
  totp: TOTP_SECRET,
  notes: NOTES,
  fields: [{ name: 'PIN', value: FIELD_VALUE }],
};

describe('the file and its crypto', () => {
  test('the stored cost is the stated one and the bounds refuse a weak or a huge one', () => {
    expect(KDF_COST).toEqual({ N: 131072, r: 8, p: 1 });
    expect(kdfInBounds(KDF_COST)).toBe(true);
    expect(kdfInBounds(CHEAP)).toBe(true);
    expect(kdfInBounds({ N: 2 ** 10, r: 8, p: 1 })).toBe(false);
    expect(kdfInBounds({ N: 2 ** 22, r: 8, p: 1 })).toBe(false);
    expect(kdfInBounds({ N: 100_000, r: 8, p: 1 })).toBe(false);
  });

  test('round trip: set up, add, lock, a fresh process unlocks and reads it back', async () => {
    const vault = newVault();
    const recovery = await vault.setup(MASTER);
    expect(recovery).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
    expect(vault.status()).toMatchObject({ setUp: true, unlocked: true, unlockedBy: 'password' });
    const entry = createEntry(vault, SAMPLE);
    vault.lock();
    expect(vault.status().unlocked).toBe(false);

    const again = new Vault({ dir: vault.dir, cost: CHEAP, tickMs: 0 });
    expect(again.status()).toMatchObject({ setUp: true, unlocked: false });
    await again.unlock({ password: MASTER });
    expect(getEntry(again, entry.id)).toMatchObject({
      name: 'Staging admin',
      site: 'https://staging.example.com',
      username: 'me@example.com',
      hasPassword: true,
      hasNotes: true,
      fieldNames: ['PIN'],
      totp: { algorithm: 'SHA1', digits: 6, period: 30 },
    });
    expect(revealValue(again, entry.id, 'password', null)).toBe(PASSWORD);
    expect(revealValue(again, entry.id, 'notes', null)).toBe(NOTES);
    expect(revealValue(again, entry.id, 'totp', null)).toBe(TOTP_SECRET);
    expect(revealValue(again, entry.id, 'field', 'PIN')).toBe(FIELD_VALUE);
  });

  test('the file is 0600 in a 0700 folder and holds nothing in the clear', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    createEntry(vault, SAMPLE);
    expect(statSync(vault.dir).mode & 0o777).toBe(0o700);
    expect(statSync(vaultPath(vault.dir)).mode & 0o777).toBe(0o600);
    const text = readFileSync(vaultPath(vault.dir), 'utf8');
    for (const clear of [
      MASTER,
      PASSWORD,
      TOTP_SECRET,
      NOTES,
      FIELD_VALUE,
      'Staging',
      'staging.example.com',
      'me@example.com',
      'Global',
    ]) {
      expect(text.includes(clear)).toBe(false);
    }
    expect(JSON.parse(text)).toMatchObject({ version: 1, kdf: { alg: 'scrypt', N: CHEAP.N } });
  });

  test('a wrong password is refused and leaves it locked', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    vault.lock();
    expect(await refusal(() => vault.unlock({ password: 'not the master password' }))).toBe(
      'wrong-password',
    );
    expect(vault.status().unlocked).toBe(false);
    // Longer than a master password can be: refused as bad input, before any key is derived.
    expect(await refusal(() => vault.unlock({ password: 'x'.repeat(1025) }))).toBe('bad-input');
    expect(vault.status().unlocked).toBe(false);
  });

  test('a changed byte is refused as damaged, before or after the password', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    createEntry(vault, SAMPLE);
    vault.lock();
    const path = vaultPath(vault.dir);
    const good = readFileSync(path, 'utf8');
    const flip = (data: string) => `${data[0] === 'A' ? 'B' : 'A'}${data.slice(1)}`;

    // A changed byte with the checksum left as it was: refused before any key is derived.
    const raw = JSON.parse(good);
    raw.entries[0].data = flip(raw.entries[0].data);
    writeFileSync(path, JSON.stringify(raw));
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('damaged');

    // The same change with the checksum made again: the seal does not open.
    const { sum: _sum, ...rest } = raw;
    writeFileSync(path, JSON.stringify({ ...rest, sum: checksum(JSON.stringify(rest)) }));
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('damaged');
    expect(vault.status().unlocked).toBe(false);

    writeFileSync(path, good);
    await vault.unlock({ password: MASTER });
    expect(vault.status().unlocked).toBe(true);
  });

  test('a truncated file and an unknown version are refused, each in its own words', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    vault.lock();
    const path = vaultPath(vault.dir);
    const good = readFileSync(path, 'utf8');
    writeFileSync(path, good.slice(0, Math.floor(good.length / 2)));
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('truncated');
    writeFileSync(path, '');
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('truncated');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(good), version: 2 }));
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('unknown-version');
  });

  test('no refusal says a secret', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    vault.lock();
    for (const run of [
      () => vault.unlock({ password: PASSWORD }),
      () => vault.unlock({ recoveryKey: TOTP_SECRET }),
    ]) {
      try {
        await run();
      } catch (error) {
        const said = String(error instanceof Error ? error.message : error);
        expect(said.includes(PASSWORD) || said.includes(TOTP_SECRET)).toBe(false);
      }
    }
  });
});

describe('unlock and lock', () => {
  test('the recovery key opens it, written any way, and can set a new password', async () => {
    const vault = newVault();
    const recovery = await vault.setup(MASTER);
    const id = createEntry(vault, SAMPLE).id;
    vault.lock();
    const fresh = new Vault({ dir: vault.dir, cost: CHEAP, tickMs: 0 });
    expect(await refusal(() => fresh.unlock({ recoveryKey: 'AAAA-BBBB' }))).toBe(
      'wrong-recovery-key',
    );
    const wrong = recovery.replace(/^[A-Z2-7]/, (c) => (c === 'A' ? 'B' : 'A'));
    expect(await refusal(() => fresh.unlock({ recoveryKey: wrong }))).toBe('wrong-recovery-key');
    await fresh.unlock({ recoveryKey: recovery.toLowerCase().replaceAll('-', ' ') });
    expect(fresh.status()).toMatchObject({ unlocked: true, unlockedBy: 'recovery' });
    expect(revealValue(fresh, id, 'password', null)).toBe(PASSWORD);

    await fresh.changePassword({ recoveryKey: recovery }, 'a brand new master password');
    fresh.lock();
    expect(await refusal(() => fresh.unlock({ password: MASTER }))).toBe('wrong-password');
    await fresh.unlock({ password: 'a brand new master password' });
    expect(revealValue(fresh, id, 'password', null)).toBe(PASSWORD);
    fresh.lock();
    // The recovery key still opens it after the password changed.
    await fresh.unlock({ recoveryKey: recovery });
    expect(fresh.status().unlocked).toBe(true);
  });

  test('setup is refused twice, and a short master password is refused', async () => {
    const vault = newVault();
    expect(await refusal(() => vault.setup('short'))).toBe('bad-input');
    expect(vault.isSetUp()).toBe(false);
    expect(await refusal(() => vault.unlock({ password: MASTER }))).toBe('not-set-up');
    await vault.setup(MASTER);
    expect(await refusal(() => vault.setup(MASTER))).toBe('set-up');
  });

  test('a code the page asks again by itself does not keep the vault from locking when idle', async () => {
    let now = 1_000_000_000_000;
    const vault = newVault({ now: () => now, idleMs: () => 60_000 });
    await vault.setup(MASTER);
    const entry = createEntry(vault, { name: 'With 2FA', totp: TOTP_SECRET });
    now += 30_000;
    expect(entryCode(vault, entry.id, undefined, null, false).code).toMatch(/^\d{6}$/);
    now += 30_000;
    // 60 s since the last use: the ask again in between did not restart the idle time.
    expect(vault.status().unlocked).toBe(false);
    expect(await refusal(() => entryCode(vault, entry.id, undefined, null, false))).toBe('locked');
  });

  test('it locks after the idle time, and after a gap that means the machine slept', async () => {
    let now = 1_000_000_000_000;
    const vault = newVault({ now: () => now, idleMs: () => 60_000 });
    await vault.setup(MASTER);
    now += 59_000;
    expect(listVaults(vault)).toHaveLength(1); // a use restarts the idle time
    now += 59_000;
    expect(vault.status().unlocked).toBe(true);
    now += 60_000;
    expect(vault.status()).toMatchObject({ unlocked: false, lockAt: null });
    expect(await refusal(() => listVaults(vault))).toBe('locked');

    const sleepy = newVault({ now: () => now, idleMs: () => 24 * 3_600_000 });
    await sleepy.setup(MASTER);
    sleepy.tick();
    now += 30_000;
    sleepy.tick();
    expect(sleepy.status().unlocked).toBe(true);
    now += 6 * 60_000;
    sleepy.tick();
    expect(sleepy.status().unlocked).toBe(false);
  });
});

describe('vaults and entries', () => {
  test('vaultsFor: Global everywhere, a project vault only in its project', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    const one = createVault(vault, { name: 'Billing', projectId: 'project-1' });
    createVault(vault, { name: 'Search', projectId: 'project-2', askFirst: true });
    expect(
      await refusal(() => createVault(vault, { name: 'billing', projectId: 'project-3' })),
    ).toBe('bad-input');
    expect(listVaults(vault).map((v) => v.name)).toEqual(['Global', 'Billing', 'Search']);
    expect(vaultsFor(vault, null).map((v) => v.name)).toEqual(['Global']);
    expect(vaultsFor(vault, 'project-1').map((v) => v.name)).toEqual(['Global', 'Billing']);
    expect(vaultsFor(vault, 'project-9').map((v) => v.name)).toEqual(['Global']);
    expect(listVaults(vault).find((v) => v.name === 'Search')?.askFirst).toBe(true);
    expect(one).toMatchObject({
      global: false,
      projectId: 'project-1',
      askFirst: false,
      entries: 0,
    });
  });

  test('search by name and site, move between vaults, delete; Global and a full vault stay', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    const global = listVaults(vault)[0];
    const project = createVault(vault, { name: 'Billing', projectId: 'project-1' });
    const a = createEntry(vault, { name: 'Staging admin', site: 'staging.example.com' });
    createEntry(vault, { name: 'Mail', site: 'mail.example.com' });
    expect(listEntries(vault, { q: 'STAGING' }).map((e) => e.name)).toEqual(['Staging admin']);
    expect(listEntries(vault, { q: 'mail.example' }).map((e) => e.name)).toEqual(['Mail']);
    expect(listEntries(vault).map((e) => e.name)).toEqual(['Mail', 'Staging admin']);

    const moved = updateEntry(vault, a.id, { vaultId: project.id });
    expect(moved.vaultId).toBe(project.id);
    expect(listEntries(vault, { vaultId: project.id }).map((e) => e.name)).toEqual([
      'Staging admin',
    ]);
    expect(listEntries(vault, { vaultIds: vaultsFor(vault, null).map((v) => v.id) })).toHaveLength(
      1,
    );
    expect(await refusal(() => updateEntry(vault, a.id, { vaultId: 'no-such-vault' }))).toBe(
      'not-found',
    );

    expect(await refusal(() => deleteVault(vault, project.id))).toBe('in-use');
    expect(await refusal(() => deleteVault(vault, global?.id ?? ''))).toBe('bad-input');
    deleteEntry(vault, a.id);
    deleteVault(vault, project.id);
    expect(listVaults(vault).map((v) => v.name)).toEqual(['Global']);
    expect(await refusal(() => getEntry(vault, a.id))).toBe('not-found');
  });

  test('a change keeps what it does not name and clears what it sets to null', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    const e = createEntry(vault, SAMPLE);
    const changed = updateEntry(vault, e.id, { password: null, notes: 'new notes' });
    expect(changed).toMatchObject({
      hasPassword: false,
      hasNotes: true,
      username: 'me@example.com',
    });
    expect(revealValue(vault, e.id, 'notes', null)).toBe('new notes');
    expect(await refusal(() => revealValue(vault, e.id, 'password', null))).toBe('not-found');
    expect(await refusal(() => createEntry(vault, { site: 'example.com' }))).toBe('bad-input');
    expect(await refusal(() => createEntry(vault, { name: 'X', totp: 'not base32 1890' }))).toBe(
      'bad-input',
    );
  });

  test('no list or summary holds a secret value', async () => {
    const vault = newVault();
    await vault.setup(MASTER);
    const e = createEntry(vault, SAMPLE);
    const shown = JSON.stringify([listEntries(vault), getEntry(vault, e.id), listVaults(vault), e]);
    for (const secret of [PASSWORD, TOTP_SECRET, NOTES, FIELD_VALUE, MASTER]) {
      expect(shown.includes(secret)).toBe(false);
    }
  });
});

describe('codes', () => {
  // RFC 6238, Appendix B: the seed is the ASCII digits, 20, 32 and 64 bytes long; 8 digits, 30 s.
  const seed = (bytes: number) => base32Encode(Buffer.from('1234567890'.repeat(7).slice(0, bytes)));
  const VECTORS: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];

  test("RFC 6238's published values, for SHA-1, SHA-256 and SHA-512", () => {
    const sha1: Totp = { secret: seed(20), algorithm: 'SHA1', digits: 8, period: 30 };
    const sha256: Totp = { secret: seed(32), algorithm: 'SHA256', digits: 8, period: 30 };
    const sha512: Totp = { secret: seed(64), algorithm: 'SHA512', digits: 8, period: 30 };
    for (const [seconds, one, two, five] of VECTORS) {
      expect([
        totpCode(sha1, seconds * 1000).code,
        totpCode(sha256, seconds * 1000).code,
        totpCode(sha512, seconds * 1000).code,
      ]).toEqual([one, two, five]);
    }
  });

  test('six digits by default, and the seconds left in the step', () => {
    const totp: Totp = { secret: seed(20), algorithm: 'SHA1', digits: 6, period: 30 };
    expect(totpCode(totp, 59_000)).toEqual({ code: '287082', secondsLeft: 1 });
    expect(totpCode(totp, 60_000).secondsLeft).toBe(30);
  });

  test('otpauth:// addresses and bare secrets', () => {
    expect(
      parseTotp(
        'otpauth://totp/Example:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA256&digits=8&period=60',
      ),
    ).toEqual({
      totp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60 },
      issuer: 'Example',
      account: 'me@example.com',
    });
    expect(parseTotp('otpauth://totp/me@example.com?secret=jbswy3dpehpk3pxp').totp).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    });
    expect(parseTotp(' jbsw y3dp ehpk 3pxp ', { digits: 8 }).totp).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 8,
      period: 30,
    });
    for (const bad of [
      'otpauth://hotp/Example?secret=JBSWY3DPEHPK3PXP&counter=1',
      'otpauth://totp/Example?issuer=Example',
      'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP&digits=7',
      'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP&algorithm=MD5',
      'JBSWY3DPEHPK3PX1',
      '',
      'A'.repeat(4001),
    ]) {
      expect(() => parseTotp(bad)).toThrow(VaultError);
    }
  });

  test("an entry's code, with its period and digits", async () => {
    const now = 59_000;
    const vault = newVault({ now: () => now, idleMs: () => Number.POSITIVE_INFINITY });
    await vault.setup(MASTER);
    const e = createEntry(vault, { name: 'Seeded', totp: seed(20), totpDigits: 8 });
    expect(entryCode(vault, e.id)).toEqual({
      code: '94287082',
      secondsLeft: 1,
      period: 30,
      digits: 8,
    });
    const none = createEntry(vault, { name: 'No 2FA' });
    expect(await refusal(() => entryCode(vault, none.id))).toBe('not-found');
  });
});

describe('the record', () => {
  test('every unlock, reveal, code and change is recorded, and no secret reaches the store', async () => {
    const dbPath = join(ROOT, 'record.db');
    const db = open(dbPath);
    try {
      // A clock that moves on at every read, so the record's order is certain.
      let clock = 1_700_000_000_000;
      const vault = newVault({ now: () => ++clock, record: (use) => recordUse(db, use) });
      await vault.setup(MASTER);
      const e = createEntry(vault, SAMPLE);
      revealValue(vault, e.id, 'password', null);
      revealValue(vault, e.id, 'field', 'PIN');
      entryCode(vault, e.id);
      updateEntry(vault, e.id, { password: `${PASSWORD}-2` });
      vault.lock();
      expect(await refusal(() => vault.unlock({ password: 'wrong master password' }))).toBe(
        'wrong-password',
      );
      await vault.unlock({ password: MASTER });

      const uses = listUses(db);
      expect(uses.map((u) => `${u.act}:${u.outcome}`).reverse()).toEqual([
        'setup:ok',
        'add:ok',
        'reveal:ok',
        'reveal:ok',
        'code:ok',
        'change:ok',
        'lock:ok',
        'unlock:refused',
        'unlock:ok',
      ]);
      expect(uses.find((u) => u.act === 'reveal')).toMatchObject({
        who: 'page',
        entryId: e.id,
        entryName: 'Staging admin',
      });
      expect(uses.find((u) => u.act === 'change')?.detail).toBe('password');
      expect(listUses(db, { entryId: e.id })).toHaveLength(5);

      db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const dump = JSON.stringify(db.sqlite.query('SELECT * FROM vault_uses').all());
      const bytes = readFileSync(dbPath).toString('latin1');
      for (const secret of [MASTER, PASSWORD, `${PASSWORD}-2`, TOTP_SECRET, NOTES, FIELD_VALUE]) {
        expect(dump.includes(secret)).toBe(false);
        expect(bytes.includes(secret)).toBe(false);
      }
    } finally {
      db.sqlite.close();
    }
  });
});
