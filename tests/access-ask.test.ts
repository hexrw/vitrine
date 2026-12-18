// The check as a session asks the owner (src/core/access-ask.ts, src/cli/ask-check.ts,
// docs/access.md "When a session asks"): what reads like a missing login or tool; a first ask
// with things found turned back, not recorded; the next nearly same ask recorded with a line for
// the owner; --looked with and without a search of the session's own; nothing found; an unrelated
// question untouched; the vault locked and off; a provide action item; the ask_owner tool the
// same. Against a bridge in this process sharing the command's store.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import { serveMcp } from '../src/cli/mcp.ts';
import {
  ASK_LINE_LOCKED,
  ASK_LINE_NOTHING,
  ASK_LINE_UNREADABLE,
  askVerdict,
  foundLine,
  lookedNotFound,
  nearlySame,
  pastLookup,
  readsLikeMissing,
  turnedBackTail,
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

const credentials: Credentials = { github: () => null, gitlab: () => null, jira: () => null };
let db: Db;
let vault: Vault;
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';

beforeAll(async () => {
  mkdirSync(join(cli.home, 'terminals'), { recursive: true });
  writeFileSync(join(cli.home, 'terminals', 'token'), `${TOKEN}\n`);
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
    expect(askVerdict(found, none)).toEqual({ pass: false });
    expect(askVerdict(found, { again: true, looked: false })).toEqual({
      pass: true,
      line: foundLine([hit('Billing')]),
      past: true,
    });
    expect(askVerdict(found, { again: false, looked: true }).pass).toBe(true);
    expect(askVerdict({ ...found, hits: [] }, none)).toMatchObject({ line: ASK_LINE_NOTHING });
    expect(askVerdict({ ...found, vault: { state: 'locked' } }, none)).toMatchObject({
      pass: true,
      line: ASK_LINE_LOCKED,
    });
    expect(askVerdict({ ...found, vault: { state: 'unreadable' } }, none)).toMatchObject({
      line: ASK_LINE_UNREADABLE,
    });
    expect(askVerdict({ ...found, vault: { state: 'off' } }, none)).toMatchObject({
      pass: true,
      line: null,
    });
    expect(askVerdict({ ...found, server: 'down' }, none)).toMatchObject({
      pass: true,
      line: null,
    });
    expect(foundLine([hit('Billing'), hit('GitHub github.com')])).toBe(
      'Vitrine found 2 things that might cover this; the session says they do not: Billing, GitHub github.com.',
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
  test('locked: said to the session, recorded with the line', async () => {
    vault.lock('owner');
    const run = await as('ask-locked', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).toContain(ACCESS_VAULT_LOCKED);
    expect(questions('ask-locked')[0]?.detail).toBe(ASK_LINE_LOCKED);
  });

  test('off: said to the session, recorded with nothing added', async () => {
    setSettings(db, { vault: false });
    const run = await as('ask-off', ['question', ASK, '--default', 'wait']);
    expect(run.code).toBe(0);
    expect(run.out).toContain(ACCESS_VAULT_OFF);
    expect(questions('ask-off')[0]?.detail ?? null).toBeNull();
  });
});
