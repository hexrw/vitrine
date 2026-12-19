import { describe, expect, test } from 'bun:test';
import { VAULT } from './glossary-vault';
import {
  exportCsv,
  exportFileName,
  fieldsFrom,
  formatOf,
  type ImportRow,
  importBatches,
  importInput,
  importList,
  importPreview,
  isVaultFile,
  parseCsv,
  parseExportEntries,
  parseImportCsv,
  siteHost,
} from './vault-import';

const SECRET = 'JBSWY3DPEHPK3PXP';
const BITWARDEN_HEADER =
  'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp';

describe('CSV', () => {
  test('quotes, doubled quotes, commas and line breaks inside quoted fields', () => {
    const { records, unclosedAt } = parseCsv(
      'a,b,c\n"one, two","say ""hi""","line 1\nline 2"\nplain,,end\n',
    );
    expect(unclosedAt).toBe(null);
    expect(records).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 2, cells: ['one, two', 'say "hi"', 'line 1\nline 2'] },
      { line: 4, cells: ['plain', '', 'end'] },
    ]);
  });

  test('a byte-order mark, CRLF, empty lines and a last line with no line break', () => {
    const { records } = parseCsv('\uFEFFname,url\r\n\r\nx,"a\r\nb"\r\n,\r\n\ny,z');
    expect(records.map((r) => r.cells)).toEqual([
      ['name', 'url'],
      ['x', 'a\nb'],
      ['y', 'z'],
    ]);
    expect(records[0]?.cells[0]).toBe('name');
    expect(records.map((r) => r.line)).toEqual([1, 3, 7]);
  });

  test('a quoted field never closed is reported by the line it opened on', () => {
    const { records, unclosedAt } = parseCsv('name,notes\nok,fine\nbad,"never closed\nmore');
    expect(records.map((r) => r.cells[0])).toEqual(['name', 'ok']);
    expect(unclosedAt).toBe(3);
  });
});

describe('formats, by their header row', () => {
  test('Bitwarden (and Vaultwarden), 1Password and its variants, the generic one in any order', () => {
    expect(formatOf(BITWARDEN_HEADER.split(','))).toBe('bitwarden');
    expect(formatOf(['Title', 'Url', 'Username', 'Password', 'OTPAuth', 'Notes'])).toBe(
      '1password',
    );
    expect(formatOf(['Title', 'Website', 'Username', 'Password', 'Notes', 'Tags'])).toBe(
      '1password',
    );
    expect(formatOf(['NOTES', 'Password', 'TOTP', 'Username', 'URL', 'Name'])).toBe('generic');
    expect(formatOf(['name', 'colour'])).toBe(null);
    expect(formatOf(['when', 'what'])).toBe(null);
  });

  test('an unknown header is one problem, and an empty file another', () => {
    const unknown = parseImportCsv('when,what\n1,2\n');
    expect(unknown.format).toBe(null);
    expect(unknown.problems).toEqual([{ line: 1, reason: VAULT.importProblem.header }]);
    expect(parseImportCsv('\n\n').problems).toEqual([
      { line: 1, reason: VAULT.importProblem.empty },
    ]);
  });
});

describe('Bitwarden rows', () => {
  const file = [
    BITWARDEN_HEADER,
    `Work,1,login,Staging admin,"two lines,\nof notes","PIN: 1234\nRegion: eu",0,"https://staging.example.com,https://alt.example.com",admin@example.com,"pa,ss ""word""",${SECRET}`,
    ',,note,A secure note,just text,,0,,,,',
    ',,login,,,,0,https://www.example.org/login,me,pw,',
    ',,login,,,,0,,,pw-without-name,',
    ',,card,My card,,,0,,,,',
    `,,login,Bad 2FA,,,0,,,pw,not-base32!`,
    `,,login,Via address,,,0,,,pw,otpauth://totp/Example:me?secret=${SECRET}&issuer=Example`,
    '',
  ].join('\n');
  const parsed = parseImportCsv(file);

  test('logins become entries: the first address, fields as name: value, values as written', () => {
    expect(parsed.format).toBe('bitwarden');
    expect(parsed.rows[0]).toEqual({
      line: 2,
      name: 'Staging admin',
      site: 'https://staging.example.com',
      username: 'admin@example.com',
      password: 'pa,ss "word"',
      totp: SECRET,
      notes: 'two lines,\nof notes',
      fields: [
        { name: 'PIN', value: '1234' },
        { name: 'Region', value: 'eu' },
      ],
    });
    expect(parsed.rows.find((r) => r.name === 'Via address')?.totp?.startsWith('otpauth://')).toBe(
      true,
    );
  });

  test('a login without a name takes its site’s host; secure notes are skipped and counted', () => {
    expect(parsed.rows.map((r) => r.name)).toEqual(['Staging admin', 'example.org', 'Via address']);
    expect(parsed.notesSkipped).toBe(1);
  });

  test('rows that cannot be read say why, by the line they start on', () => {
    expect(parsed.problems).toEqual([
      { line: 7, reason: VAULT.importProblem.noName },
      { line: 8, reason: VAULT.importProblem.notLogin('card') },
      { line: 9, reason: VAULT.check.base32 },
    ]);
  });
});

describe('1Password and the generic format', () => {
  test('1Password: Title, Url, Username, Password, OTPAuth, Notes', () => {
    const parsed = parseImportCsv(
      `Title,Url,Username,Password,OTPAuth,Notes\nMail,https://mail.example.com,me,pw1,otpauth://totp/Mail?secret=${SECRET},\n`,
    );
    expect(parsed.format).toBe('1password');
    expect(parsed.rows).toEqual([
      {
        line: 2,
        name: 'Mail',
        site: 'https://mail.example.com',
        username: 'me',
        password: 'pw1',
        totp: `otpauth://totp/Mail?secret=${SECRET}`,
        notes: null,
        fields: [],
      },
    ]);
  });

  test('generic: any order, any case', () => {
    const parsed = parseImportCsv(`TOTP,Password,NAME,url\n${SECRET},pw,Shop,shop.example.com\n`);
    expect(parsed.format).toBe('generic');
    expect(parsed.rows[0]).toMatchObject({
      name: 'Shop',
      site: 'shop.example.com',
      password: 'pw',
      totp: SECRET,
    });
  });
});

const row = (name: string, site: string | null, totp: string | null = null): ImportRow => ({
  line: 1,
  name,
  site,
  username: null,
  password: 'pw',
  totp,
  notes: null,
  fields: [],
});

describe('the preview', () => {
  test('duplicates by name (any case) and site host, of the vault and of earlier rows', () => {
    const existing = [{ name: 'Staging admin', site: 'https://staging.example.com/' }];
    const rows = [
      row('staging ADMIN', 'staging.example.com', SECRET),
      row('Staging admin', 'other.example.com'),
      row('New one', null, SECRET),
      row('new one', null),
    ];
    const skip = importPreview(rows, existing, false);
    expect(skip.add.map((r) => r.name)).toEqual(['Staging admin', 'New one']);
    expect(skip.duplicates.map((r) => r.name)).toEqual(['staging ADMIN', 'new one']);
    expect(skip.withTotp).toBe(1);
    const all = importPreview(rows, existing, true);
    expect(all.add).toHaveLength(4);
    expect(all.withTotp).toBe(2);
  });

  test('the list of what Import adds: names and hosts only, duplicates imported too marked', () => {
    const existing = [{ name: 'Staging admin', site: 'https://staging.example.com/' }];
    const rows: ImportRow[] = [
      { ...row('staging admin', 'https://staging.example.com', SECRET), line: 2 },
      {
        ...row('Shop', 'https://shopper:hunter2@www.Shop.example.com/login?token=abc'),
        line: 3,
        username: 'shopper',
        notes: 'PIN 4417',
        fields: [{ name: 'Recovery', value: 'r3cov3ry' }],
      },
      { ...row('No site', null), line: 5 },
    ];
    const skip = importList(importPreview(rows, existing, false));
    expect(skip).toEqual([
      { line: 3, name: 'Shop', site: 'shop.example.com', duplicate: false },
      { line: 5, name: 'No site', site: '', duplicate: false },
    ]);
    const all = importList(importPreview(rows, existing, true));
    expect(all.map((i) => [i.name, i.duplicate])).toEqual([
      ['staging admin', true],
      ['Shop', false],
      ['No site', false],
    ]);
    // Never a user name, a password, a 2FA secret, a note, a field or a URL's own secrets.
    const shown = JSON.stringify(all);
    for (const secret of ['shopper', 'hunter2', 'pw', SECRET, 'PIN 4417', 'r3cov3ry', 'token']) {
      expect(shown).not.toContain(secret);
    }
  });

  test('a site’s host: scheme, www, path and case aside', () => {
    expect(siteHost('HTTPS://www.Example.com/a?b')).toBe('example.com');
    expect(siteHost(null)).toBe('');
  });

  test('what is sent: one input per row into the chosen vault, in batches', () => {
    expect(importInput(row('A', 'a.example.com'), 'v1')).toEqual({
      vaultId: 'v1',
      name: 'A',
      site: 'a.example.com',
      username: null,
      password: 'pw',
      totp: null,
      notes: null,
      fields: null,
    });
    const inputs = Array.from({ length: 450 }, (_, i) => importInput(row(`E${i}`, null), 'v'));
    expect(importBatches(inputs).map((b) => b.length)).toEqual([200, 200, 50]);
    const big = [0, 1, 2].map((i) => ({ name: `big ${i}`, notes: 'x'.repeat(1000) }));
    expect(importBatches(big, 2500).map((b) => b.length)).toEqual([2, 1]);
  });
});

describe('the exports', () => {
  test('the plain CSV reads back as the generic format, value for value', () => {
    const entries = [
      {
        vault: 'Global',
        name: 'Staging admin',
        site: 'https://staging.example.com',
        username: 'me',
        password: ' spaced, "quoted" ',
        totp: `otpauth://totp/Staging%20admin?secret=${SECRET}&algorithm=SHA1&digits=6&period=30`,
        notes: 'line 1\nline 2',
        fields: [{ name: 'PIN', value: '1234' }],
      },
      { vault: 'Shop', name: 'Bare', site: null, username: null, password: null, totp: null },
    ];
    const csv = exportCsv(entries);
    expect(csv.split('\r\n')[0]).toBe('name,url,username,password,totp,notes,fields,vault');
    const back = parseImportCsv(csv);
    expect(back.format).toBe('generic');
    expect(back.problems).toEqual([]);
    expect(back.rows.map(({ line: _line, ...r }) => r)).toEqual([
      {
        name: 'Staging admin',
        site: 'https://staging.example.com',
        username: 'me',
        password: ' spaced, "quoted" ',
        totp: entries[0]?.totp ?? null,
        notes: 'line 1\nline 2',
        fields: [{ name: 'PIN', value: '1234' }],
      },
      {
        name: 'Bare',
        site: null,
        username: null,
        password: null,
        totp: null,
        notes: null,
        fields: [],
      },
    ]);
  });

  test('custom fields: a name given twice is numbered, a line without ": " is a name', () => {
    expect(fieldsFrom('PIN: 1\nPIN: 2\nflag\n')).toEqual([
      { name: 'PIN', value: '1' },
      { name: 'PIN (2)', value: '2' },
      { name: 'flag', value: '' },
    ]);
  });

  test('an exported vault file is told from a CSV; its entries are checked as rows', () => {
    expect(isVaultFile('{"version":1,"kdf":{},"keys":{},"vaults":[],"entries":[]}')).toBe(true);
    expect(isVaultFile('name,url\n')).toBe(false);
    expect(isVaultFile('{not json')).toBe(false);
    const parsed = parseExportEntries([
      { vault: 'Global', name: 'Kept', password: 'pw', totp: SECRET },
      { vault: 'Global', name: 'Broken', totp: 'not-base32!' },
    ]);
    expect(parsed.format).toBe('vitrine');
    expect(parsed.rows.map((r) => r.name)).toEqual(['Kept']);
    expect(parsed.problems).toEqual([{ line: 2, reason: VAULT.check.base32 }]);
  });

  test('the file’s name says the day and the kind', () => {
    const at = new Date(2026, 11, 8);
    expect(exportFileName('csv', at)).toBe('vitrine-vault-2026-12-08.csv');
    expect(exportFileName('vitrine', at)).toBe('vitrine-vault-2026-12-08.vault.json');
  });
});
