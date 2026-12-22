// The check as a session asks the owner (src/core/access-ask.ts, src/cli/ask-check.ts,
// docs/access.md "When a session asks"): what reads like a missing login or tool; a first ask
// with things found turned back, not recorded; the next nearly same ask recorded with a line for
// the owner; --looked with and without a search of the session's own; nothing found; an unrelated
// question untouched; the vault locked and off, where the check still runs (a connection turns a
// token ask back, partial matches are recorded at once, off says nothing of the vault to the
// session and tells the owner it was not searched); commands
// and skills answering a tool ask, not a login ask; a provide action item; the ask_owner tool the
// same. Against a bridge in this process sharing the command's store.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import { ASK_TURNED_BACK, checkAsk } from '../src/cli/ask-check.ts';
import { serveMcp } from '../src/cli/mcp.ts';
import {
  ASK_LINE_COMPOSIO_NO_KEY,
  ASK_LINE_COMPOSIO_OFF,
  ASK_LINE_LOCKED,
  ASK_LINE_MAIL_NO_VAULT,
  ASK_LINE_MAIL_OFF,
  ASK_LINE_NOTHING,
  ASK_LINE_NOTHING_PART,
  ASK_LINE_UNREADABLE,
  ASK_LINE_VAULT_OFF,
  ASK_SHOWN,
  type AskSearch,
  type AskVerdict,
  askNamer,
  askNotSearched,
  askObject,
  askVaultLine,
  foundLine,
  lookedNotFound,
  type MissingKind,
  missingKinds,
  nearlySame,
  passedPast,
  pastLookup,
  readsLikeDecision,
  readsLikeMissing,
  relatedLine,
  siteWords,
  turnedBackMore,
  turnedBackTail,
  turnsBack,
  askVerdict as verdictOf,
  withAskLine,
} from '../src/core/access-ask.ts';
import { type Db, open } from '../src/core/db.ts';
import type { Credentials } from '../src/core/providers/credentials.ts';
import { listRecords } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { createEntry } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { ACCESS_VAULT_LOCKED, ACCESS_VAULT_OFF } from '../src/server/access-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { AccessHit, ActionRecord, QuestionRecord } from '../src/shared/types.ts';
import { makeCli, type Run } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-access-ask-', 'ask-first');
// The command and this process share one store: the bridge records, the command reads it back.
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
for (const key of Object.keys(process.env)) {
  if (/^VITRINE_(GITHUB|GITLAB|JIRA)_/.test(key)) delete process.env[key];
}

const TOKEN = 'ef'.repeat(32);
const MASTER = 'correct horse battery staple';
const BILLING_PASSWORD = 'billing-Pa55word-4471';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const MAILBOX_PASSWORD = 'mailbox-Pa55word-7741';
const ASK = 'I need the 2FA code for billing';
const AGAIN = 'I need the 2FA code for billing: the Billing entry is for the old site';

const GH_TOKEN = 'gh-token-marker-55667788';
const GH_ASK = 'I need a GitHub token';
// A connected service: GitHub through the gh CLI, its token never shown.
const credentials: Credentials = {
  github: (host) => (host === 'github.com' ? { token: GH_TOKEN, source: 'gh' } : null),
  gitlab: () => null,
  jira: () => null,
};
let db: Db;
let vault: Vault;
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';

beforeAll(async () => {
  mkdirSync(join(cli.home, 'terminals'), { recursive: true });
  writeFileSync(join(cli.home, 'terminals', 'token'), `${TOKEN}\n`);
  // A skill that gives a tool, for a tool ask.
  const skill = join(cli.claude, 'skills', 'frobnicate-widgets');
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: frobnicate-widgets\ndescription: Use when a tool must frobnicate widgets.\n---\n\nSteps.\n',
  );
  db = open();
  vault = new Vault({
    dir: join(cli.home, 'vault'),
    cost: { N: 2 ** 14, r: 8, p: 1 },
    tickMs: 0,
    record: (use) => recordUse(db, use),
  });
  setSettings(db, { vault: true });
  await vault.setup(MASTER);
  createEntry(vault, {
    name: 'Billing',
    site: 'https://billing.example.com',
    username: 'finance',
    password: BILLING_PASSWORD,
    totp: TOTP_SECRET,
  });
  // No process walk here: the session is the id the command sends.
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    token: () => TOKEN,
    vault,
    vaultFindSession: async () => null,
    connections: { credentials },
  });
  const b = bridge;
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: b.websocket,
    fetch: (req, srv) => b.fetch(req, srv) ?? new Response('upgraded'),
  });
  base = `http://127.0.0.1:${server.port}`;
  // For the tool, which runs in this process.
  process.env.VITRINE_URL = base;
});

afterAll(() => {
  server?.stop(true);
  bridge?.close();
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

/** `vitrine <args>` as session `sid`, against the bridge. */
const as = (sid: string, args: string[]): Promise<Run> =>
  cli.run(args, { env: { VITRINE_URL: base, CLAUDE_CODE_SESSION_ID: sid } });

const questions = (sid: string) =>
  listRecords(db, sid).filter((r): r is QuestionRecord => r.kind === 'question');
const actions = (sid: string) =>
  listRecords(db, sid).filter((r): r is ActionRecord => r.kind === 'action');
const lookups = (sid: string) =>
  db
    .select()
    .from(t.vaultUses)
    .where(and(eq(t.vaultUses.act, 'access'), eq(t.vaultUses.sessionId, sid)))
    .all();

const hit = (name: string): AccessHit => ({
  kind: 'vault',
  name,
  what: '',
  where: '',
  usable: true,
  reach: '',
  use: [],
  score: 3,
});

describe('reads like a missing login or tool', () => {
  // biome-ignore format: a list
  const yes = [
    'I need the 2FA code for the billing site',
    'Can you give me the password for the staging admin?',
    'What is the login for example.com?',
    'The GitHub token expired: can you make a new one?',
    "I don't have access to the staging database",
    'Please share the API key for the payments sandbox',
    'Do you have an account on the error tracker?',
    'I need to install the gcloud CLI',
    'I need an invite to the team chat workspace',
    "I can't sign in to the admin panel",
    'The e-mail code has not arrived yet',
  ];
  // biome-ignore format: a list
  const no = [
    'Which design do you prefer for the settings page?',
    'Should the login page show the logo on the left?',
    'Should I merge the pull request now?',
    'Do you want the password field to show a strength meter?',
    'Is the code ready to ship, or should I add more tests?',
    'Should the user see a toast after saving?',
    'Should I log the errors to the console?',
    'Which charting tool should we use, Recharts or visx?',
    'Should I reduce the token budget of the summaries?',
    'Should the helper access the store directly?',
    'Do you want me to rename the account page to Profile?',
  ];
  for (const text of yes) test(`yes: ${text}`, () => expect(readsLikeMissing(text)).toBe(true));
  for (const text of no) test(`no: ${text}`, () => expect(readsLikeMissing(text)).toBe(false));

  test('an item asking the owner to provide: a word naming one is enough', () => {
    expect(readsLikeMissing('Add the deploy key to the repository')).toBe(false);
    expect(readsLikeMissing('Add the deploy key to the repository', { asking: true })).toBe(true);
    expect(readsLikeMissing('Send the code from the text message', { asking: true })).toBe(true);
    expect(readsLikeMissing('Post the review reply on the pull request', { asking: true })).toBe(
      false,
    );
  });

  test('what it lacks: a login, code or token, or a tool', () => {
    const kinds = (text: string, asking = false) => [...missingKinds(text, { asking })].sort();
    expect(kinds('I need a GitHub token')).toEqual(['login']);
    expect(kinds('I need the 2FA code for the billing site')).toEqual(['login']);
    expect(kinds("I don't have access to the staging database")).toEqual(['login']);
    expect(kinds('I need to install the gcloud CLI')).toEqual(['tool']);
    expect(kinds('I need a tool to resize the screenshots')).toEqual(['tool']);
    expect(kinds('I need the gcloud tool and a token for it')).toEqual(['login', 'tool']);
    expect(kinds('Provide the code from the text message', true)).toEqual(['login']);
    expect(kinds('Which layout do you prefer for the cart?')).toEqual([]);
  });
});

describe('a decision is not an access ask', () => {
  // A question offering options, or beginning by asking leave or a choice, is recorded at once;
  // one stating a lack stays an access ask, question mark or not. [text, options, decision]
  // biome-ignore format: a table
  const table: [string, number, boolean][] = [
    ['May I start stage 1 (install Docker on the server and create the app repository)?', 3, true],
    ['May I start stage 1 (install Docker on the server and create the app repository)?', 0, true],
    ['Should I install the gcloud CLI now or after the review?', 0, true],
    ['Shall I add the API key field to the settings form?', 0, true],
    ['Can I go ahead and install the new linter?', 0, true],
    ['Do you want me to install Playwright in the e2e folder?', 0, true],
    ['Which token store should the helper use?', 0, true],
    ['Would you prefer the password reset link in the footer or the header?', 0, true],
    ['Is it ok to install the beta build on the staging server?', 0, true],
    ['I need to install a test runner: Vitest or the built-in one?', 2, true],
    ['Do you have the staging password?', 0, false],
    ['Where can I find the API key?', 0, false],
    ['May I have the staging admin login?', 0, false],
    ['I need the 2FA code for the billing site, should I wait?', 0, false],
    ['Can you give me the password for the staging admin?', 0, false],
    ["I can't sign in to the admin panel: is it ok if I wait?", 0, false],
    ['What is the login for example.com?', 0, false],
    ['The GitHub token expired: can you make a new one?', 0, false],
    ['I need to install the quarvex CLI; may I?', 0, false],
  ];
  for (const [text, options, decision] of table) {
    test(`${decision ? 'decision' : 'access ask'}${options ? ` (${options} options)` : ''}: ${text}`, () => {
      expect(readsLikeDecision(text, options)).toBe(decision);
      expect(readsLikeMissing(text, { options })).toBe(!decision);
    });
  }

  test('an item asking the owner to provide is never a decision', () => {
    expect(
      readsLikeMissing('Should I get the deploy key from the staging admin?', { asking: true }),
    ).toBe(true);
  });
});

describe('the pieces', () => {
  test('a search read back from the record', () => {
    expect(pastLookup('access "billing": 1 found (vault 1, …); vault searched; sent', 5)).toEqual({
      at: 5,
      from: 'command',
      words: 'billing',
      found: 1,
    });
    expect(pastLookup(`access from a question "${ASK}": 2 partial matches (…)`, 1)).toMatchObject({
      from: 'question',
      words: ASK,
      found: 2,
    });
    expect(
      pastLookup('access from an action item "a b": nothing found; vault off', 1),
    ).toMatchObject({ from: 'action', found: 0 });
    expect(pastLookup(`access from a question "${ASK}": 1 named (vault 1, …)`, 1)).toMatchObject({
      found: 1,
    });
    expect(pastLookup('unlock', 1)).toBeNull();
    expect(pastLookup(null, 1)).toBeNull();
  });

  test('nearly the same ask: most of the shorter one’s words in the other', () => {
    expect(nearlySame(ASK, AGAIN)).toBe(true);
    expect(nearlySame(ASK, 'Billing 2FA codes, please')).toBe(true);
    expect(nearlySame(ASK, 'I need the 2FA code for shipping')).toBe(false);
    expect(nearlySame(ASK, 'Which layout for the cart?')).toBe(false);
  });

  test('what the owner is told was not searched: only the parts the ask concerns', () => {
    const k = (...kinds: MissingKind[]): ReadonlySet<MissingKind> => new Set(kinds);
    const at = (
      vault: AskSearch['vault']['state'],
      mail?: NonNullable<AskSearch['mail']>['state'],
    ): Pick<AskSearch, 'vault' | 'mail'> => ({
      vault: { state: vault },
      mail: mail ? { state: mail } : null,
    });
    // A mail ask with reading mailboxes off: the mailboxes, never "Vitrine was searched".
    expect(askNotSearched(at('searched', 'mail-off'), k('mail'))).toEqual([ASK_LINE_MAIL_OFF]);
    expect(askNotSearched(at('searched', 'searched'), k('mail'))).toEqual([]);
    // The vault off: it, and the mailboxes in it for a mail ask.
    expect(askNotSearched(at('off', 'off'), k('mail', 'login'))).toEqual([
      ASK_LINE_VAULT_OFF,
      ASK_LINE_MAIL_NO_VAULT,
    ]);
    expect(askNotSearched(at('locked', 'locked'), k('mail'))).toEqual([
      ASK_LINE_LOCKED,
      ASK_LINE_MAIL_NO_VAULT,
    ]);
    // A token ask says nothing of mailboxes; a tool ask nothing of the vault.
    expect(askNotSearched(at('searched', 'mail-off'), k('login'))).toEqual([]);
    expect(askNotSearched(at('off', 'off'), k('login'))).toEqual([ASK_LINE_VAULT_OFF]);
    expect(askNotSearched(at('off', 'off'), k('tool'))).toEqual([]);
    expect(askNotSearched(at('locked'), k('tool'))).toEqual([]);
    // Not set up: the vault holds nothing to search.
    expect(askNotSearched(at('not-set-up', 'not-set-up'), k('login'))).toEqual([]);
    const mailAsk = 'I need the confirmation link from the e-mail';
    const nothing = { hits: [], server: null };
    const none = { again: false, looked: false };
    expect(
      verdictOf({ ...nothing, ...at('searched', 'mail-off') }, none, k('mail'), mailAsk),
    ).toMatchObject({ pass: true, line: `${ASK_LINE_NOTHING_PART} ${ASK_LINE_MAIL_OFF}` });
    expect(
      verdictOf({ ...nothing, ...at('searched', 'mail-off') }, none, k('login'), GH_ASK),
    ).toMatchObject({ pass: true, line: ASK_LINE_NOTHING });
  });

  test('the verdict', () => {
    const searched = { state: 'searched' as const };
    const found = { hits: [hit('Billing')], vault: searched, server: null };
    const none = { again: false, looked: false };
    const login: ReadonlySet<MissingKind> = new Set(['login']);
    const back: AskVerdict = { pass: false, hits: [hit('Billing')], more: 0 };
    const askVerdict = (s: AskSearch, past: typeof none, kinds: ReadonlySet<MissingKind>) =>
      verdictOf(s, past, kinds, ASK);
    expect(askVerdict(found, none, login)).toEqual(back);
    expect(askVerdict(found, { again: true, looked: false }, login)).toEqual({
      pass: true,
      line: foundLine([hit('Billing')]),
      past: true,
      said: passedPast([hit('Billing')]),
    });
    expect(askVerdict(found, { again: false, looked: true }, login).pass).toBe(true);
    expect(askVerdict({ ...found, hits: [] }, none, login)).toMatchObject({
      line: ASK_LINE_NOTHING,
    });
    // The vault's state decides only what is said of it, never whether the check runs.
    expect(askVerdict({ ...found, vault: { state: 'locked' } }, none, login)).toEqual(back);
    expect(askVerdict({ ...found, vault: { state: 'off' } }, none, login)).toEqual(back);
    expect(askVerdict({ ...found, hits: [], vault: { state: 'locked' } }, none, login)).toEqual({
      pass: true,
      line: `${ASK_LINE_NOTHING_PART} ${ASK_LINE_LOCKED}`,
      past: false,
      said: null,
    });
    expect(
      askVerdict({ ...found, hits: [], vault: { state: 'unreadable' } }, none, login),
    ).toMatchObject({ line: `${ASK_LINE_NOTHING_PART} ${ASK_LINE_UNREADABLE}` });
    // The owner is told the vault was not searched when it is off, never "Vitrine was searched".
    expect(askVerdict({ ...found, hits: [], vault: { state: 'off' } }, none, login)).toMatchObject({
      line: `${ASK_LINE_NOTHING_PART} ${ASK_LINE_VAULT_OFF}`,
    });
    expect(
      askVerdict({ ...found, hits: [], vault: { state: 'not-set-up' } }, none, login),
    ).toMatchObject({ line: ASK_LINE_NOTHING });
    // Found things keep their line, with what was not searched after it.
    expect(
      askVerdict({ ...found, vault: { state: 'off' } }, { again: true, looked: false }, login),
    ).toMatchObject({ line: `${foundLine([hit('Billing')])} ${ASK_LINE_VAULT_OFF}` });
    expect(askVaultLine('off')).toBeNull();
    expect(askVaultLine('locked')).toBe(ASK_LINE_LOCKED);
    expect(askVerdict({ ...found, server: 'down' }, none, login)).toMatchObject({
      pass: true,
      line: null,
    });
    expect(foundLine([hit('Billing'), hit('GitHub github.com')])).toBe(
      'Vitrine found 2 things that might cover this; the session says they do not: Billing, GitHub github.com.',
    );
  });

  test('what turns an ask back: a whole match that gives what is asked', () => {
    const text = 'I need it for zorbleflux';
    const searched = { state: 'searched' as const };
    const none = { again: false, looked: false };
    const login: ReadonlySet<MissingKind> = new Set(['login']);
    const tool: ReadonlySet<MissingKind> = new Set(['tool']);
    const both: ReadonlySet<MissingKind> = new Set(['login', 'tool']);
    const connection: AccessHit = { ...hit('GitHub github.com'), kind: 'connection' };
    const partial: AccessHit = { ...connection, partial: true };
    const command: AccessHit = { ...hit('vitrine deploy'), kind: 'command' };
    const skill: AccessHit = { ...hit('deploy-staging'), kind: 'skill' };
    const verdict = (hits: AccessHit[], kinds: ReadonlySet<MissingKind>) =>
      verdictOf({ hits, vault: searched, server: null }, none, kinds, text);
    const back = (h: AccessHit): AskVerdict => ({ pass: false, hits: [h], more: 0 });
    // Partial matches only: recorded at once, named for the owner and the session.
    const related = relatedLine([partial]);
    expect(related).toBe('Vitrine found 1 thing that might be related: GitHub github.com.');
    expect(verdict([partial], login)).toEqual({
      pass: true,
      line: related,
      past: false,
      said: related,
    });
    // A command or a skill that holds every word answers a tool ask, not a login ask.
    expect(verdict([command], login)).toMatchObject({ pass: true, line: relatedLine([command]) });
    expect(verdict([skill], login).pass).toBe(true);
    expect(verdict([command], tool)).toEqual(back(command));
    expect(verdict([skill], tool)).toEqual(back(skill));
    expect(verdict([command], both)).toEqual(back(command));
    // A connection or a vault entry answers a login ask, not a tool ask.
    expect(verdict([connection], login)).toEqual(back(connection));
    expect(verdict([hit('Billing')], login)).toEqual(back(hit('Billing')));
    expect(verdict([connection], tool).pass).toBe(true);
    expect(turnsBack(partial, both, text)).toBe(false);
    // Named, a partial match turns it back too.
    expect(turnsBack(partial, both, 'I need a GitHub token for zorbleflux')).toBe(true);
    expect(relatedLine([connection, command])).toBe(
      'Vitrine found 2 things that might be related: GitHub github.com, vitrine deploy.',
    );
  });

  test('the line after the detail, the detail shortened to fit', () => {
    expect(withAskLine(undefined, null)).toBeNull();
    expect(withAskLine('Context.', null)).toBe('Context.');
    expect(withAskLine(null, ASK_LINE_NOTHING)).toBe(ASK_LINE_NOTHING);
    expect(withAskLine('Context.', ASK_LINE_NOTHING)).toBe(`Context.\n\n${ASK_LINE_NOTHING}`);
    const long = withAskLine('x'.repeat(4000), ASK_LINE_NOTHING) ?? '';
    expect(long.length).toBeLessThanOrEqual(4000);
    expect(long.endsWith(ASK_LINE_NOTHING)).toBe(true);
  });
});

describe('what an ask names', () => {
  // The things a search may return for a whole sentence: each only in part, so what the ask
  // names decides.
  const thing = (h: Partial<AccessHit> & Pick<AccessHit, 'kind' | 'name'>): AccessHit => ({
    ...hit(h.name),
    partial: true,
    ...h,
  });
  const github = thing({
    kind: 'connection',
    name: 'GitHub github.com',
    site: 'github.com',
    gives: ['login', 'token'],
  });
  const jira = thing({
    kind: 'connection',
    name: 'Jira example.atlassian.net',
    site: 'example.atlassian.net',
    gives: ['login', 'token'],
  });
  const staging = thing({
    kind: 'vault',
    name: 'Staging admin',
    site: 'https://staging.example.com',
    gives: ['login'],
  });
  const billing = thing({
    kind: 'vault',
    name: 'Billing',
    site: 'https://billing.example.com',
    gives: ['login', 'code'],
  });
  const emailTesting = thing({
    kind: 'skill',
    name: 'email-testing',
    what: 'Use when a task sends e-mail and a test inbox must receive it',
  });
  const shot = thing({
    kind: 'command',
    name: 'vitrine shot',
    what: 'Take screenshots of a page and add them to this session',
  });
  const THINGS = [github, jira, staging, billing, emailTesting, shot];
  const none = { again: false, looked: false };
  const check = (text: string, asking = false) =>
    verdictOf(
      { hits: THINGS, vault: { state: 'searched' }, server: null },
      none,
      missingKinds(text, { asking }),
      text,
    );

  // biome-ignore format: a table
  const back: [string, AccessHit][] = [
    ['I need a GitHub token to open the pull request', github],
    ['Can you give me the Jira login?', jira],
    ['I need the 2FA code for billing', billing],
    ['What is the staging admin password?', staging],
    ['I need a tool to take a screenshot', shot],
  ];
  for (const [text, by] of back) {
    test(`turned back: ${text}`, () => {
      expect(check(text)).toEqual({ pass: false, hits: [by], more: 0 });
    });
  }

  // Asks nothing names: recorded, with the related line.
  // biome-ignore format: a table
  const related = [
    'I need a token for the payment provider',
    'I need access to the production database',
  ];
  for (const text of related) {
    test(`recorded, related: ${text}`, () => {
      expect(missingKinds(text).size).toBeGreaterThan(0);
      expect(check(text)).toMatchObject({ pass: true, line: relatedLine(THINGS) });
    });
  }

  // Not an access ask as a question: nothing is searched. As a provide item, "code" alone reads
  // as one, and nothing names: recorded.
  // biome-ignore format: a table
  const untouched = [
    'Which of two layouts do you prefer?',
    'I need a code review',
    'Please provide the invoice number',
  ];
  for (const text of untouched) {
    test(`not an access ask: ${text}`, () => {
      expect(missingKinds(text).size).toBe(0);
      expect(check(text, true).pass).toBe(true);
    });
  }

  test('a kind the thing does not give, or a short name alone, does not turn it back', () => {
    expect(check('I need the 2FA code for the staging admin').pass).toBe(true);
    const aws = thing({ kind: 'vault', name: 'AWS', gives: ['login'] });
    expect(turnsBack(aws, new Set(['login']), 'What is the AWS password?')).toBe(false);
    // A vault entry is named by its site's main label as well.
    expect(turnsBack(staging, new Set(['login']), 'What is the example.com password?')).toBe(true);
  });

  test(`more than ${ASK_SHOWN} named: the best ${ASK_SHOWN}, and how many more`, () => {
    const hosts = ['a', 'b', 'c', 'd', 'e'].map((x) =>
      thing({ ...github, name: `GitHub git-${x}.example.com`, site: `git-${x}.example.com` }),
    );
    const verdict = verdictOf(
      { hits: hosts, vault: { state: 'searched' }, server: null },
      none,
      new Set(['login']),
      'I need a GitHub token',
    );
    expect(verdict).toEqual({ pass: false, hits: hosts.slice(0, 3), more: 2 });
    expect(turnedBackMore(2)).toBe('And 2 more that may cover it.');
  });

  // A long sentence holds too many words for the search to find the thing it names: the things in
  // reach are named apart from the search (`named`), and the search's hits stay the related line.
  // biome-ignore format: a table
  const long: [string, AccessHit | null][] = [
    ['I am trying to finish the release notes and before I can push the branch and open the pull request for review I need a GitHub token', github],
    ['While setting up the test environment for the checkout flow on the staging server I could not sign in, what is the staging admin password?', staging],
    ['I have been working through the migration plan for the reporting service all afternoon and now I need an API key for the analytics warehouse', null],
  ];
  for (const [text, by] of long) {
    test(`long, ${by ? `turned back by ${by.name}` : 'recorded'}: ${text.slice(0, 40)}…`, () => {
      const kinds = missingKinds(text);
      expect(kinds.size).toBeGreaterThan(0);
      const s = { hits: [], named: THINGS, vault: { state: 'searched' as const }, server: null };
      expect(verdictOf(s, none, kinds, text)).toEqual(
        by
          ? { pass: false, hits: [by], more: 0 }
          : { pass: true, line: ASK_LINE_NOTHING, past: false, said: null },
      );
      // The search found something else: named still turns it back; else the related line.
      const found = { ...s, hits: [emailTesting] };
      expect(verdictOf(found, none, kinds, text)).toMatchObject(
        by ? { pass: false, hits: [by] } : { pass: true, line: relatedLine([emailTesting]) },
      );
    });
  }

  test('the naming test, cheap, over things the search did not find', () => {
    const named = askNamer('Before I push I need the 2FA code for billing, please');
    expect(THINGS.filter(named)).toEqual([billing]);
    const plugin = { kind: 'skill' as const, name: 'example-plugin:email-testing' };
    expect(named(plugin)).toBe(false);
    expect(askNamer('Is there an email testing inbox?')(plugin)).toBe(true);
  });

  test('what an ask asks for: the frame of asking and its purpose cut', () => {
    expect(askObject('I need a GitHub token to open the pull request')).toEqual([
      'github',
      'token',
    ]);
    expect(askObject('I need a tool to take a screenshot')).toEqual(['take', 'screenshot']);
    expect(askObject('I need access to the production database')).toEqual([
      'production',
      'database',
    ]);
    expect(askObject('Please install jq so that I can parse the output')).toEqual(['jq']);
    expect(askObject('Can you give me the Jira login?')).toEqual(['jira', 'login']);
  });

  test('the words a site is named by', () => {
    expect(siteWords('github.com', 'GitHub')).toEqual(['github']);
    expect(siteWords('example.atlassian.net', 'Jira')).toEqual(['example', 'jira']);
    expect(siteWords('https://www.billing.example.co.uk/login', null)).toEqual(['example']);
    expect(siteWords('localhost', null)).toEqual(['localhost']);
  });
});

describe('vitrine question', () => {
  test('things found: the first ask is turned back with them, not recorded; exit 4', async () => {
    const run = await as('ask-first', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(4);
    expect(run.out).toContain(
      `Not asked yet: Vitrine has 1 thing that may cover "${ASK}". Use it:`,
    );
    expect(run.out).toContain('1. Billing  [vault entry]');
    expect(run.out).toContain('vitrine vault code "Billing"');
    expect(run.out).toContain(turnedBackTail('question'));
    expect(run.out).not.toContain(BILLING_PASSWORD);
    expect(run.out).not.toContain(TOTP_SECRET);
    expect(questions('ask-first')).toHaveLength(0);
    expect(lookups('ask-first').map((u) => u.detail)).toEqual([
      expect.stringMatching(/^access from a question "I need the 2FA code for billing": 1 found/),
    ]);
  });

  test('asked again nearly the same: recorded, the owner told what Vitrine found', async () => {
    const run = await as('ask-first', ['question', AGAIN, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('Vitrine found 1 thing that might cover this (Billing)');
    expect(run.out).toContain('recorded q1 question');
    const [q] = questions('ask-first');
    expect(q?.detail).toBe(foundLine([hit('Billing')]));
    // Never blocks twice: a third ask goes through too.
    expect((await as('ask-first', ['question', ASK, '--default', 'wait'])).code).toBe(0);
  });

  test('--looked without a search of its own in 30 minutes: turned back, saying so', async () => {
    const run = await as('ask-looked-no', ['question', ASK, '--default', 'wait', '--looked']);
    expect(run.code).toBe(4);
    expect(run.out).toContain(lookedNotFound('--looked'));
    expect(questions('ask-looked-no')).toHaveLength(0);
  });

  test('--looked after its own vitrine access: recorded at once, with the line', async () => {
    expect((await as('ask-looked', ['access', 'billing'])).code).toBe(0);
    const run = await as('ask-looked', ['question', ASK, '--default', 'wait', '--looked']);
    expect(run.code).toBe(0);
    expect(questions('ask-looked')[0]?.detail).toBe(foundLine([hit('Billing')]));
  });

  test('nothing found: recorded, its detail saying Vitrine was searched', async () => {
    const run = await as('ask-none', [
      'question',
      'I need the password for the zebrafjord portal',
      '--default',
      'wait',
      '--detail',
      'For the export.',
    ]);
    expect(run.code).toBe(0);
    expect(questions('ask-none')[0]?.detail).toBe(`For the export.\n\n${ASK_LINE_NOTHING}`);
  });

  test('a question that does not read like a missing login: untouched, nothing searched', async () => {
    const run = await as('ask-other', [
      'question',
      'Which layout do you prefer for the cart?',
      '--default',
      'the first',
    ]);
    expect(run.code).toBe(0);
    expect(questions('ask-other')[0]?.detail ?? null).toBeNull();
    expect(lookups('ask-other')).toHaveLength(0);
  });
});

describe('vitrine action --kind provide', () => {
  test('turned back the first time, recorded the second with the line in its why', async () => {
    const args = ['action', 'Provide the 2FA code for billing', '--kind', 'provide'];
    const first = await as('act-provide', args);
    expect(first.code).toBe(4);
    expect(first.out).toContain('Not recorded yet: Vitrine has 1 thing');
    expect(first.out).toContain(turnedBackTail('action'));
    expect(actions('act-provide')).toHaveLength(0);
    const second = await as('act-provide', [...args, '--why', 'For the invoice run.']);
    expect(second.code).toBe(0);
    expect(actions('act-provide')[0]?.why).toBe(
      `For the invoice run. ${foundLine([hit('Billing')])}`,
    );
    expect(lookups('act-provide')[0]?.detail).toMatch(/^access from an action item "/);
  });

  test('another kind is not searched', async () => {
    const run = await as('act-manual', ['action', 'Rotate the API key', '--kind', 'manual']);
    expect(run.code).toBe(0);
    expect(lookups('act-manual')).toHaveLength(0);
  });
});

/** A JSON-RPC reply of the tool, as far as these tests read it. */
type Reply = { result?: { content?: { text?: string }[]; isError?: boolean } };

/** The tool in this process, as session `sid`: one call, its text. */
async function tool(sid: string, args: Record<string, unknown>): Promise<string> {
  const input = new PassThrough();
  const out: (Reply & { id?: number })[] = [];
  const done = serveMcp({
    input,
    write: (line) => out.push(JSON.parse(line) as Reply & { id?: number }),
    sessionId: sid,
    cwd: cli.home,
    waitSeconds: 1,
    pollMs: 20,
  });
  input.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_owner', arguments: args } })}\n`,
  );
  let reply: Reply | undefined;
  for (let i = 0; i < 1000 && !reply; i++) {
    reply = out.find((m) => m.id === 1);
    if (!reply) await Bun.sleep(10);
  }
  input.end();
  await done;
  return reply?.result?.content?.[0]?.text ?? '';
}

describe('the ask_owner tool', () => {
  test('the same: turned back first, recorded with the line when asked again', async () => {
    const first = await tool('tool-ask', { questions: [{ question: ASK, default: 'wait' }] });
    expect(first).toContain('Not asked yet: Vitrine has 1 thing');
    expect(questions('tool-ask')).toHaveLength(0);
    await tool('tool-ask', { questions: [{ question: AGAIN, default: 'wait' }] });
    expect(questions('tool-ask')[0]?.detail).toBe(foundLine([hit('Billing')]));
  });

  test('one turned back, the other asked as usual', async () => {
    const text = await tool('tool-two', {
      questions: [
        { question: ASK, default: 'wait' },
        { question: 'Which layout do you prefer for the cart?', default: 'the first' },
      ],
    });
    expect(text).toContain('Not asked yet');
    expect(questions('tool-two').map((q) => q.text)).toEqual([
      'Which layout do you prefer for the cart?',
    ]);
  });

  test('looked: true after its own vitrine access: recorded at once', async () => {
    expect((await as('tool-looked', ['access', 'billing'])).code).toBe(0);
    await tool('tool-looked', { questions: [{ question: ASK, default: 'wait' }], looked: true });
    expect(questions('tool-looked')[0]?.detail).toBe(foundLine([hit('Billing')]));
    const refused = await tool('tool-looked-no', {
      questions: [{ question: ASK, default: 'wait' }],
      looked: true,
    });
    expect(refused).toContain(lookedNotFound('looked'));
  });

  test('a question with options is a decision: recorded at once, though Vitrine has its words', async () => {
    const options = [{ label: 'Now' }, { label: 'Later' }];
    const text = await tool('tool-choice', {
      questions: [{ question: ASK, default: 'wait', options }],
    });
    expect(text).not.toContain('Not asked yet');
    expect(questions('tool-choice').map((q) => [q.text, q.detail])).toEqual([[ASK, null]]);
  });
});

describe('the vault locked or off', () => {
  test('locked: the check runs; one line says so to the session and the owner', async () => {
    vault.lock('owner');
    const run = await as('ask-locked', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).toContain(ASK_LINE_LOCKED);
    expect(run.out).not.toContain(ACCESS_VAULT_LOCKED);
    // Nothing else holds the words: searched, nothing matches, the vault not searched.
    expect(questions('ask-locked')[0]?.detail).toBe(`${ASK_LINE_NOTHING_PART} ${ASK_LINE_LOCKED}`);
  });

  test('locked: a connection still turns a token ask back', async () => {
    const run = await as('ask-locked-gh', ['question', GH_ASK, '--default', 'wait']);
    expect(run.code).toBe(ASK_TURNED_BACK);
    expect(run.out).toContain(ASK_LINE_LOCKED);
    expect(run.out).toContain('1. GitHub github.com  [connection]');
    expect(questions('ask-locked-gh')).toHaveLength(0);
  });

  test('off: nothing found is recorded as such; the owner hears the vault was not searched', async () => {
    setSettings(db, { vault: false });
    const run = await as('ask-off', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).not.toContain(ACCESS_VAULT_OFF);
    expect(run.out).not.toMatch(/vault/i);
    expect(questions('ask-off')[0]?.detail).toBe(`${ASK_LINE_NOTHING_PART} ${ASK_LINE_VAULT_OFF}`);
  });

  test('off: a token of a connected service turns the first ask back, the second is recorded', async () => {
    const first = await as('off-gh', ['question', GH_ASK, '--default', 'wait']);
    expect(first.code).toBe(ASK_TURNED_BACK);
    expect(first.out).toContain(`Not asked yet: Vitrine has 1 thing that may cover "${GH_ASK}".`);
    expect(first.out).toContain('1. GitHub github.com  [connection]');
    expect(first.out).toContain('gh auth status');
    expect(first.out).not.toContain(ACCESS_VAULT_OFF);
    expect(first.out).not.toContain(GH_TOKEN);
    expect(questions('off-gh')).toHaveLength(0);
    const second = await as('off-gh', ['question', GH_ASK, '--default', 'wait']);
    expect(second.code).toBe(0);
    expect(second.out).toContain('Vitrine found 1 thing that might cover this (GitHub github.com)');
    expect(second.out).not.toMatch(/vault/i);
    // The owner's line ends saying the vault was not searched; the session hears nothing of it.
    expect(questions('off-gh')[0]?.detail).toBe(
      `${foundLine([hit('GitHub github.com')])} ${ASK_LINE_VAULT_OFF}`,
    );
  });

  test('off: a sentence naming the connection turns the first ask back, the second is recorded', async () => {
    const text = 'I need a GitHub token to open the pull request';
    const first = await as('off-gh-sentence', ['question', text, '--default', 'wait']);
    expect(first.code).toBe(ASK_TURNED_BACK);
    expect(first.out).toContain('1. GitHub github.com  [connection]');
    expect(questions('off-gh-sentence')).toHaveLength(0);
    const second = await as('off-gh-sentence', ['question', text, '--default', 'wait']);
    expect(second.code).toBe(0);
    expect(questions('off-gh-sentence')).toHaveLength(1);
  });

  test('off: a long sentence the search cannot match still names the connection', async () => {
    const text =
      'I am trying to finish the release notes and before I can push the branch and open the ' +
      'pull request for review I need a GitHub token';
    const first = await as('off-gh-long', ['question', text, '--default', 'wait']);
    expect(first.code).toBe(ASK_TURNED_BACK);
    expect(first.out).toContain('1. GitHub github.com  [connection]');
    expect(questions('off-gh-long')).toHaveLength(0);
    // The record counts what the ask named, so the second ask goes through.
    expect(lookups('off-gh-long')[0]?.detail).toMatch(/^access from a question ".*": \d+ named /);
    const second = await as('off-gh-long', ['question', text, '--default', 'wait']);
    expect(second.code).toBe(0);
    expect(questions('off-gh-long')[0]?.detail).toContain('GitHub github.com');
  });

  test('off: only partial matches nothing names: recorded at once, named in one line for both, the owner told of the vault', async () => {
    // The skill holds part of the words; a login ask is not turned back by a skill.
    const run = await as('off-partial', [
      'question',
      'I need a token for the frobnicate widgets',
      '--default',
      'wait',
    ]);
    const related = 'Vitrine found 1 thing that might be related: \\S*frobnicate-widgets\\.';
    const line = new RegExp(`^${related} ${ASK_LINE_VAULT_OFF.replace(/\./g, '\\.')}$`);
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/Vitrine found 1 thing that might be related: \S*frobnicate-widgets\./);
    expect(run.out).not.toMatch(/vault/i);
    expect(questions('off-partial')[0]?.detail).toMatch(line);
  });
});

/** A command of Vitrine's, as the check is given it. */
const spec = (name: string, summary: string) => ({
  name,
  group: 'run' as const,
  summary,
  run: () => {},
});

describe('commands and skills', () => {
  test('a login ask is not turned back by a command that merely holds its words', async () => {
    // The vault off, as the describe above leaves it: the owner's line says so, the session's not.
    setSettings(db, { vault: false });
    const checked = await checkAsk(db, 'cmd-login', 'I need access to the quarvex console', {
      from: 'question',
      commands: [spec('quarvex', 'Open the quarvex console')],
    });
    const line = relatedLine([hit('vitrine quarvex')]);
    expect(checked).toEqual({ pass: true, line: `${line} ${ASK_LINE_VAULT_OFF}`, text: line });
  });

  test('a tool ask is turned back by a command that holds its words', async () => {
    const text = 'I need to install the quarvex tool';
    const commands = [spec('quarvex', 'Install and run the quarvex tool')];
    const first = await checkAsk(db, 'cmd-tool', text, { from: 'question', commands });
    expect(first?.pass).toBe(false);
    expect(first?.text).toContain('1. vitrine quarvex  [command]');
    const second = await checkAsk(db, 'cmd-tool', text, { from: 'question', commands });
    expect(second).toMatchObject({ pass: true, line: foundLine([hit('vitrine quarvex')]) });
  });

  test('the same words offering options, or asking leave, are a decision: not searched', async () => {
    const text = 'I need to install the quarvex tool';
    const commands = [spec('quarvex', 'Install and run the quarvex tool')];
    expect(
      await checkAsk(db, 'cmd-choice', text, { from: 'question', commands, options: 2 }),
    ).toBeNull();
    const leave = 'May I install the quarvex tool on the server and create its repository?';
    expect(await checkAsk(db, 'cmd-leave', leave, { from: 'question', commands })).toBeNull();
    const run = await as('cli-choice', [
      'question',
      leave,
      '--option',
      'yes',
      '--option',
      'not yet',
      '--option',
      'never',
      '--default',
      'wait',
    ]);
    expect(run.code).toBe(0);
    expect(questions('cli-choice')).toHaveLength(1);
  });

  test('a tool ask is turned back by a skill that gives it', async () => {
    const run = await as('skill-tool', [
      'question',
      'I need a tool to frobnicate the widgets',
      '--default',
      'wait',
    ]);
    expect(run.code).toBe(ASK_TURNED_BACK);
    expect(run.out).toMatch(/1\. \S*frobnicate-widgets {2}\[skill\]/);
    expect(questions('skill-tool')).toHaveLength(0);
  });
});

describe('reads like mail a mailbox holds', () => {
  const mail = (text: string, asking = false) => missingKinds(text, { asking }).has('mail');
  // biome-ignore format: a list
  const yes = [
    'The e-mail code has not arrived yet',
    'I need the verification code',
    'Can you send me the sign-in link for the staging site?',
    'I need the confirmation e-mail for the new account',
    'The reset link expired',
    'I need the code from the e-mail',
    'I need a password reset for the admin panel',
    'Has the confirmation email arrived?',
  ];
  // biome-ignore format: a list
  const no = [
    'Should the confirmation email use the new template?',
    'Should I send the confirmation e-mail to the customer?',
    'I need the link to the design doc',
    'Should I reset the password field after a failed save?',
    'I need the 2FA code for the billing site',
    'Can you add a link to the docs in the footer?',
    'Which mailbox layout do you prefer?',
  ];
  for (const text of yes) test(`yes: ${text}`, () => expect(mail(text)).toBe(true));
  for (const text of no) test(`no: ${text}`, () => expect(mail(text)).toBe(false));

  test('a provide item needs only the words; a code that may come either way is both', () => {
    expect(mail('Provide the sign-in link', true)).toBe(true);
    expect(mail('Provide the link to the design doc', true)).toBe(false);
    expect([...missingKinds('I need the verification code')].sort()).toEqual(['login', 'mail']);
    expect([...missingKinds('I need the 2FA code for billing')]).toEqual(['login']);
  });

  test('a mailbox turns back a mail ask, whoever sent it, and nothing else', () => {
    const box: AccessHit = { ...hit('Team inbox'), kind: 'mailbox', gives: ['mail', 'code'] };
    const text = 'I need the code from the e-mail';
    expect(turnsBack(box, missingKinds(text), text)).toBe(true);
    expect(turnsBack({ ...box, partial: true }, missingKinds(text), text)).toBe(true);
    expect(turnsBack(box, missingKinds(ASK), ASK)).toBe(false);
    // An older server's mailbox, without gives: the same.
    expect(turnsBack({ ...box, gives: undefined }, new Set<MissingKind>(['mail']), text)).toBe(
      true,
    );
    // A login is not asked to give mail: the token it names is still its own.
    const github: AccessHit = {
      ...hit('GitHub github.com'),
      kind: 'connection',
      site: 'github.com',
      gives: ['login', 'token'],
      partial: true,
    };
    const token = 'I need the GitHub token from the e-mail';
    expect(turnsBack(github, missingKinds(token), token)).toBe(true);
  });
});

describe('mailboxes', () => {
  const MAIL_ASK = 'Can you send me the sign-in link for the staging site?';

  test('set up: the vault on and unlocked, reading mailboxes on, one in Global', async () => {
    setSettings(db, { vault: true, mailboxes: true });
    vault.lock('owner');
    await vault.unlock({ password: MASTER });
    createEntry(vault, {
      name: 'Team inbox',
      kind: 'mailbox',
      username: 'team@example.net',
      password: MAILBOX_PASSWORD,
      mailbox: { address: 'team@example.net', host: '127.0.0.1', port: 993 },
    });
  });

  test('an ask for an e-mailed link: turned back with the mailbox and its command; exit 4', async () => {
    const run = await as('ask-mail', ['question', MAIL_ASK, '--default', 'wait']);
    expect(run.code).toBe(ASK_TURNED_BACK);
    expect(run.out).toContain('Not asked yet: Vitrine has 1 thing that may cover');
    expect(run.out).toContain('1. Team inbox  [mailbox]');
    expect(run.out).toContain('vitrine mail link --from <site>');
    expect(run.out).not.toContain(MAILBOX_PASSWORD);
    expect(questions('ask-mail')).toHaveLength(0);
  });

  test('asked again nearly the same: recorded, the owner told of the mailbox', async () => {
    const again = `${MAIL_ASK} It goes to the old address.`;
    const run = await as('ask-mail', ['question', again, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(questions('ask-mail')[0]?.detail).toBe(foundLine([hit('Team inbox')]));
  });

  test('--looked after its own vitrine access: recorded at once', async () => {
    expect((await as('ask-mail-looked', ['access', 'sign-in link'])).code).toBe(0);
    const run = await as('ask-mail-looked', [
      'question',
      MAIL_ASK,
      '--default',
      'wait',
      '--looked',
    ]);
    expect(run.code).toBe(0);
    expect(questions('ask-mail-looked')[0]?.detail).toBe(foundLine([hit('Team inbox')]));
  });

  test('a password reset as a provide action item: turned back the first time', async () => {
    const checked = await checkAsk(db, 'ask-mail-reset', 'I need a password reset for the shop', {
      from: 'action',
    });
    expect(checked?.pass).toBe(false);
    expect(checked?.text).toContain('Not recorded yet');
    expect(checked?.text).toContain('Team inbox  [mailbox]');
  });

  test('a 2FA code ask is turned back by the 2FA entry alone, not the mailbox', async () => {
    const checked = await checkAsk(db, 'ask-mail-2fa', ASK, { from: 'question' });
    expect(checked?.pass).toBe(false);
    expect(checked?.text).toContain('1. Billing  [vault entry]');
    expect(checked?.text).not.toContain('[mailbox]');
  });

  test('an ordinary question that names a mailbox is not turned back', async () => {
    const text = 'Which mailbox layout do you prefer?';
    const checked = await checkAsk(db, 'ask-mail-plain', text, { from: 'question' });
    expect(checked === null || checked.pass).toBe(true);
  });

  test('reading them off: the same ask is not turned back; only the owner hears mailboxes were not searched', async () => {
    setSettings(db, { mailboxes: false });
    const checked = await checkAsk(db, 'ask-mail-off', MAIL_ASK, { from: 'question' });
    expect(checked?.pass).toBe(true);
    expect(checked?.text ?? '').not.toMatch(/mailbox|Team inbox/i);
    expect(checked?.line).toBe(`${ASK_LINE_NOTHING_PART} ${ASK_LINE_MAIL_OFF}`);
  });
});

describe('Composio apps', () => {
  const app = (usable: boolean, partial = true): AccessHit => ({
    ...hit('Gmail (Composio app)'),
    kind: 'tool',
    usable,
    partial,
    gives: [],
    site: null,
    app: { name: 'Gmail', toolkit: 'gmail', mode: 'read' },
  });
  const search = (hits: AccessHit[], named: AccessHit[] = []): AskSearch => ({
    hits,
    named,
    vault: { state: 'searched' },
    mail: { state: 'searched' },
    composio: { state: 'searched', message: null },
    server: null,
  });

  test('a usable app the ask names turns back an ask of any kind', () => {
    const text = 'I need access to Gmail to read the invoice';
    expect(turnsBack(app(true), missingKinds(text), text)).toBe(true);
    expect(turnsBack(app(true), new Set(['tool']), 'I need the gmail app')).toBe(true);
    expect(turnsBack(app(true), new Set(['mail']), 'the code from the Gmail mail')).toBe(true);
  });

  test('scoped out, unnamed or with nothing missing, it never does', () => {
    const text = 'I need access to Gmail to read the invoice';
    expect(turnsBack(app(false), missingKinds(text), text)).toBe(false);
    expect(turnsBack(app(true), missingKinds(text), 'I need access to the invoice')).toBe(false);
    expect(turnsBack(app(true), new Set(), text)).toBe(false);
  });

  test('it comes first among what turns an ask back', () => {
    const text = 'I need access to Gmail for the staging deploy';
    const other: AccessHit = { ...hit('Staging deploy'), kind: 'vault', gives: ['login'] };
    const v = verdictOf(
      search([other], [app(true)]),
      { again: false, looked: false },
      missingKinds(text),
      text,
    );
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.hits[0]?.app?.toolkit).toBe('gmail');
  });

  test('an approval question stays a decision', () => {
    const text = 'Should I read the invoices through Gmail?';
    expect(missingKinds(text).size).toBe(0);
    expect(missingKinds('Do you want me to use Gmail or Outlook?', { options: 2 }).size).toBe(0);
  });

  test('off or without a key, the owner line names the part to an ask about an app', () => {
    const kinds = new Set<MissingKind>(['tool']);
    const off = { vault: { state: 'searched' as const }, mail: null };
    expect(askNotSearched({ ...off, composio: { state: 'off', message: 'off' } }, kinds)).toEqual([
      ASK_LINE_COMPOSIO_OFF,
    ]);
    expect(
      askNotSearched({ ...off, composio: { state: 'no-key', message: 'no key' } }, kinds),
    ).toEqual([ASK_LINE_COMPOSIO_NO_KEY]);
    // Not about an app (no message), or nothing missing: nothing said.
    expect(askNotSearched({ ...off, composio: { state: 'off', message: null } }, kinds)).toEqual(
      [],
    );
    expect(
      askNotSearched({ ...off, composio: { state: 'off', message: 'off' } }, new Set()),
    ).toEqual([]);
    const v = verdictOf(
      {
        hits: [],
        vault: { state: 'searched' },
        composio: { state: 'off', message: 'off' },
        server: null,
      },
      { again: false, looked: false },
      kinds,
      'I need the gmail app',
    );
    expect(v.pass && v.line).toBe(`${ASK_LINE_NOTHING_PART} ${ASK_LINE_COMPOSIO_OFF}`);
  });
});
