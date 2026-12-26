// vitrine vault against a bridge in this process with a temporary vault (src/cli/vault.ts,
// src/server/vault-agent-routes.ts, docs/vault.md "For sessions"): each command, values kept out of
// arguments and output, a session's reach, locked and off, and a record without a value.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { DOTS, MIN_MASKED, masked, useOf } from '../src/cli/vault.ts';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createEntry, createVault } from '../src/core/vault/contents.ts';
import { recordUse } from '../src/core/vault/uses.ts';
import { Vault } from '../src/core/vault/vault.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { AGENT_OFF } from '../src/server/vault-agent-routes.ts';
import { forRuns, makeCli, type Run } from './run-cli.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-vault-cli-'));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

const SID = 'sess-shop';
const TOKEN = 'ab'.repeat(32);
const MASTER = 'correct horse battery staple';
const SHOP_PASSWORD = 'shop-Pa55word-7781';
const BLOG_PASSWORD = 'blog-Pa55word-5521';
const MAIL_KEY = 'mail-api-key-3141592';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const SECRETS = [MASTER, SHOP_PASSWORD, BLOG_PASSWORD, MAIL_KEY, TOTP_SECRET];
const holdsSecret = (text: string) => SECRETS.some((s) => text.includes(s));

const db = open(join(ROOT, 'vitrine.db'));
const vault = new Vault({
  dir: join(ROOT, 'data', 'vault'),
  cost: { N: 2 ** 14, r: 8, p: 1 },
  tickMs: 0,
  record: (use) => recordUse(db, use),
});
const cli = makeCli('vitrine-vault-cli-home-', SID);
let server: Bun.Server<BridgeSocket> | undefined;
let bridge: TerminalBridge | undefined;
let base = '';

beforeAll(() => {
  mkdirSync(join(cli.home, 'terminals'), { recursive: true });
  writeFileSync(join(cli.home, 'terminals', 'token'), `${TOKEN}\n`);
  // No process walk here: the session is the id the command sends.
  bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    token: () => TOKEN,
    vault,
    vaultFindSession: async () => null,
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

/** `vitrine vault ...` as session SID; `shell`: from a shell outside any session. */
function vaultCmd(
  args: string[],
  opts: { stdin?: string; shell?: boolean; env?: Record<string, string> } = {},
): Promise<Run> {
  return cli.run(['vault', ...args], {
    stdin: opts.stdin,
    env: {
      VITRINE_URL: base,
      ...(opts.shell ? { CLAUDE_CODE_SESSION_ID: '' } : {}),
      ...opts.env,
    },
  });
}

const noSecret = (run: Run) => expect(holdsSecret(run.out + run.err)).toBe(false);

describe('the pieces', () => {
  test('<entry>.<field> splits at the last dot', () => {
    expect(useOf('staging admin.password')).toEqual({ entry: 'staging admin', field: 'password' });
    expect(useOf('example.com.username')).toEqual({ entry: 'example.com', field: 'username' });
  });

  test('every exact match of a value becomes dots, the longest first', () => {
    expect(masked('a=s3cret b=s3cret-long', ['s3cret', 's3cret-long'])).toBe(`a=${DOTS} b=${DOTS}`);
    expect(masked('nothing here', ['', 'x1y2'])).toBe('nothing here');
  });

  test('a value under 4 characters is not masked: dots would garble the output and show it', () => {
    expect(MIN_MASKED).toBe(4);
    expect(masked('a cat sat', ['at'])).toBe('a cat sat');
    expect(masked('key=abcd', ['abcd', 'ab'])).toBe(`key=${DOTS}`);
  });
});

describe('vitrine vault', () => {
  test('the setting off: it says so and exits 1', async () => {
    const run = await vaultCmd(['list']);
    expect(run.code).toBe(1);
    expect(run.err).toContain(AGENT_OFF);
  });

  test('not set up: it says so', async () => {
    setSettings(db, { vault: true });
    const run = await vaultCmd(['list']);
    expect(run.code).toBe(1);
    expect(run.err).toContain('not set up');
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
      vaultId: shop.id,
      name: 'Shop admin',
      site: 'https://shop.example.com',
      username: 'admin',
      password: SHOP_PASSWORD,
      totp: TOTP_SECRET,
    });
    createEntry(vault, { vaultId: blog.id, name: 'Blog admin', password: BLOG_PASSWORD });
    createEntry(vault, {
      name: 'Global mail',
      username: 'bot@example.com',
      fields: [{ name: 'key', value: MAIL_KEY }],
    });
    createEntry(vault, { name: 'Twin', password: 'twin-one-Pa55' });
    createEntry(vault, { vaultId: shop.id, name: 'Twin', password: 'twin-two-Pa55' });
  });

  test("find and list: names, sites, user names and fields, never a value; a session sees its project's", async () => {
    const found = await vaultCmd(['find', 'admin']);
    expect(found.code).toBe(0);
    expect(found.out).toContain('Shop admin');
    expect(found.out).toContain('https://shop.example.com');
    expect(found.out).toContain('password, username, 2FA');
    expect(found.out).not.toContain('Blog admin');
    noSecret(found);

    // A shell outside any session: Global alone, as a session that hides from the walk would be.
    const shell = await vaultCmd(['list'], { shell: true });
    expect(shell.code).toBe(0);
    expect(shell.out).toContain('Global mail');
    expect(shell.out).not.toContain('Blog admin');
    expect(shell.out).not.toContain('Shop admin');
    noSecret(shell);

    const none = await vaultCmd(['find', 'no-such-words']);
    expect(none.code).toBe(1);
  });

  test('code: the current code and the seconds it is good for', async () => {
    const run = await vaultCmd(['code', 'shop admin']);
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^\d{6} {2}\(good for \d+ more seconds\)\n$/);
    noSecret(run);
  });

  test('run: the value only in the environment, dots where the program printed it, its exit code', async () => {
    const file = join(ROOT, 'seen-env');
    const run = await vaultCmd(
      [
        'run',
        '--env',
        'PW=Shop admin.password',
        '--',
        '/bin/sh',
        '-c',
        'printf %s "$PW" > "$SEEN"; echo "pw=$PW"; echo "$PW" >&2; exit 3',
      ],
      { env: { SEEN: file } },
    );
    expect(readFileSync(file, 'utf8')).toBe(SHOP_PASSWORD);
    expect(run.code).toBe(3);
    expect(run.out).toBe(`pw=${DOTS}\n`);
    expect(run.err).toBe(`${DOTS}\n`);
    noSecret(run);
  });

  test('run --stdin: the value on the program’s standard input', async () => {
    const file = join(ROOT, 'seen-stdin');
    const run = await vaultCmd(
      [
        'run',
        '--stdin',
        'Global mail.key',
        '--',
        '/bin/sh',
        '-c',
        'read -r line; printf %s "$line" > "$SEEN"; echo "got $line"',
      ],
      { env: { SEEN: file } },
    );
    expect(run.code).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(MAIL_KEY);
    expect(run.out).toBe(`got ${DOTS}\n`);
    noSecret(run);
  });

  test('get: prints the value and is recorded as a reveal', async () => {
    const run = await vaultCmd(['get', 'Global mail', '--field', 'key']);
    expect(run.code).toBe(0);
    expect(run.out).toBe(`${MAIL_KEY}\n`);
    const reveal = db
      .select()
      .from(t.vaultUses)
      .where(eq(t.vaultUses.act, 'reveal'))
      .all()
      .find((u) => u.sessionId === SID && u.entryName === 'Global mail');
    expect(reveal?.detail).toContain('key');
    expect(reveal?.detail).toContain('session by the id the command sent');
  });

  test("a session of one project cannot read another project's entry", async () => {
    const run = await vaultCmd(['get', 'Blog admin']);
    expect(run.code).toBe(1);
    expect(run.err).toContain('vitrine vault find');
    noSecret(run);
  });

  test('a name that fits several entries lists them and exits 2; none exits 1', async () => {
    const twin = await vaultCmd(['get', 'twin']);
    expect(twin.code).toBe(2);
    expect(twin.err.match(/Twin {2}\(/g)).toHaveLength(2);
    expect(twin.err).not.toContain('twin-one-Pa55');
    expect(twin.err).not.toContain('twin-two-Pa55');
    const none = await vaultCmd(['code', 'no such entry']);
    expect(none.code).toBe(1);
    expect(none.err.trim().split('\n')).toHaveLength(1);
  });

  test(
    'add: values never as arguments; on standard input or generated',
    async () => {
      const refused = await vaultCmd(['add', 'Arg login', '--password', 'hunter2-on-the-line']);
      expect(refused.code).toBe(2);
      expect(refused.err).not.toContain('hunter2-on-the-line');
      expect((await vaultCmd(['list'])).out).not.toContain('Arg login');

      const given = await vaultCmd(['add', 'Given login', '--user', 'ci', '--password-stdin'], {
        stdin: 'given-Pa55word-42\n',
      });
      expect(given.code).toBe(0);
      expect(given.out).not.toContain('given-Pa55word-42');
      expect((await vaultCmd(['get', 'Given login'])).out).toBe('given-Pa55word-42\n');

      const both = await vaultCmd(['add', 'With 2FA', '--password-stdin', '--totp-stdin'], {
        stdin: `with-2fa-Pa55\n${TOTP_SECRET}\n`,
      });
      expect(both.code).toBe(0);
      expect((await vaultCmd(['code', 'With 2FA'])).out).toMatch(/^\d{6} /);

      const made = await vaultCmd(['add', 'Made login', '--generate', '--vault', 'global']);
      expect(made.code).toBe(0);
      expect(made.out).toContain('generated password, which was not shown');
      const told = db.select().from(t.notifications).where(eq(t.notifications.kind, 'vault')).all();
      expect(told.length).toBeGreaterThanOrEqual(3);
    },
    forRuns(7),
  );

  test('locked: says so and raises one notification, not two', async () => {
    vault.lock('owner');
    for (let i = 0; i < 2; i++) {
      const run = await vaultCmd(['code', 'Shop admin']);
      expect(run.code).toBe(1);
      expect(run.err).toContain('locked');
    }
    const asked = db
      .select()
      .from(t.notifications)
      .where(eq(t.notifications.key, 'vault:locked'))
      .all();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.count).toBe(2);
  });

  test('the record holds no value, in the store as a whole', () => {
    const uses = db.select().from(t.vaultUses).all();
    for (const act of ['listed', 'code', 'run', 'reveal', 'add']) {
      expect(uses.some((u) => u.act === act)).toBe(true);
    }
    db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(join(ROOT, 'vitrine.db')).toString('latin1');
    expect(holdsSecret(bytes)).toBe(false);
    expect(bytes.includes('given-Pa55word-42')).toBe(false);
  });
});
