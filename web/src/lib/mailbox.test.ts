import { describe, expect, test } from 'bun:test';
import { MAIL_PRESETS } from '@shared/mail-presets';
import type { ComposioApp, VaultEntrySummary, VaultUse } from '@shared/types';
import { ENTRY_ACTIONS, VAULT } from './glossary-vault';
import {
  canSaveMailbox,
  composioAccount,
  composioChoice,
  emptyMailboxForm,
  type MailboxForm,
  mailboxFormOf,
  mailboxInput,
  mailboxProblems,
  mailboxScope,
  mailboxServer,
  mailboxTestCall,
  serverChoice,
  testText,
  typesServer,
} from './mailbox';
import { entryButtons, entryMenu, mailDetailText, recordLine, vaultRow } from './vault';

const form = (over: Partial<MailboxForm> = {}): MailboxForm => ({
  ...emptyMailboxForm('g'),
  ...over,
});

const gmail = MAIL_PRESETS.find((p) => p.provider === 'Gmail');
const outlook = MAIL_PRESETS.find((p) => p.provider === 'Outlook.com');

describe('the preset from the address’s domain', () => {
  test('a preset domain gives its server and hint; any case, spaces around ignored', () => {
    const choice = serverChoice('  Someone@GMAIL.com ');
    expect(choice.kind === 'preset' ? choice.preset : null).toBe(gmail ?? null);
    expect(mailboxServer(form({ address: 'someone@gmail.com' }))).toEqual({
      host: 'imap.gmail.com',
      port: 993,
    });
    expect(typesServer(form({ address: 'someone@gmail.com' }))).toBe(false);
  });

  test('a provider marked not yet is said plainly and cannot be saved or tested', () => {
    const f = form({ address: 'someone@outlook.com', password: 'app-pass' });
    expect(serverChoice(f.address).kind).toBe('not-yet');
    const problems = mailboxProblems(f, null);
    expect(problems.notYet).toBe(VAULT.mailbox.notYet('Outlook.com', outlook?.notYet ?? ''));
    expect(canSaveMailbox(problems)).toBe(false);
    expect(mailboxServer(f)).toBeNull();
    expect(mailboxTestCall(f, null)).toBeNull();
  });

  test('an unknown domain asks for the server and port; a subdomain of a preset is unknown', () => {
    expect(serverChoice('me@mail.example.org')).toEqual({
      kind: 'other',
      domain: 'mail.example.org',
    });
    expect(serverChoice('me@sub.gmail.com').kind).toBe('other');
    const f = form({ address: 'me@mail.example.org', password: 'pw' });
    expect(typesServer(f)).toBe(true);
    expect(mailboxProblems(f, null).host).toBe(VAULT.mailboxCheck.host);
    expect(mailboxServer(f)).toBeNull();
    const typed = { ...f, host: ' IMAP.Example.org ', port: '993' };
    expect(mailboxProblems(typed, null)).toEqual({});
    expect(mailboxServer(typed)).toEqual({ host: 'imap.example.org', port: 993 });
    expect(mailboxProblems({ ...typed, host: 'imap example' }, null).host).toBe(
      VAULT.mailboxCheck.badHost,
    );
    expect(mailboxProblems({ ...typed, port: '0' }, null).port).toBe(VAULT.mailboxCheck.port);
    expect(mailboxProblems({ ...typed, port: '99999' }, null).port).toBe(VAULT.mailboxCheck.port);
  });

  test('no address yet or not an address: nothing below is decided', () => {
    expect(serverChoice('').kind).toBe('none');
    expect(serverChoice('someone').kind).toBe('none');
    expect(serverChoice('someone@localhost').kind).toBe('none');
    expect(mailboxProblems(form(), null).address).toBe(VAULT.mailboxCheck.address);
    expect(mailboxProblems(form({ address: 'someone' }), null).address).toBe(
      VAULT.mailboxCheck.notAddress,
    );
  });

  test('another server over a preset is typed, and only then', () => {
    const f = form({ address: 'me@gmail.com', otherServer: true, host: 'imap.example.net' });
    expect(typesServer(f)).toBe(true);
    expect(mailboxServer(f)).toEqual({ host: 'imap.example.net', port: 993 });
  });
});

describe('the entry sent', () => {
  test('a new mailbox: name and user name default to the address, the preset’s server', () => {
    const f = form({ address: ' me@gmail.com ', password: 'app pass 1234', vaultId: 'v1' });
    expect(mailboxProblems(f, null)).toEqual({});
    expect(mailboxInput(f)).toEqual({
      kind: 'mailbox',
      name: 'me@gmail.com',
      username: 'me@gmail.com',
      vaultId: 'v1',
      password: 'app pass 1234',
      mailbox: { address: 'me@gmail.com', host: 'imap.gmail.com', port: 993, security: 'tls' },
    });
  });

  test('a new mailbox needs a password; an edit keeps the stored one and sends none', () => {
    const f = form({ address: 'me@gmail.com' });
    expect(mailboxProblems(f, null).password).toBe(VAULT.mailboxCheck.password);
    expect(mailboxProblems(f, { hasPassword: true })).toEqual({});
    expect('password' in mailboxInput(f)).toBe(false);
  });

  test('an entry’s form: its own server typed when it is not its preset’s', () => {
    const entry: VaultEntrySummary = {
      id: 'm1',
      vaultId: 'g',
      name: 'Shop inbox',
      username: 'me@gmail.com',
      hasPassword: true,
      kind: 'mailbox',
      mailbox: { address: 'me@gmail.com', host: 'imap.gmail.com', port: 993, security: 'tls' },
    };
    expect(mailboxFormOf(entry)).toEqual({
      ...emptyMailboxForm('g'),
      address: 'me@gmail.com',
      name: 'Shop inbox',
      host: 'imap.gmail.com',
      through: 'imap',
      accountId: '',
    });
    const own: VaultEntrySummary = {
      ...entry,
      mailbox: { address: 'me@gmail.com', host: 'imap.example.net', port: 993, security: 'tls' },
    };
    expect(mailboxFormOf(own).otherServer).toBe(true);
  });
});

describe('Test', () => {
  test('a typed password tests the typed sign-in; none on an edit tests the stored one', () => {
    const f = form({ address: 'me@gmail.com', password: 'pw', username: 'me' });
    expect(mailboxTestCall(f, null)).toEqual({
      route: 'typed',
      request: {
        address: 'me@gmail.com',
        host: 'imap.gmail.com',
        port: 993,
        username: 'me',
        password: 'pw',
      },
    });
    const stored = { ...f, password: '' };
    expect(mailboxTestCall(stored, null)).toBeNull();
    expect(mailboxTestCall(stored, { id: 'm1', hasPassword: true })).toEqual({
      route: 'entry',
      id: 'm1',
      request: { host: 'imap.gmail.com', port: 993, username: 'me' },
    });
  });

  test('the answer in words: reached with folders and the newest mail, or the reason', () => {
    const when = () => '5 min ago';
    const server = { host: 'imap.example.org', port: 993 };
    expect(testText({ reached: true, folders: 12, newest: 1, reason: null }, server, when)).toBe(
      VAULT.mailbox.reached(12, '5 min ago'),
    );
    expect(testText({ reached: true, folders: 1, newest: null, reason: null }, server, when)).toBe(
      'Reached: 1 folder, nothing in the inbox.',
    );
    for (const reason of ['auth', 'connect', 'tls', 'timeout', 'closed', 'protocol'] as const) {
      const text = testText({ reached: false, folders: null, newest: null, reason }, server, when);
      expect(text).toBe(VAULT.mailbox.reason[reason]('imap.example.org:993'));
    }
    expect(
      testText({ reached: false, folders: null, newest: null, reason: null }, null, when),
    ).toBe(VAULT.mailbox.reason.other(''));
  });
});

describe('who may read it: the sentence under the vault picker', () => {
  test('Global: every session; a project’s vault: that project’s sessions', () => {
    const project = (id: string) => (id === 'p1' ? 'shop' : null);
    expect(mailboxScope({ global: true, projectId: null }, project)).toBe(
      VAULT.mailbox.scopeGlobal,
    );
    expect(mailboxScope({ global: false, projectId: 'p1' }, project)).toBe(
      VAULT.mailbox.scopeProject('shop'),
    );
    expect(mailboxScope({ global: false, projectId: 'p9' }, project)).toBe(
      VAULT.mailbox.scopeProject(VAULT.vaults.unknownProject),
    );
  });
});

describe('a mailbox entry on the page', () => {
  const box: VaultEntrySummary = {
    id: 'm1',
    vaultId: 'g',
    name: 'Shop inbox',
    username: 'me@gmail.com',
    hasPassword: true,
    kind: 'mailbox',
    mailbox: { address: 'me@gmail.com', host: 'imap.gmail.com', port: 993, security: 'tls' },
  };

  test('its row: told apart, its address for a site; its button is Test, also in its menu', () => {
    const row = vaultRow(
      box,
      [{ id: 'g', name: 'Global', global: true, projectId: null }],
      () => null,
    );
    expect(row.mailbox).toBe(true);
    expect(row.site).toBe('me@gmail.com');
    expect(entryButtons(box)).toEqual(['test']);
    const menu = entryMenu(box, [{ id: 'g', label: 'Global' }]);
    expect(menu.find((m) => m.id === 'test')?.label).toBe(ENTRY_ACTIONS.test);
    const login = entryMenu({ ...box, kind: 'login' }, [{ id: 'g', label: 'Global' }]);
    expect(login.some((m) => m.id === 'test')).toBe(false);
  });

  test('a mail act in the record: the kind of read in words, never more', () => {
    expect(mailDetailText('list; session found by its process')).toBe(
      `${VAULT.mailReads.list}; session found by its process`,
    );
    expect(mailDetailText('test')).toBe(VAULT.mailReads.test ?? '');
    const use: VaultUse = {
      id: 'u1',
      at: 0,
      who: 'page',
      act: 'mail',
      outcome: 'ok',
      entryName: 'Shop inbox',
      detail: 'test',
    };
    const line = recordLine(use, { when: () => 'now' });
    expect(line.act).toBe('Read mail');
    expect(line.detail).toBe(VAULT.mailReads.test ?? '');
  });
});

describe('through Composio', () => {
  const gmailApp = (p: Partial<ComposioApp> = {}): ComposioApp =>
    ({
      id: 'r1',
      toolkit: 'gmail',
      name: 'Gmail',
      accountId: 'ca_1',
      label: 'agents.example@gmail.com',
      alias: null,
      state: 'active',
      ...p,
    }) as ComposioApp;
  const through = (p: Partial<MailboxForm> = {}): MailboxForm => ({
    ...emptyMailboxForm('v-global'),
    address: 'agents.example@gmail.com',
    through: 'composio',
    ...p,
  });

  test('offered for Gmail while Composio is on and the app connected', () => {
    const choice = composioChoice('agents.example@gmail.com', [gmailApp()]);
    expect(choice).toEqual({
      kind: 'offer',
      toolkit: 'gmail',
      accounts: [{ id: 'ca_1', label: 'agents.example@gmail.com' }],
    });
  });

  test('else one sentence saying what to do first; nothing for other providers', () => {
    expect(composioChoice('agents.example@gmail.com', null)).toEqual({
      kind: 'first',
      text: VAULT.mailbox.composioOff('Gmail'),
    });
    expect(composioChoice('agents.example@gmail.com', [gmailApp({ state: 'expired' })])).toEqual({
      kind: 'first',
      text: VAULT.mailbox.composioConnect('Gmail'),
    });
    expect(
      composioChoice('agents.example@gmail.com', [gmailApp({ toolkit: 'outlook' })]).kind,
    ).toBe('first');
    expect(composioChoice('me@example.net', [gmailApp()])).toEqual({ kind: 'none' });
  });

  test('no server and no password needed; an account is', () => {
    const offer = composioChoice('agents.example@gmail.com', [gmailApp()]);
    expect(mailboxProblems(through(), null, offer)).toEqual({});
    const two = composioChoice('agents.example@gmail.com', [
      gmailApp(),
      gmailApp({ id: 'r2', accountId: 'ca_2', label: 'other.example@gmail.com' }),
    ]);
    expect(mailboxProblems(through(), null, two).composio).toBe(VAULT.mailboxCheck.account);
    expect(mailboxProblems(through({ accountId: 'ca_2' }), null, two)).toEqual({});
    const first = composioChoice('agents.example@gmail.com', null);
    expect(mailboxProblems(through(), null, first).composio).toBe(
      VAULT.mailbox.composioOff('Gmail'),
    );
  });

  test('the entry sent and the Test asked for', () => {
    const offer = composioChoice('agents.example@gmail.com', [gmailApp()]);
    expect(mailboxInput(through(), offer)).toEqual({
      kind: 'mailbox',
      name: 'agents.example@gmail.com',
      username: 'agents.example@gmail.com',
      vaultId: 'v-global',
      mailbox: {
        address: 'agents.example@gmail.com',
        transport: 'composio',
        composio: { toolkit: 'gmail', accountId: 'ca_1' },
      },
    });
    expect(mailboxTestCall(through(), null, offer)).toEqual({
      route: 'typed',
      request: {
        address: 'agents.example@gmail.com',
        composio: { toolkit: 'gmail', accountId: 'ca_1' },
      },
    });
    expect(composioAccount(through({ accountId: 'ca_9' }), offer)).toBe('ca_1');
  });

  test('an entry through Composio opens as one, and a failed Test says Composio', () => {
    const entry = {
      id: 'e1',
      vaultId: 'v-global',
      name: 'agents.example@gmail.com',
      kind: 'mailbox',
      mailbox: {
        address: 'agents.example@gmail.com',
        host: '',
        port: 0,
        security: 'tls',
        transport: 'composio',
        composio: { toolkit: 'gmail', accountId: 'ca_1' },
      },
    } satisfies VaultEntrySummary;
    const f = mailboxFormOf(entry);
    expect(f.through).toBe('composio');
    expect(f.accountId).toBe('ca_1');
    expect(
      testText({ reached: false, folders: null, newest: null, reason: 'composio' }, null, String),
    ).toBe(VAULT.mailbox.reason.composio(VAULT.mailbox.server));
  });
});
