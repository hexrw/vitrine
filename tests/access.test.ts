// vitrine access against a bridge in this process (src/cli/access.ts, src/server/access-routes.ts,
// src/core/access.ts, docs/access.md): hits from each source, never a value, a session's reach,
// the vault off, not set up and locked, the server down, a page refused, the record, --json.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AccessResult } from '../src/cli/access.ts';
import { accessQuery, accessScore, rankAccess, shellQuote } from '../src/core/access.ts';
import { saveJiraSite } from '../src/core/connections.ts';
import { open } from '../src/core/db.ts';
import type { Credentials } from '../src/core/providers/credentials.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createEntry, createVault } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import {
  ACCESS_VAULT_LOCKED,
  ACCESS_VAULT_NOT_SET_UP,
  ACCESS_VAULT_OFF,
} from '../src/server/access-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { AccessHit } from '../src/shared/types.ts';
import { makeCli, type Run } from './run-cli.ts';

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
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const GH_TOKEN = 'gh-token-marker-11223344';
const JIRA_TOKEN = 'jira-token-marker-55667788';
const SECRETS = [
  MASTER,
  STAGING_PASSWORD,
  DEPLOY_KEY,
  BLOG_PASSWORD,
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
    expect(accessScore(q, { name: 'staging admin', gives: ['login'] })).toBe(4);
    expect(accessScore(q, { name: 'shop', keys: ['https://staging.example.com'] })).toBe(2);
    expect(accessScore(q, { name: 'deploy', text: 'Deploys to staging' })).toBe(1);
    // A hint word alone does not count in a description.
    expect(accessScore(accessQuery('code review'), { name: 'x', text: 'Claude Code' })).toBe(0);
    expect(accessScore(accessQuery('2fa code'), { name: 'billing', gives: ['code'] })).toBe(1);
    // A short word only whole.
    expect(accessScore(accessQuery('ci'), { name: 'circle' })).toBe(0);
    expect(accessScore(accessQuery('ci'), { name: 'ci runner' })).toBe(3);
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
    for (const extra of [
      { Origin: base },
      { 'Sec-Fetch-Site': 'same-origin' },
      { 'X-Forwarded-For': '10.0.0.9' },
    ]) {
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
