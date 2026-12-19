import { describe, expect, test } from 'bun:test';
import type { VaultEntrySummary, VaultInfo, VaultUse } from '@shared/types';
import { ENTRY_ACTIONS, VAULT } from './glossary-vault';
import {
  codeClock,
  codeText,
  detailText,
  emptyEntryForm,
  entryButtons,
  entryFormOf,
  entryFormProblems,
  entryInput,
  entryMenu,
  generatePassword,
  looksLikeRecoveryKey,
  newPasswordProblem,
  otpauthLabel,
  REVEAL_MS,
  recordLine,
  revealLeft,
  revealRequest,
  searchEntries,
  siteHref,
  sortEntries,
  sortVaults,
  strength,
  totpProblem,
  vaultLabel,
  vaultRow,
} from './vault';

// RFC 6238's test secret, the ASCII "12345678901234567890", as base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

const projects: Record<string, string> = { p1: 'shop', p2: 'blog' };
const project = (id: string) => projects[id] ?? null;

const vault = (v: Partial<VaultInfo> & { id: string; name: string }): VaultInfo => ({
  global: false,
  projectId: null,
  ...v,
});
const GLOBAL = vault({ id: 'g', name: 'Global', global: true });
const SHOP = vault({ id: 'v1', name: 'shop', projectId: 'p1' });
const BLOG = vault({ id: 'v2', name: 'staging', projectId: 'p2' });

const summary = (
  e: Partial<VaultEntrySummary> & { id: string; name: string },
): VaultEntrySummary => ({
  vaultId: 'g',
  ...e,
});

describe('vaults', () => {
  test('Global first, then project vaults by the project’s name; a second name follows it', () => {
    expect(sortVaults([BLOG, SHOP, GLOBAL], project).map((v) => v.id)).toEqual(['g', 'v2', 'v1']);
    expect(vaultLabel(GLOBAL, project)).toBe('Global');
    expect(vaultLabel(SHOP, project)).toBe('shop');
    expect(vaultLabel(BLOG, project)).toBe('blog · staging');
    expect(vaultLabel(vault({ id: 'x', name: 'old', projectId: 'gone' }), project)).toBe(
      `${VAULT.vaults.unknownProject} · old`,
    );
  });
});

describe('rows', () => {
  test('a row shows name, site, user name, its vault and whether it has 2FA; never a value', () => {
    const e = summary({
      id: 'e1',
      name: 'Shop admin',
      vaultId: 'v1',
      site: ' shop.example.com ',
      username: 'me@example.com',
      hasPassword: true,
      totp: { algorithm: 'SHA1', digits: 6, period: 30 },
      hasNotes: true,
    });
    const row = vaultRow(e, [GLOBAL, SHOP], project);
    expect(row).toEqual({
      id: 'e1',
      name: 'Shop admin',
      site: 'shop.example.com',
      username: 'me@example.com',
      vault: 'shop',
      hasPassword: true,
      has2fa: true,
      mailbox: false,
    });
    expect(vaultRow(summary({ id: 'e2', name: 'x' }), [GLOBAL], project).has2fa).toBe(false);
  });

  test('sorted by name then site, any case; search matches name or site, any case', () => {
    const list = [
      summary({ id: '1', name: 'beta', site: 'b.example.com' }),
      summary({ id: '2', name: 'Alpha', site: 'z.example.com' }),
      summary({ id: '3', name: 'alpha', site: 'a.example.com' }),
    ];
    expect(sortEntries(list).map((e) => e.id)).toEqual(['3', '2', '1']);
    expect(searchEntries(list, 'B.EXAMPLE').map((e) => e.id)).toEqual(['1']);
    expect(searchEntries(list, 'alp').map((e) => e.id)).toEqual(['2', '3']);
    expect(searchEntries(list, '  ')).toHaveLength(3);
  });

  test('a site opens over https unless it names its own http(s) scheme', () => {
    expect(siteHref('example.com/login')).toBe('https://example.com/login');
    expect(siteHref('http://intranet.example')).toBe('http://intranet.example');
    expect(siteHref('javascript:alert(1)')).toBeNull();
    expect(siteHref('')).toBeNull();
  });
});

describe('codes', () => {
  test('the countdown runs from the seconds the code route answered', () => {
    const answer = { secondsLeft: 20, period: 30 };
    expect(codeClock(answer, 1000, 1000)).toEqual({
      left: 20,
      fraction: 20 / 30,
      ending: false,
      over: false,
    });
    expect(codeClock(answer, 1000, 6500)).toMatchObject({ left: 15, fraction: 0.5 });
    expect(codeClock(answer, 1000, 17_000)).toMatchObject({ left: 4, ending: true, over: false });
    expect(codeClock(answer, 1000, 60_000)).toMatchObject({ left: 0, over: true });
  });

  test('a code reads in two halves', () => {
    expect(codeText('287082')).toBe('287 082');
    expect(codeText('94287082')).toBe('9428 7082');
  });
});

describe('revealing', () => {
  test('a revealed value hides itself again after 30 seconds', () => {
    expect(REVEAL_MS).toBe(30_000);
    expect(revealLeft(0, 0)).toBe(30);
    expect(revealLeft(0, 29_001)).toBe(1);
    expect(revealLeft(0, 30_000)).toBe(0);
    expect(revealLeft(0, 99_000)).toBe(0);
  });

  test('what each Reveal asks the server for', () => {
    expect(revealRequest('password')).toEqual({ field: 'password' });
    expect(revealRequest('notes')).toEqual({ field: 'notes' });
    expect(revealRequest('field:PIN')).toEqual({ field: 'field', name: 'PIN' });
  });
});

describe('the 2FA secret, checked as the server checks it', () => {
  test('base32 in any case, with spaces, dashes or padding', () => {
    expect(totpProblem(RFC_SECRET)).toBeNull();
    expect(totpProblem('gezd gnbv-gy3t qojq==')).toBeNull();
    expect(totpProblem('GEZ1')).toBe(VAULT.check.base32);
    expect(totpProblem('A')).toBe(VAULT.check.base32);
    expect(totpProblem('')).toBe(VAULT.check.base32);
  });

  test('an otpauth://totp/ address, its parameters checked', () => {
    const ok = 'otpauth://totp/Example:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example';
    expect(totpProblem(ok)).toBeNull();
    expect(totpProblem(`${ok}&algorithm=SHA256&digits=8&period=60`)).toBeNull();
    expect(totpProblem('otpauth://hotp/Example?secret=JBSWY3DPEHPK3PXP')).toBe(VAULT.check.hotp);
    expect(totpProblem('otpauth://totp/Example?issuer=Example')).toBe(VAULT.check.noSecret);
    expect(totpProblem(`${ok}&algorithm=MD5`)).toBe(VAULT.check.algorithm);
    expect(totpProblem(`${ok}&digits=7`)).toBe(VAULT.check.digits);
    expect(totpProblem(`${ok}&period=0`)).toBe(VAULT.check.period);
    expect(totpProblem('otpauth:nonsense')).toBe(VAULT.check.unreadable);
    expect(totpProblem('otpauth://totp/%E0%A4%A?secret=JBSWY3DPEHPK3PXP')).toBe(
      VAULT.check.unreadable,
    );
  });

  test('the address’s issuer and account', () => {
    expect(
      otpauthLabel('otpauth://totp/Example:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Shop'),
    ).toEqual({ issuer: 'Shop', account: 'me@example.com' });
    expect(otpauthLabel('otpauth://totp/me?secret=JBSWY3DPEHPK3PXP')).toEqual({
      issuer: null,
      account: 'me',
    });
    expect(otpauthLabel(RFC_SECRET)).toBeNull();
  });
});

describe('the entry form', () => {
  test('a name is needed; a bad 2FA secret is named, a removed one is not checked', () => {
    const form = { ...emptyEntryForm('g'), totp: 'not base32!' };
    expect(entryFormProblems(form)).toEqual({ name: VAULT.check.name, totp: VAULT.check.base32 });
    expect(entryFormProblems({ ...form, name: 'x', removeTotp: true })).toEqual({});
  });

  test('add sends what is filled in', () => {
    const form = {
      ...emptyEntryForm('v1'),
      name: ' Shop ',
      username: 'me',
      password: ' p ',
      totp: ` ${RFC_SECRET} `,
    };
    expect(entryInput(form, null)).toEqual({
      vaultId: 'v1',
      name: 'Shop',
      username: 'me',
      password: ' p ',
      totp: RFC_SECRET,
    });
  });

  test('an edit keeps every value not typed again, clears a removed one, moves on a new vault', () => {
    const stored = summary({ id: 'e1', name: 'Shop', site: 'shop.example.com', hasPassword: true });
    const form = entryFormOf(stored);
    expect(form.password).toBe('');
    expect(entryInput(form, stored)).toEqual({
      name: 'Shop',
      site: 'shop.example.com',
      username: null,
    });
    expect(
      entryInput({ ...form, removePassword: true, notes: 'n', vaultId: 'v1' }, stored),
    ).toEqual({
      name: 'Shop',
      site: 'shop.example.com',
      username: null,
      password: null,
      notes: 'n',
      vaultId: 'v1',
    });
  });
});

describe('passwords', () => {
  test('the strength hint', () => {
    expect(strength('abc')).toBe('short');
    expect(strength('x'.repeat(1025))).toBe('long');
    expect(strength('aaaaaaaaaaaa')).toBe('weak');
    expect(strength('correcthorse')).toBe('fair');
    expect(strength('correct horse battery staple')).toBe('strong');
  });

  test('a new master password needs 10 characters, then the same twice', () => {
    expect(newPasswordProblem('short', 'short')).toBe(VAULT.strength.short);
    expect(newPasswordProblem('long enough!', 'long enough?')).toBe(VAULT.strength.mismatch);
    expect(newPasswordProblem('long enough!', 'long enough!')).toBeNull();
  });

  test('a recovery key is told from a password by its shape', () => {
    const key = Array.from({ length: 13 }, () => 'ABCD').join('-');
    expect(looksLikeRecoveryKey(key)).toBe(true);
    expect(looksLikeRecoveryKey(key.toLowerCase().replace(/-/g, ' '))).toBe(true);
    expect(looksLikeRecoveryKey('correct horse battery staple')).toBe(false);
  });

  test('Generate draws without bias: bytes past the last whole round are skipped', () => {
    let calls = 0;
    const fill = (bytes: Uint8Array) => {
      bytes.fill(calls === 0 ? 250 : 0);
      calls += 1;
    };
    expect(generatePassword(fill)).toBe('A'.repeat(24));
    expect(calls).toBe(2);
    let n = 0;
    const counting = (bytes: Uint8Array) => {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = (n * 7) % 256;
        n += 1;
      }
    };
    const made = generatePassword(counting, 32);
    expect(made).toHaveLength(32);
    expect(made).not.toMatch(/[0O1lI]/);
  });
});

describe('the record', () => {
  const use = (u: Partial<VaultUse>): VaultUse => ({
    id: 'u1',
    at: 1000,
    who: 'page',
    act: 'reveal',
    outcome: 'ok',
    ...u,
  });
  const fmt = { when: (ms: number) => `at ${ms}` };

  test('when, who, what, in words; a session links to itself', () => {
    expect(recordLine(use({ entryName: 'Shop', detail: 'password' }), fmt)).toEqual({
      id: 'u1',
      when: 'at 1000',
      who: 'This page',
      sessionId: null,
      act: 'Revealed',
      entry: 'Shop',
      detail: 'password',
      refused: false,
    });
    const line = recordLine(
      use({ who: 'session', sessionId: 's1', act: 'code', outcome: 'refused' }),
      fmt,
    );
    expect(line).toMatchObject({
      who: 'A session',
      sessionId: 's1',
      act: 'Made a 2FA code',
      refused: true,
    });
  });

  test('the detail’s words', () => {
    expect(detailText('password, totp, fields')).toBe('password, 2FA secret, custom fields');
    expect(detailText('field PIN')).toBe('custom field PIN');
    expect(detailText('idle')).toBe('unused for a while');
    expect(detailText(null)).toBeNull();
  });
});

describe('an entry’s menu', () => {
  const others = [
    { id: 'g', label: 'Global' },
    { id: 'v1', label: 'shop' },
  ];

  test('every copy it lacks is disabled saying why; Move lists the other vaults; Delete is last', () => {
    const bare = entryMenu(
      { vaultId: 'g', username: null, hasPassword: false, totp: null },
      others,
    );
    expect(bare.find((e) => e.id === 'copyUsername')?.disabled).toBe(VAULT.menu.noUsername);
    expect(bare.find((e) => e.id === 'copyPassword')?.disabled).toBe(VAULT.menu.noPassword);
    expect(bare.find((e) => e.id === 'copyCode')?.disabled).toBe(VAULT.menu.noCode);
    expect(bare.find((e) => e.id === 'move')?.sub?.map((s) => s.arg)).toEqual(['v1']);
    expect(bare.at(-1)?.id).toBe('delete');
    const alone = entryMenu({ vaultId: 'g', username: 'me' }, [{ id: 'g', label: 'Global' }]);
    expect(alone.find((e) => e.id === 'move')?.disabled).toBe(VAULT.menu.noOtherVault);
  });

  test('every button a row shows is in its menu, under the same words', () => {
    const e = {
      vaultId: 'g',
      username: 'me',
      hasPassword: true,
      totp: { algorithm: 'SHA1', digits: 6, period: 30 },
    } as const;
    const menu = entryMenu(e, others);
    expect(entryButtons(e)).toEqual(['copyPassword', 'copyCode']);
    for (const action of entryButtons(e)) {
      const found = menu.find((m) => m.id === action);
      expect(found?.label).toBe(ENTRY_ACTIONS[action]);
      expect(found?.disabled ?? null).toBeNull();
    }
  });
});
