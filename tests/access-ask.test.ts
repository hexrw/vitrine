// The check as a session asks the owner (src/core/access-ask.ts, src/cli/ask-check.ts,
// docs/access.md "When a session asks"): what reads like a missing login or tool; a first ask
// with things found turned back, not recorded; the next nearly same ask recorded with a line for
// the owner; --looked with and without a search of the session's own; nothing found; an unrelated
// question untouched; the vault locked and off, where the check still runs (a connection turns a
// token ask back, partial matches are recorded at once, off says nothing of the vault); commands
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
  ASK_LINE_LOCKED,
  ASK_LINE_NOTHING,
  ASK_LINE_UNREADABLE,
  askVaultLine,
  askVerdict,
  foundLine,
  lookedNotFound,
  type MissingKind,
  missingKinds,
  nearlySame,
  passedPast,
  pastLookup,
  readsLikeMissing,
  relatedLine,
  turnedBackTail,
  turnsBack,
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
    'Should I install the gcloud CLI?',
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
    expect(kinds('Should I install the gcloud CLI?')).toEqual(['tool']);
    expect(kinds('I need a tool to resize the screenshots')).toEqual(['tool']);
    expect(kinds('I need the gcloud tool and a token for it')).toEqual(['login', 'tool']);
    expect(kinds('Provide the code from the text message', true)).toEqual(['login']);
    expect(kinds('Which layout do you prefer for the cart?')).toEqual([]);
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
    expect(pastLookup('unlock', 1)).toBeNull();
    expect(pastLookup(null, 1)).toBeNull();
  });

  test('nearly the same ask: most of the shorter one’s words in the other', () => {
    expect(nearlySame(ASK, AGAIN)).toBe(true);
    expect(nearlySame(ASK, 'Billing 2FA codes, please')).toBe(true);
    expect(nearlySame(ASK, 'I need the 2FA code for shipping')).toBe(false);
    expect(nearlySame(ASK, 'Which layout for the cart?')).toBe(false);
  });

  test('the verdict', () => {
    const searched = { state: 'searched' as const };
    const found = { hits: [hit('Billing')], vault: searched, server: null };
    const none = { again: false, looked: false };
    const login: ReadonlySet<MissingKind> = new Set(['login']);
    expect(askVerdict(found, none, login)).toEqual({ pass: false });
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
    expect(askVerdict({ ...found, vault: { state: 'locked' } }, none, login)).toEqual({
      pass: false,
    });
    expect(askVerdict({ ...found, vault: { state: 'off' } }, none, login)).toEqual({ pass: false });
    expect(askVerdict({ ...found, hits: [], vault: { state: 'locked' } }, none, login)).toEqual({
      pass: true,
      line: `${ASK_LINE_NOTHING} ${ASK_LINE_LOCKED}`,
      past: false,
      said: null,
    });
    expect(
      askVerdict({ ...found, hits: [], vault: { state: 'unreadable' } }, none, login),
    ).toMatchObject({ line: `${ASK_LINE_NOTHING} ${ASK_LINE_UNREADABLE}` });
    expect(askVerdict({ ...found, hits: [], vault: { state: 'off' } }, none, login)).toMatchObject({
      line: ASK_LINE_NOTHING,
    });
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
      askVerdict({ hits, vault: searched, server: null }, none, kinds);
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
    expect(verdict([command], tool)).toEqual({ pass: false });
    expect(verdict([skill], tool)).toEqual({ pass: false });
    expect(verdict([command], both)).toEqual({ pass: false });
    // A connection or a vault entry answers a login ask, not a tool ask.
    expect(verdict([connection], login)).toEqual({ pass: false });
    expect(verdict([hit('Billing')], login)).toEqual({ pass: false });
    expect(verdict([connection], tool).pass).toBe(true);
    expect(turnsBack(partial, both)).toBe(false);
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
});

describe('the vault locked or off', () => {
  test('locked: the check runs; one line says so to the session and the owner', async () => {
    vault.lock('owner');
    const run = await as('ask-locked', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).toContain(ASK_LINE_LOCKED);
    expect(run.out).not.toContain(ACCESS_VAULT_LOCKED);
    // Nothing else holds the words: searched, nothing matches, the vault not searched.
    expect(questions('ask-locked')[0]?.detail).toBe(`${ASK_LINE_NOTHING} ${ASK_LINE_LOCKED}`);
  });

  test('locked: a connection still turns a token ask back', async () => {
    const run = await as('ask-locked-gh', ['question', GH_ASK, '--default', 'wait']);
    expect(run.code).toBe(ASK_TURNED_BACK);
    expect(run.out).toContain(ASK_LINE_LOCKED);
    expect(run.out).toContain('1. GitHub github.com  [connection]');
    expect(questions('ask-locked-gh')).toHaveLength(0);
  });

  test('off: nothing found is recorded as such, and nothing is said of the vault', async () => {
    setSettings(db, { vault: false });
    const run = await as('ask-off', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).not.toContain(ACCESS_VAULT_OFF);
    expect(run.out).not.toMatch(/vault/i);
    expect(questions('ask-off')[0]?.detail).toBe(ASK_LINE_NOTHING);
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
    expect(questions('off-gh')[0]?.detail).toBe(foundLine([hit('GitHub github.com')]));
  });

  test('off: only partial matches: recorded at once, named in one line for both', async () => {
    const run = await as('off-partial', [
      'question',
      'I need a GitHub token for zorbleflux',
      '--default',
      'wait',
    ]);
    const line = relatedLine([hit('GitHub github.com')]);
    expect(run.code).toBe(0);
    expect(run.out).toContain(line);
    expect(run.out).not.toMatch(/vault/i);
    expect(questions('off-partial')[0]?.detail).toBe(line);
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
    const checked = await checkAsk(db, 'cmd-login', 'I need access to the quarvex console', {
      from: 'question',
      commands: [spec('quarvex', 'Open the quarvex console')],
    });
    const line = relatedLine([hit('vitrine quarvex')]);
    expect(checked).toEqual({ pass: true, line, text: line });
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
