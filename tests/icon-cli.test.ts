// `vitrine icon` and the hook note that asks a session to pick one, as child processes against a
// temporary store and the fake CDN (tests/fake-icon-cdn.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { ICON_NOTE } from '../src/cli/hook.ts';
import { type Db, newId, open } from '../src/core/db.ts';
import { leastUsedColors, setSessionIcon } from '../src/core/icon-store.ts';
import { HOST } from '../src/core/paths.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { type FakeCdn, fakeIconCdn } from './fake-icon-cdn.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-icon-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const REPO = resolve(import.meta.dir, '..');
const PROJECT = newId();
let cdn: FakeCdn;
let db: Db;

beforeAll(() => {
  cdn = fakeIconCdn();
  db = open();
  db.insert(t.projects).values({ id: PROJECT, name: 'shop', createdAt: 1, updatedAt: 1 }).run();
  // The sessions' folder is the project's checkout, so the command finds their project.
  db.insert(t.projectRoots)
    .values({ host: HOST, path: '/Users/me/Work/shop', projectId: PROJECT, createdAt: 1 })
    .run();
});
afterAll(() => {
  cdn.stop();
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

/** A session of the shop project, active now, with a title. */
function session(sid: string, name: string, status = 'idle'): void {
  store.ensureSession(db, sid, { cwd: '/Users/me/Work/shop' });
  db.update(t.sessions)
    .set({ name, projectId: PROJECT, status, updatedAt: Date.now() })
    .where(eq(t.sessions.id, sid))
    .run();
}

const icon = (sid: string, args: string[]) =>
  cli.run(['icon', ...args], {
    env: { CLAUDE_CODE_SESSION_ID: sid, VITRINE_ICON_CDN: cdn.url },
  });

describe('vitrine icon', () => {
  test('sets the session’s icon and colour, and shows it', async () => {
    session('s-set', 'Fix the cart total');
    const r = await icon('s-set', ['lucide:bug', '--color', 'teal']);
    expect(r).toMatchObject({ code: 0, err: '' });
    expect(r.out).toBe('icon      lucide:bug teal (chosen by this session)\n');
    expect(store.getSession(db, 's-set')?.icon).toEqual({
      name: 'lucide:bug',
      color: 'teal',
      by: 'agent',
    });
    expect((await icon('s-set', [])).out).toBe(
      'icon      lucide:bug teal (chosen by this session)\n',
    );
  });

  test('the owner’s choice stays: the command says so and changes nothing', async () => {
    session('s-owner', 'Checkout page');
    setSessionIcon(db, 's-owner', { name: 'lucide:rocket', color: 'violet' }, 'owner');
    const r = await icon('s-owner', ['lucide:bug', '--color', 'red']);
    expect(r.code).toBe(0);
    expect(r.out).toBe(
      "kept: the owner chose this session's icon (lucide:rocket violet); nothing changed\n",
    );
    expect(store.getSession(db, 's-owner')?.icon?.name).toBe('lucide:rocket');
  });

  test('a name not in its set is refused with close names; a bad colour or name too', async () => {
    session('s-bad', 'Anything at all');
    const missing = await icon('s-bad', ['lucide:bugg', '--color', 'teal']);
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain('no lucide:bugg; close: lucide:bug');
    expect((await icon('s-bad', ['lucide:bug', '--color', 'orange'])).err).toContain(
      '--color is one of red',
    );
    expect((await icon('s-bad', ['Bug'])).err).toContain('set:name from lucide');
    expect(store.getSession(db, 's-bad')?.icon).toBeUndefined();
  });

  test('without a colour it takes the one least used in the project; a twin gets a gentle note', async () => {
    session('s-twin-a', 'Cart tax', 'busy');
    setSessionIcon(db, 's-twin-a', { name: 'lucide:bug', color: 'red' }, 'agent');
    session('s-twin-b', 'Cart rounding', 'busy');
    const r = await icon('s-twin-b', ['lucide:bug', '--color', 'red']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('note: "Cart tax" in this project already shows lucide:bug in red');
    session('s-free', 'Cart shipping');
    const free = await icon('s-free', ['lucide:house']);
    const color = store.getSession(db, 's-free')?.icon?.color;
    expect(color).not.toBe('red');
    expect(color).not.toBe('teal');
    expect(free.out).not.toContain('note:');
  });

  test('colours used in a project come last; ties are turned per session, not the same for all', () => {
    const empty = newId();
    const a = leastUsedColors(db, empty, 'first-session');
    const b = leastUsedColors(db, empty, 'second-session');
    expect([...a].sort()).toEqual([...b].sort());
    expect(a.slice(0, 4)).not.toEqual(b.slice(0, 4));
    // Red is used twice in the shop's recent sessions (above): it is never offered first there.
    const shop = leastUsedColors(db, PROJECT, 'another-session');
    expect(shop.indexOf('red')).toBeGreaterThan(shop.length - 4);
  });

  test('--search answers names across the sets, short', async () => {
    session('s-search', 'Search');
    const r = await icon('s-search', ['--search', 'bug']);
    expect(r.out).toStartWith('lucide:bug tabler:bug lucide:bug-off');
    // Two sets in the fake CDN; the rest are not there: the answer says how many were searched.
    expect(r.out).toContain('(searched 2 of 10 sets');
  });

  test('--suggest: names fitting the session and colours least used first, within budget', async () => {
    session('s-suggest', 'Fix the slow database migration');
    const r = await icon('s-suggest', ['--suggest']);
    const [icons, colours, how] = r.out.trim().split('\n');
    expect(icons).toStartWith('icons    lucide:wrench lucide:bandage lucide:gauge');
    expect(icons).toContain('lucide:database');
    expect(colours).toMatch(/^colours {2}(\w+ ){4}\(least used in this project\)$/);
    expect(colours).not.toContain(' red ');
    expect(how).toBe('set      vitrine icon NAME --color COLOUR');
    // About 4 characters a token: well under 200 tokens.
    expect(r.out.length).toBeLessThan(400);
  });
});

describe('the hook note asks once, when the session knows what it is about', () => {
  const base = (sid: string, event: string) => ({
    session_id: sid,
    transcript_path: join(cli.claude, 'projects', '-x', `${sid}.jsonl`),
    cwd: REPO,
    permission_mode: 'default',
    hook_event_name: event,
  });
  const prompt = (sid: string, text: string, extra: Record<string, unknown> = {}) => ({
    ...base(sid, 'UserPromptSubmit'),
    prompt: text,
    ...extra,
  });
  const bash = (sid: string, command: string, extra: Record<string, unknown> = {}) => ({
    ...base(sid, 'PostToolUse'),
    tool_name: 'Bash',
    tool_input: { command, description: 'x' },
    tool_response: { stdout: '', stderr: '', interrupted: false, isImage: false },
    tool_use_id: 'toolu_01',
    ...extra,
  });
  async function said(event: string, input: object, env: Record<string, string> = {}) {
    const r = await cli.run(['hook', event], {
      stdin: JSON.stringify(input),
      env: { CLAUDE_CODE_SESSION_ID: '', ...env },
    });
    if (!r.out) return '';
    return (JSON.parse(r.out) as { hookSpecificOutput: { additionalContext: string } })
      .hookSpecificOutput.additionalContext;
  }

  test('the note is short: under 60 tokens', () => {
    expect(ICON_NOTE.length).toBeLessThan(200);
    expect(ICON_NOTE.split(/\s+/).length).toBeLessThan(30);
  });

  test('not at the first prompt; at the first tool call of the second’s turn; never again', async () => {
    expect(await said('prompt', prompt('h-two', 'Make the cart total round to cents'))).toBe('');
    expect(await said('post-tool', bash('h-two', 'ls -la'))).toBe('');
    expect(await said('prompt', prompt('h-two', 'yes'))).toBe('');
    expect(await said('prompt', prompt('h-two', 'Now also handle the coupon codes'))).toBe('');
    expect(await said('post-tool', bash('h-two', 'ls -la'))).toBe(ICON_NOTE);
    expect(await said('post-tool', bash('h-two', 'ls -la'))).toBe('');
    expect(await said('prompt', prompt('h-two', 'And the gift cards please, thanks'))).toBe('');
    expect(await said('post-tool', bash('h-two', 'vitrine goal "Cart totals"'))).toBe('');
  });

  test('a due turn that used no tool: said with the next real prompt', async () => {
    await said('prompt', prompt('h-chat', 'Make the cart total round to cents'));
    expect(await said('prompt', prompt('h-chat', 'What would you change first?'))).toBe('');
    expect(await said('prompt', prompt('h-chat', 'Fine, start with the coupon codes'))).toBe(
      ICON_NOTE,
    );
    expect(await said('post-tool', bash('h-chat', 'ls -la'))).toBe('');
  });

  test('right after the session set its goal, even on its first prompt', async () => {
    expect(
      await said('prompt', prompt('h-goal', 'Make the cart total round to cents')),
    ).not.toContain('icon');
    expect(await said('post-tool', bash('h-goal', 'ls -la'))).not.toContain('icon');
    expect(
      await said('post-tool', bash('h-goal', 'vitrine goal "Cart totals round to cents"')),
    ).toContain(ICON_NOTE);
    expect(
      await said('prompt', prompt('h-goal', 'Now also handle the coupon codes')),
    ).not.toContain('icon');
  });

  test('not when it has an icon, chosen by itself or by the owner', async () => {
    session('h-has', 'Has one');
    setSessionIcon(db, 'h-has', { name: 'lucide:bug', color: 'teal' }, 'agent');
    session('h-owner', 'Owner chose');
    setSessionIcon(db, 'h-owner', { name: 'lucide:bug', color: 'teal' }, 'owner');
    for (const sid of ['h-has', 'h-owner']) {
      await said('prompt', prompt(sid, 'Make the cart total round to cents'));
      expect(await said('prompt', prompt(sid, 'Now also handle the coupon codes'))).not.toContain(
        'icon',
      );
      expect(await said('post-tool', bash(sid, 'vitrine goal "x y z"'))).not.toContain('icon');
    }
  });

  test('never in a subagent, for the helper or for the classifier', async () => {
    const agent = { agent_id: 'a1', agent_type: 'Explore' };
    await said('prompt', prompt('h-sub', 'Make the cart total round to cents', agent));
    expect(await said('prompt', prompt('h-sub', 'Now also handle the coupon codes', agent))).toBe(
      '',
    );
    expect(await said('post-tool', bash('h-sub', 'vitrine goal "x y z"', agent))).not.toContain(
      'icon',
    );
    const envs: Record<string, string>[] = [{ VITRINE_HELPER: '1' }, { VITRINE_CLASSIFIER: '1' }];
    for (const env of envs) {
      const sid = `h-${Object.keys(env)[0]}`;
      await said('prompt', prompt(sid, 'Make the cart total round to cents'), env);
      expect(await said('prompt', prompt(sid, 'Now also handle the coupon codes'), env)).toBe('');
    }
  });
});
