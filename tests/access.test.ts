// vitrine access against a bridge in this process (src/cli/access.ts, src/server/access-routes.ts,
// src/core/access.ts, docs/access.md): the matching rule (every word in one thing, else partial
// matches; whole words and plurals; filler dropped; commands capped beside the vault), hits from
// each source, never a value, a session's reach, the vault off, not set up and locked, the server
// down, a page refused, the record, --json.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { ACCESS_WHICH_CODE, type AccessResult } from '../src/cli/access.ts';
import {
  ACCESS_TOOLS_CAP,
  type AccessHaystack,
  accessFit,
  accessQuery,
  rankAccess,
  shellQuote,
  stem,
} from '../src/core/access.ts';
import { saveJiraSite } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import type { Credentials } from '../src/core/providers/credentials.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createEntry, createVault, listVaults } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import {
  ACCESS_MAIL_NO_VAULT,
  ACCESS_MAIL_OFF,
  ACCESS_VAULT_LOCKED,
  ACCESS_VAULT_NOT_SET_UP,
  ACCESS_VAULT_OFF,
} from '../src/server/access-routes.ts';
import { NO_MAILBOX } from '../src/server/mail-agent-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { AccessHit } from '../src/shared/types.ts';
import { forRuns, makeCli, type Run } from './run-cli.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-access-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
// Logins from the test runner's own environment would stand in for the ones set up here.
for (const key of Object.keys(process.env)) {
  if (/^VITRINE_(GITHUB|GITLAB|JIRA)_/.test(key)) delete process.env[key];
}

const SID = 'sess-shop';
const TOKEN = 'cd'.repeat(32);
const MASTER = 'correct horse battery staple';
const STAGING_PASSWORD = 'staging-Pa55word-6623';
const DEPLOY_KEY = 'deploy-key-value-2718281';
const BLOG_PASSWORD = 'blog-Pa55word-9931';
const BILLING_PASSWORD = 'billing-Pa55word-4471';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const GH_TOKEN = 'gh-token-marker-11223344';
const JIRA_TOKEN = 'jira-token-marker-55667788';
const MAILBOX_PASSWORD = 'mailbox-Pa55word-5813';
const SECRETS = [
  MASTER,
  MAILBOX_PASSWORD,
  STAGING_PASSWORD,
  DEPLOY_KEY,
  BLOG_PASSWORD,
  BILLING_PASSWORD,
  TOTP_SECRET,
  GH_TOKEN,
  JIRA_TOKEN,
];
const holdsSecret = (text: string) => SECRETS.some((s) => text.includes(s));

const credentials: Credentials = {
  github: (host) => (host === 'github.com' ? { token: GH_TOKEN, source: 'gh' } : null),
  gitlab: () => null,
  jira: () => null,
};

const db = open(join(ROOT, 'vitrine.db'));
const vault = new Vault({
  dir: join(ROOT, 'data', 'vault'),
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
const cli = makeCli('vitrine-access-home-', SID);
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';

beforeAll(() => {
  mkdirSync(join(cli.home, 'terminals'), { recursive: true });
  writeFileSync(join(cli.home, 'terminals', 'token'), `${TOKEN}\n`);
  saveJiraSite({
    url: 'https://example.atlassian.net',
    email: 'bot@example.com',
    token: JIRA_TOKEN,
    account: 'Build Bot',
    connectedAt: 1,
  });
  const skill = join(ROOT, 'claude', 'skills', 'deploy-staging');
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: deploy-staging\ndescription: Use when deploying the shop to the staging server.\n---\n\nSteps.\n',
  );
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
});

afterAll(() => {
  server?.stop(true);
  bridge?.close();
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
  rmSync(cli.home, { recursive: true, force: true });
});

/** `vitrine access ...` as session SID; `shell`: from a shell outside any session. */
function access(
  args: string[],
  opts: { shell?: boolean; env?: Record<string, string> } = {},
): Promise<Run> {
  return cli.run(['access', ...args], {
    env: {
      VITRINE_URL: base,
      ...(opts.shell ? { CLAUDE_CODE_SESSION_ID: '' } : {}),
      ...opts.env,
    },
  });
}

const noSecret = (run: Run) => expect(holdsSecret(run.out + run.err)).toBe(false);

const hit = (over: Partial<AccessHit>): AccessHit => ({
  kind: 'command',
  name: 'x',
  what: '',
  where: '',
  usable: true,
  reach: '',
  use: [],
  score: 1,
  ...over,
});

describe('the pieces', () => {
  test('filler words are dropped; a word naming a kind is a hint', () => {
    const q = accessQuery('I need the 2FA code for billing');
    expect(q.words).toEqual(['2fa', 'code', 'billing']);
    expect([...q.hints].sort()).toEqual(['code']);
    expect(q.onlyHints).toBe(false);
    expect(accessQuery('for my').words).toEqual([]);
    expect(accessQuery('login').onlyHints).toBe(true);
  });

  test('a name counts most, then keys, then a description; a hint lifts what gives it', () => {
    const q = accessQuery('staging login');
    // "login" names a kind: a thing that gives logins holds it without the word.
    expect(accessFit(q, { name: 'staging admin', gives: ['login'] })).toEqual({
      score: 4,
      partial: false,
    });
    // Half the words, one of them not a kind: a partial fit, by keys, then by description.
    expect(accessFit(q, { name: 'shop', keys: ['https://staging.example.com'] })).toEqual({
      score: 2,
      partial: true,
    });
    expect(accessFit(q, { name: 'deploy', text: 'Deploys to staging' })).toEqual({
      score: 1,
      partial: true,
    });
    // A hint word alone does not count in a description, nor as the only word of a partial fit.
    expect(accessFit(accessQuery('code review'), { name: 'x', text: 'Claude Code' })).toBeNull();
    expect(accessFit(accessQuery('2fa code'), { name: 'billing', gives: ['code'] })).toEqual({
      score: 1,
      partial: false,
    });
    expect(
      accessFit(accessQuery('2fa code billing'), { name: 'staging admin', gives: ['code'] }),
    ).toBeNull();
  });

  test('every word in one thing; else at least half, rounded up, and one that is not a kind', () => {
    const q = accessQuery('staging admin login');
    expect(accessFit(q, { name: 'staging admin', gives: ['login'] })?.partial).toBe(false);
    // Two of three, "staging" not a kind: partial.
    expect(accessFit(q, { name: 'admin tools', text: 'Opens the staging server' })?.partial).toBe(
      true,
    );
    // One of three: no fit.
    expect(accessFit(q, { name: 'admin tools', text: 'Opens the server' })).toBeNull();
    // One of two is half: a fit only through a word that is not a kind.
    expect(accessFit(accessQuery('billing token'), { name: 'billing' })?.partial).toBe(true);
    expect(accessFit(accessQuery('billing token'), { name: 'x', gives: ['token'] })).toBeNull();
  });

  test('mail: "e-mail" is one word; a mailbox holds an ask for mail or a code, whoever sent it', () => {
    const box: AccessHaystack = {
      name: 'Team inbox',
      keys: ['team@example.net'],
      gives: ['mail', 'code'],
      anySender: true,
    };
    const billing: AccessHaystack = {
      name: 'Billing',
      keys: ['https://billing.example.com', 'finance'],
      gives: ['login', 'code'],
    };
    const q = accessQuery('the e-mail code for billing');
    expect(q.words).toEqual(['email', 'code', 'billing']);
    expect([...q.hints].sort()).toEqual(['code', 'mail']);
    // The sender's word scores as a site would (2), each kind given asked 1.
    expect(accessFit(q, box)).toEqual({ score: 4, partial: false });
    // The 2FA entry does not give mail: a partial fit, left out beside the whole one.
    expect(accessFit(q, billing)?.partial).toBe(true);
    // A login word asked for mail is what the mail is for.
    for (const text of ['the sign-in link', 'password reset for staging', 'confirmation mail']) {
      expect(accessFit(accessQuery(text), box)?.partial).toBe(false);
      expect(accessFit(accessQuery(text), billing)).toBeNull();
    }
    // A code ask: both, the entry with a 2FA secret and the mailbox.
    const code = accessQuery('the verification code');
    expect(accessFit(code, box)?.partial).toBe(false);
    expect(accessFit(code, billing)?.partial).toBe(false);
    // Not asked for mail or a code: matched as any thing, by name and address only.
    expect(accessFit(accessQuery('staging admin login'), box)).toBeNull();
    expect(accessFit(accessQuery('billing'), box)).toBeNull();
    expect(accessFit(accessQuery('team'), box)?.partial).toBe(false);
    // A word of mail is a word too: found in a description.
    expect(accessFit(accessQuery('link'), { name: 'x', text: 'Adds a link to the page' })).toEqual({
      score: 1,
      partial: false,
    });
  });

  test('whole words, plurals and stems: never inside another word', () => {
    // A short word only whole.
    expect(accessFit(accessQuery('ci'), { name: 'circle' })).toBeNull();
    expect(accessFit(accessQuery('ci runner'), { name: 'ci runner' })?.score).toBe(6);
    // Never inside another word, nor the word asked as the start of a longer one.
    expect(accessFit(accessQuery('deploy'), { name: 'redeploy' })).toBeNull();
    expect(accessFit(accessQuery('deploy'), { name: 'x', text: 'deploying the shop' })).toBeNull();
    expect(accessFit(accessQuery('stage'), { name: 'x', text: 'the staging server' })).toBeNull();
    // A word of the thing (four letters or more) that begins the word asked: its stem.
    expect(accessFit(accessQuery('administrator'), { name: 'staging admin' })?.score).toBe(3);
    // Plurals, both ways.
    expect(stem('logins')).toBe('login');
    expect(stem('access')).toBe('access');
    expect(stem('status')).toBe('status');
    expect(stem('has')).toBe('has');
    expect(stem('entries')).toBe('entry');
    expect(accessFit(accessQuery('screenshots'), { name: 'x', text: 'Take a screenshot' })).toEqual(
      { score: 1, partial: false },
    );
    expect(accessFit(accessQuery('screenshot'), { name: 'x', text: 'Two screenshots' })).toEqual({
      score: 1,
      partial: false,
    });
    expect(accessQuery('logins').hints).toEqual(accessQuery('login').hints);
  });

  test('filler alone asks nothing', () => {
    expect(accessQuery('zzz-nothing-like-this').words).toEqual(['zzz']);
    expect(accessQuery('how can I find something like that').words).toEqual([]);
    expect(accessQuery('should there be stuff missing without help').words).toEqual([]);
  });

  test('ranked best first, far worse ones left out, at most the limit', () => {
    const ranked = rankAccess([
      hit({ name: 'weak', score: 1 }),
      hit({ name: 'skill', kind: 'skill', score: 6 }),
      hit({ name: 'entry', kind: 'vault', score: 6 }),
      hit({ name: 'none', score: 0 }),
    ]);
    expect(ranked.map((h) => h.name)).toEqual(['entry', 'skill']);
    expect(
      rankAccess(
        Array.from({ length: 20 }, () => hit({})),
        12,
      ),
    ).toHaveLength(12);
  });

  test('partial fits only when nothing fits whole', () => {
    const whole = hit({ name: 'whole', score: 2 });
    const part = hit({ name: 'part', score: 9, partial: true });
    expect(rankAccess([part, whole]).map((h) => h.name)).toEqual(['whole']);
    expect(rankAccess([part]).map((h) => h.name)).toEqual(['part']);
  });

  test('commands and skills take at most five places beside a vault entry or a connection', () => {
    const tools = Array.from({ length: 8 }, (_, i) => hit({ name: `c${i}`, score: 3 }));
    const skills = [hit({ name: 's', kind: 'skill', score: 3 })];
    const entry = hit({ name: 'entry', kind: 'vault', score: 3 });
    const beside = rankAccess([...tools, ...skills, entry]);
    expect(beside[0]?.name).toBe('entry');
    expect(beside.filter((h) => h.kind === 'command' || h.kind === 'skill')).toHaveLength(
      ACCESS_TOOLS_CAP,
    );
    expect(rankAccess([...tools, ...skills])).toHaveLength(9);
  });

  test('a shell value is quoted', () => {
    expect(shellQuote('staging admin.password')).toBe('"staging admin.password"');
    expect(shellQuote('a"b$c')).toBe('"a\\"b\\$c"');
  });
});

describe('vitrine access', () => {
  test('no words: bad use, exit 2', async () => {
    const run = await access(['for', 'my']);
    expect(run.code).toBe(2);
  });

  test('the vault off: said as such, the other sources still searched', async () => {
    const run = await access(['jira']);
    expect(run.code).toBe(0);
    expect(run.out).toContain(ACCESS_VAULT_OFF);
    expect(run.out).toContain('Jira example.atlassian.net');
    noSecret(run);
  });

  test('not set up: said as such', async () => {
    setSettings(db, { vault: true });
    const run = await access(['jira']);
    expect(run.out).toContain(ACCESS_VAULT_NOT_SET_UP);
  });

  test('set up for the cases below', async () => {
    await vault.setup(MASTER);
    db.insert(t.projects)
      .values([
        { id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 },
        { id: 'p-blog', name: 'blog', createdAt: 1, updatedAt: 1 },
      ])
      .run();
    ensureSession(db, SID, { name: 'Shop work' });
    db.update(t.sessions).set({ projectId: 'p-shop' }).where(eq(t.sessions.id, SID)).run();
    const shop = createVault(vault, { name: 'Shop', projectId: 'p-shop' });
    const blog = createVault(vault, { name: 'Blog', projectId: 'p-blog' });
    createEntry(vault, {
      name: 'staging admin',
      site: 'https://staging.example.com',
      username: 'admin',
      password: STAGING_PASSWORD,
      totp: TOTP_SECRET,
    });
    createEntry(vault, {
      vaultId: shop.id,
      name: 'shop deploy',
      fields: [{ name: 'key', value: DEPLOY_KEY }],
    });
    createEntry(vault, { vaultId: blog.id, name: 'blog admin', password: BLOG_PASSWORD });
    createEntry(vault, {
      name: 'Billing',
      site: 'https://billing.example.com',
      username: 'finance',
      password: BILLING_PASSWORD,
      totp: TOTP_SECRET,
    });
  });

  test('"staging admin login": the entry named so, not every command with "admin" in it', async () => {
    const run = await access(['staging admin login']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('staging admin  [vault entry]');
    expect(run.out).not.toContain('[command]');
    expect(run.out).not.toContain('Billing');
    expect(run.out).not.toContain('Partial matches');
  });

  test('"2fa code for billing": the Billing entry, which holds a 2FA secret', async () => {
    const run = await access(['2fa code for billing']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('1. Billing  [vault entry]');
    expect(run.out).toContain('vitrine vault code "Billing"');
    expect(run.out).not.toContain('staging admin');
    noSecret(run);
  });

  test('"logins" finds what "login" finds', async () => {
    const names = async (word: string) =>
      (JSON.parse((await access([word, '--json'])).out) as AccessResult).hits.map((h) => h.name);
    const login = await names('login');
    expect(login).toContain('staging admin');
    expect(await names('logins')).toEqual(login);
  });

  test('words found in different things only: partial matches, said as such', async () => {
    const run = await access(['billing zebrafjord']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('No one thing holds every word of "billing zebrafjord".');
    expect(run.out).toContain('Partial matches:');
    expect(run.out).toContain('Billing  [vault entry]');
    const json = JSON.parse((await access(['billing zebrafjord', '--json'])).out) as AccessResult;
    expect(json.partial).toBe(true);
    expect(json.hits.every((h) => h.partial === true)).toBe(true);
  });

  test('a vault entry: what it is, where, that this session may use it, the commands; no value', async () => {
    const run = await access(['staging admin login']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('staging admin  [vault entry]');
    expect(run.out).toContain('https://staging.example.com');
    expect(run.out).toContain('user admin');
    expect(run.out).toContain('holds password, user name, 2FA');
    expect(run.out).toContain('the Global vault');
    expect(run.out).toContain(
      'vitrine vault run --env PASSWORD="staging admin.password" -- <command>',
    );
    expect(run.out).toContain('vitrine vault code "staging admin"');
    noSecret(run);
  });

  test("a session reaches its project's vault, never another project's", async () => {
    const own = await access(['deploy key']);
    expect(own.out).toContain('shop deploy');
    expect(own.out).toContain('project vault');
    expect(own.out).toContain('vitrine vault run --env VALUE="shop deploy.key" -- <command>');
    const admin = await access(['admin']);
    expect(admin.out).toContain('staging admin');
    expect(admin.out).not.toContain('blog admin');
    noSecret(own);
    noSecret(admin);
  });

  test('a shell outside any session reaches Global alone', async () => {
    const run = await access(['shop deploy'], { shell: true });
    expect(run.out).not.toContain('shop deploy  [vault entry]');
  });

  test('connections: where each login comes from and how to use it; never a token', async () => {
    const gh = await access(['github']);
    expect(gh.code).toBe(0);
    expect(gh.out).toContain('GitHub github.com  [connection]');
    expect(gh.out).toContain('gh auth status');
    const jira = await access(['jira']);
    expect(jira.out).toContain('Jira example.atlassian.net  [connection]');
    expect(jira.out).toContain('account Build Bot');
    expect(jira.out).toContain('not handed to sessions');
    noSecret(gh);
    noSecret(jira);
  });

  test('skills, commands and the question tool', async () => {
    const skill = await access(['deploy staging']);
    expect(skill.out).toContain('deploy-staging  [skill]');
    const command = await access(['screenshot']);
    expect(command.code).toBe(0);
    expect(command.out).toMatch(/vitrine shot {2}\[command\]|vitrine-screenshot {2}\[skill\]/);
    const ask = await access(['ask the owner a question']);
    expect(ask.out).toContain('ask_owner  [tool]');
  });

  test('--json: the same as data', async () => {
    const run = await access(['staging admin', '--json']);
    expect(run.code).toBe(0);
    const result = JSON.parse(run.out) as AccessResult;
    expect(result.words).toBe('staging admin');
    expect(result.vault.state).toBe('searched');
    expect(result.hits[0]?.name).toBe('staging admin');
    expect(result.hits[0]?.kind).toBe('vault');
    expect(result.hits[0]?.usable).toBe(true);
    expect(result.found).toBeGreaterThanOrEqual(1);
    expect(result.next).toBeNull();
    expect(result.server).toBeNull();
    noSecret(run);
  });

  test('filler around one unknown word: nothing found, exit 1, not 27 commands', async () => {
    const run = await access(['zzz-nothing-like-this']);
    expect(run.code).toBe(1);
    expect(run.out).toContain('Vitrine has nothing matching "zzz-nothing-like-this".');
    expect(run.out).not.toContain('[command]');
  });

  test('nothing found: says so, lists what was searched, sends to ask_owner; exit 1', async () => {
    const run = await access(['zebrafjord']);
    expect(run.code).toBe(1);
    expect(run.out).toContain('Vitrine has nothing matching "zebrafjord".');
    expect(run.out).toContain('Searched: the vault (Global, Shop)');
    expect(run.out).toContain('connections:');
    expect(run.out).toContain('skills:');
    expect(run.out).toContain("Vitrine's commands");
    expect(run.out).toContain('Not searched: MCP servers configured in Claude Code');
    expect(run.out).toContain('Next: Ask the owner with the ask_owner tool');
    const json = JSON.parse((await access(['zebrafjord', '--json'])).out) as AccessResult;
    expect(json.hits).toEqual([]);
    expect(json.next).toContain('ask_owner');
  });

  test('a page or a proxy is refused', async () => {
    const extras: Record<string, string>[] = [
      { Origin: base },
      { 'Sec-Fetch-Site': 'same-origin' },
      { 'X-Forwarded-For': '10.0.0.9' },
    ];
    for (const extra of extras) {
      const res = await fetch(`${base}/api/access?q=jira`, {
        headers: { 'x-vitrine-token': TOKEN, ...extra },
      });
      expect(res.status).toBe(403);
      await res.body?.cancel();
    }
  });

  test('locked: said as such, one notification, the other sources still shown', async () => {
    vault.lock('owner');
    const entry = await access(['staging admin']);
    expect(entry.out).toContain(ACCESS_VAULT_LOCKED);
    expect(entry.out).not.toContain('Vitrine has nothing matching');
    const jira = await access(['jira']);
    expect(jira.code).toBe(0);
    expect(jira.out).toContain(ACCESS_VAULT_LOCKED);
    expect(jira.out).toContain('Jira example.atlassian.net');
    const asked = db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.key, 'vault:locked'))
      .all();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.count).toBe(2);
  });

  test('the server not reached: said, the commands still searched; exit 3', async () => {
    const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
    const url = `http://127.0.0.1:${closed.port}`;
    closed.stop(true);
    const run = await access(['screenshot'], { env: { VITRINE_URL: url } });
    expect(run.code).toBe(3);
    expect(run.out).toContain("Vitrine's server did not answer");
    expect(run.out).toContain('the server did not answer');
  });

  test('every search is recorded with its words and count; no value anywhere in the store', () => {
    const uses = db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'access')).all();
    expect(uses.length).toBeGreaterThanOrEqual(10);
    expect(uses.some((u) => u.detail?.startsWith('access "zebrafjord": nothing found'))).toBe(true);
    expect(
      uses.some((u) =>
        /^access "billing zebrafjord": \d+ partial matches \(vault 1,/.test(u.detail ?? ''),
      ),
    ).toBe(true);
    expect(
      uses.some((u) => /^access "staging admin login": \d+ found \(vault 1,/.test(u.detail ?? '')),
    ).toBe(true);
    expect(uses.some((u) => u.detail?.includes('vault off'))).toBe(true);
    expect(uses.some((u) => u.detail?.includes('vault locked'))).toBe(true);
    expect(uses.every((u) => u.sessionId === SID || u.who === 'shell')).toBe(true);
    db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(join(ROOT, 'vitrine.db')).toString('latin1');
    expect(holdsSecret(bytes)).toBe(false);
  });
});

describe('mailboxes', () => {
  const mailbox = (name: string, address: string, vaultId?: string) =>
    createEntry(vault, {
      ...(vaultId ? { vaultId } : {}),
      name,
      kind: 'mailbox',
      username: address,
      password: MAILBOX_PASSWORD,
      mailbox: { address, host: '127.0.0.1', port: 993 },
    });

  test('set up: unlocked, a mailbox in the shop project and one in the blog project', async () => {
    await vault.unlock({ password: MASTER });
    const byName = new Map(listVaults(vault).map((v) => [v.name, v.id]));
    mailbox('Shop inbox', 'agent@shop.example.net', byName.get('Shop'));
    mailbox('Blog inbox', 'agent@blog.example.net', byName.get('Blog'));
  });

  test('reading them off: an ask for an e-mail code hears so, any other nothing; never a login', async () => {
    const code = await access(['e-mail code']);
    expect(code.out).toContain(ACCESS_MAIL_OFF);
    expect(code.out).not.toContain('[mailbox]');
    expect(code.out).not.toContain('Shop inbox');
    const jira = await access(['jira']);
    expect(jira.out).not.toMatch(/mailbox/i);
    // A mailbox entry is never offered as a login, whatever the setting.
    const login = await access(['shop login']);
    expect(login.out).not.toContain('Shop inbox');
    noSecret(code);
  });

  test('on, none in reach: said to an ask for mail, not to another', async () => {
    setSettings(db, { mailboxes: true });
    // A shell reaches Global alone, which holds no mailbox yet.
    const run = await access(['e-mail code'], { shell: true });
    expect(run.out).toContain(NO_MAILBOX);
    expect(run.out).not.toContain('[mailbox]');
    expect(run.out).toContain('mailboxes (0 in reach)');
    expect((await access(['jira'], { shell: true })).out).not.toContain(NO_MAILBOX);
  });

  test('a mailbox added to Global', () => {
    mailbox('Team inbox', 'team@example.net');
  });

  test('"e-mail code": the mailboxes in reach with their commands, never a password', async () => {
    const run = await access(['e-mail code']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('Team inbox  [mailbox]');
    expect(run.out).toContain('Shop inbox  [mailbox]');
    expect(run.out).not.toContain('Blog inbox');
    expect(run.out).not.toContain('[vault entry]');
    expect(run.out).toContain('team@example.net');
    // Two in reach: each command names its mailbox.
    expect(run.out).toContain('vitrine mail code --from <site> --box "Team inbox"');
    expect(run.out).toContain('vitrine mail read <uid> --box "Shop inbox"');
    expect(run.out).toContain('mailboxes (2 in reach)');
    expect(run.out).not.toContain(ACCESS_MAIL_OFF);
    noSecret(run);
    expect((await access(['jira'])).code).toBe(0);
  });

  test(
    'the asks of mail find them; a code ask finds the 2FA entries too, saying which is which',
    async () => {
      for (const ask of [
        'the sign-in link',
        'the reset link',
        'the confirmation mail',
        'password reset for staging',
        'e-mail code for billing',
      ]) {
        const run = await access([ask]);
        expect(run.out).toContain('Shop inbox  [mailbox]');
        expect(run.out).toContain('vitrine mail link --from <site>');
        expect(run.out).not.toContain('[vault entry]');
      }
      const code = await access(['the verification code']);
      expect(code.out).toContain('[mailbox]');
      expect(code.out).toContain('staging admin  [vault entry]');
      expect(code.out).toContain('Billing  [vault entry]');
      expect(code.out).toContain(ACCESS_WHICH_CODE);
      const login = await access(['staging admin login']);
      expect(login.out).not.toContain('[mailbox]');
      expect(login.out).not.toContain(ACCESS_WHICH_CODE);
    },
    forRuns(3),
  );

  test("a shell reaches Global's mailbox alone, its commands without --box", async () => {
    const run = await access(['e-mail code'], { shell: true });
    expect(run.out).toContain('Team inbox  [mailbox]');
    expect(run.out).not.toContain('Shop inbox');
    expect(run.out).toContain('vitrine mail code --from <site>');
    expect(run.out).not.toContain('--box');
  });

  test("--json: the mailboxes' state, the hits and which is which", async () => {
    const run = await access(['the verification code', '--json']);
    const result = JSON.parse(run.out) as AccessResult;
    expect(result.mail).toEqual({ state: 'searched', message: null });
    expect(result.which).toBe(ACCESS_WHICH_CODE);
    const box = result.hits.find((h) => h.kind === 'mailbox');
    expect(box?.gives).toEqual(['mail', 'code']);
    expect(box?.usable).toBe(true);
    noSecret(run);
  });

  test('the vault locked: the mailboxes were not searched either, said once', async () => {
    vault.lock('owner');
    const run = await access(['e-mail code']);
    expect(run.out).toContain(ACCESS_VAULT_LOCKED);
    expect(run.out).toContain(ACCESS_MAIL_NO_VAULT);
    expect(run.out).not.toContain('[mailbox]');
    const jira = await access(['jira']);
    expect(jira.out).not.toContain(ACCESS_MAIL_NO_VAULT);
  });

  test('recorded with the mailboxes counted while they are searched', () => {
    const uses = db.select().from(t.vaultUses).where(eq(t.vaultUses.act, 'access')).all();
    expect(
      uses.some((u) =>
        /^access "e-mail code": 2 found \(vault 0, mailboxes 2, connections 0,/.test(
          u.detail ?? '',
        ),
      ),
    ).toBe(true);
    expect(
      uses.some((u) =>
        /^access "jira": \d+ found \(vault 0, mailboxes 0, connections 1,/.test(u.detail ?? ''),
      ),
    ).toBe(true);
  });
});
