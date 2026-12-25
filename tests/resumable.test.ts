// The Resume tab's list (src/core/resumable.ts through GET /api/hosted-sessions/resumable): every
// session in Claude Code's transcripts, as `claude --resume` finds them, whether the board has it
// or not. Each case is shaped like one met on a real machine: a session whose worktree was removed
// after it left it (its transcript relocated to the checkout), one whose worktree is gone under it,
// a transcript the board never imported (its prompts counted from Claude Code's prompt history),
// one the board has but never read, a name made from the folder's, an archived one, one in another
// project, one a Vitrine terminal runs, one running in another terminal, one in a temporary folder,
// one in a subagent's worktree, one nobody typed in, a `claude -p` run, and one whose folder is gone
// with no checkout to resume in. Then a transcript that grows is read again.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import { projectForFolder } from '../src/core/projects.ts';
import * as t from '../src/core/schema.ts';
import { TerminalBridge } from '../src/server/terminals.ts';
import type {
  HostedResumable,
  HostedResumableResponse,
  HostedResumableSearchResponse,
} from '../src/shared/types.ts';
import { child } from './run-cli.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-resumable-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(process.env.HOME, { recursive: true });

const TOKEN = 'resumable-test-token';
const db = open();
const claude = join(root, 'claude');
const work = join(root, 'work');
const shop = join(work, 'shop');
const catalog = join(work, 'catalog');
const trees = join(shop, '.claude', 'worktrees');
// A folder in a temporary directory of its own, outside the test's.
const throwaway = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-throwaway-')));
let shopId = '';
let catalogId = '';
let base = '';
let server: ReturnType<typeof Bun.serve>;

const HOUR = 60 * 60 * 1000;
const NOW = Date.now();
const stamp = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();

type Line = Record<string, unknown>;
/** A person's prompt, as Claude Code 2.1 writes one. */
const typed = (cwd: string, hoursAgo: number, text: string, extra: Line = {}): Line => ({
  type: 'user',
  message: { role: 'user', content: text },
  promptSource: 'typed',
  origin: { kind: 'human' },
  isSidechain: false,
  cwd,
  timestamp: stamp(hoursAgo),
  entrypoint: 'cli',
  ...extra,
});
const reply = (cwd: string, hoursAgo: number, text: string): Line => ({
  type: 'assistant',
  message: { id: `msg_${hoursAgo}`, role: 'assistant', content: [{ type: 'text', text }] },
  isSidechain: false,
  cwd,
  timestamp: stamp(hoursAgo),
  entrypoint: 'cli',
});
const title = (text: string): Line => ({ type: 'custom-title', customTitle: text });

/** Writes a transcript where Claude Code keeps it: the project folder of the folder it started in. */
function transcript(id: string, startedIn: string, lines: Line[]): string {
  const dir = join(claude, 'projects', startedIn.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return path;
}

function boardSession(
  row: Partial<typeof t.sessions.$inferInsert> & { id: string },
  prompts?: number,
) {
  db.insert(t.sessions)
    .values({ host: HOST, status: 'ended', updatedAt: NOW - HOUR, ...row })
    .run();
  if (prompts !== undefined) {
    db.sqlite
      .query(
        'INSERT INTO activity (session_id, version, prompts, first_prompt) VALUES (?, 1, ?, ?)',
      )
      .run(row.id, prompts, 'Wrap gifts at the till');
  }
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IDS = {
  relocated: id(1),
  goneUnder: id(2),
  unimported: id(3),
  unread: id(4),
  slug: id(5),
  archived: id(6),
  catalog: id(7),
  hosted: id(8),
  running: id(9),
  temporary: id(10),
  subagent: id(11),
  quiet: id(12),
  print: id(13),
  nowhere: id(14),
  inPlace: id(15),
  asleepElsewhere: id(16),
  hostedLive: id(17),
};

beforeAll(() => {
  // shop: a git checkout (its .git folder is all the project lookup needs) with one worktree still
  // there (kio-4); kio-1 and kio-3 were removed. catalog: a plain folder, a project of its own.
  mkdirSync(join(shop, '.git'), { recursive: true });
  mkdirSync(join(trees, 'kio-4'), { recursive: true });
  mkdirSync(join(trees, 'agent-a5007411aae5fb55b'), { recursive: true });
  mkdirSync(catalog, { recursive: true });
  shopId = projectForFolder(db, shop).id;
  catalogId = projectForFolder(db, catalog).id;
  const kio1 = join(trees, 'kio-1');
  const kio3 = join(trees, 'kio-3');
  const kio4 = join(trees, 'kio-4');

  // Started in the checkout, worked in worktree kio-1, left it; kio-1 was removed since. The board
  // still has the worktree as its folder.
  transcript(IDS.relocated, shop, [
    typed(kio1, 30, 'Add a gift wrap option at checkout'),
    reply(kio1, 29.9, 'Added the option.'),
    title('KIO-1 Gift wrap option'),
    { type: 'worktree-state', worktreeSession: { worktreePath: kio1, worktreeName: 'kio-1' } },
    { type: 'relocated', relocatedCwd: shop },
    { type: 'worktree-state', worktreeSession: null },
    title('KIO-1 Gift wrap option'),
  ]);
  boardSession(
    { id: IDS.relocated, cwd: kio1, name: 'KIO-1 Gift wrap option', ticket: 'KIO-1' },
    6,
  );
  // Started in worktree kio-3 itself, which is gone: it resumes in the checkout.
  transcript(IDS.goneUnder, kio3, [
    typed(kio3, 50, 'Fix the receipt totals'),
    reply(kio3, 49.5, 'Fixed.'),
    title('Receipt totals'),
  ]);
  // Never imported to the board: its prompts come from Claude Code's prompt history.
  transcript(IDS.unimported, kio4, [
    typed(kio4, 400, 'Translate the coupon page into Czech'),
    reply(kio4, 399.9, 'Translated.'),
    typed(kio4, 399.8, 'Now the emails too'),
    { type: 'ai-title', aiTitle: 'Czech coupon page' },
  ]);
  // On the board, its transcript never read (no activity).
  transcript(IDS.unread, shop, [typed(shop, 5, 'Speed up product search'), title('Search speed')]);
  boardSession({ id: IDS.unread, cwd: shop, name: 'Search speed' });
  // Its name is only its folder's (the default Claude Code gives); the generated title says more.
  transcript(IDS.slug, shop, [
    typed(shop, 6, 'Export invoices as CSV'),
    { type: 'ai-title', aiTitle: 'Invoice CSV export' },
  ]);
  boardSession({ id: IDS.slug, cwd: shop, name: 'shop-3f' }, 1);
  transcript(IDS.archived, shop, [typed(shop, 7, 'Old idea'), title('KIO-9 Loyalty points')]);
  boardSession({ id: IDS.archived, cwd: shop, archived: 1 }, 1);
  transcript(IDS.catalog, catalog, [
    typed(catalog, 8, 'Tidy the catalog'),
    title('KIO-7 Catalog tidy'),
  ]);
  transcript(IDS.hosted, shop, [typed(shop, 9, 'Shipping rates'), title('Shipping rates')]);
  db.sqlite
    .query(
      `INSERT INTO hosted_sessions (id, title, cwd, claude_session_id, state, origin, created_at, updated_at)
       VALUES ('h1', 'Shipping rates', ?, ?, 'sleeping', 'resume', ?, ?)`,
    )
    .run(shop, IDS.hosted, NOW, NOW);
  transcript(IDS.running, shop, [typed(shop, 0.1, 'Still going'), title('Still going')]);
  mkdirSync(join(claude, 'sessions'), { recursive: true });
  writeFileSync(
    join(claude, 'sessions', `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId: IDS.running, cwd: shop, status: 'busy' }),
  );
  // Asleep in Vitrine, while its Claude runs in another terminal: running elsewhere wins.
  transcript(IDS.asleepElsewhere, shop, [typed(shop, 0.2, 'Refunds'), title('Refund flow')]);
  // Running in a Vitrine terminal: the live file is that terminal's own Claude.
  transcript(IDS.hostedLive, shop, [typed(shop, 0.3, 'Tax report'), title('Tax report')]);
  for (const [id, state, claudeId] of [
    ['h2', 'sleeping', IDS.asleepElsewhere],
    ['h3', 'running', IDS.hostedLive],
  ] as const) {
    db.sqlite
      .query(
        `INSERT INTO hosted_sessions (id, title, cwd, claude_session_id, state, origin, created_at, updated_at)
         VALUES (?, 'Asleep', ?, ?, ?, 'resume', ?, ?)`,
      )
      .run(id, shop, claudeId, state, NOW, NOW);
    writeFileSync(
      join(claude, 'sessions', `${id}.json`),
      JSON.stringify({ pid: process.pid, sessionId: claudeId, cwd: shop, status: 'idle' }),
    );
  }
  transcript(IDS.temporary, throwaway, [typed(throwaway, 10, 'Try a thing'), title('Scratch')]);
  const agent = join(trees, 'agent-a5007411aae5fb55b');
  transcript(IDS.subagent, agent, [typed(agent, 11, 'Subagent work'), title('Agent')]);
  transcript(IDS.quiet, shop, [
    {
      type: 'user',
      message: { role: 'user', content: '<command-name>/clear</command-name>' },
      cwd: shop,
      timestamp: stamp(12),
    },
  ]);
  transcript(IDS.print, shop, [
    typed(shop, 13, 'Classify this session', { entrypoint: 'sdk-cli' }),
  ]);
  const vanished = join(work, 'vanished');
  transcript(IDS.nowhere, vanished, [typed(vanished, 14, 'Notes'), title('Old notes')]);
  transcript(IDS.inPlace, kio4, [typed(kio4, 15, 'Tax rates'), title('KIO-4 Tax rates')]);
  // Claude Code's prompt history: a line per prompt typed, slash commands that ask nothing too.
  writeFileSync(
    join(claude, 'history.jsonl'),
    [
      { display: 'Translate the coupon page into Czech', sessionId: IDS.unimported },
      { display: '/model', sessionId: IDS.unimported },
      { display: 'Now the emails too', sessionId: IDS.unimported },
      { display: 'Speed up product search', sessionId: IDS.unread },
    ]
      .map((l) => `${JSON.stringify({ ...l, project: shop, timestamp: NOW })}\n`)
      .join(''),
  );

  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    socket: join(root, 'no-daemon.sock'),
    token: () => TOKEN,
    boardToken: () => undefined,
    vaultFindSession: async () => null,
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 101 }),
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server?.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(throwaway, { recursive: true, force: true });
});

async function list(): Promise<Map<string, HostedResumable>> {
  const res = await fetch(`${base}/api/hosted-sessions/resumable`, {
    headers: { 'X-Vitrine-Token': TOKEN },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as HostedResumableResponse;
  return new Map((body.sessions ?? []).map((s) => [s.id, s]));
}

const get = (all: Map<string, HostedResumable>, key: keyof typeof IDS | string) => {
  const found = all.get(key in IDS ? IDS[key as keyof typeof IDS] : key);
  if (!found) throw new Error(`${key} is not listed`);
  return found;
};

describe('every session Claude Code could resume', () => {
  test('one whose worktree was removed after it left it: offered, in the checkout it moved to', async () => {
    const s = get(await list(), 'relocated');
    expect(s.held).toBeNull();
    expect(s.cwd).toBe(shop);
    expect(s.worktree).toBe('kio-1');
    expect(s.gone).toBe(join(trees, 'kio-1'));
    expect(s.resumeIn).toBe(shop);
    expect(s.ticket).toBe('KIO-1');
    expect(s.projectId).toBe(shopId);
    expect(s.project).toBe('shop');
    expect(s.names[0]).toBe('KIO-1 Gift wrap option');
    // The board's count of its prompts.
    expect(s.prompts).toBe(6);
    expect(s.firstPrompt).toBe('Wrap gifts at the till');
  });

  test('one whose worktree is gone under it: offered, resuming in its repository’s checkout', async () => {
    const s = get(await list(), 'goneUnder');
    expect(s.held).toBeNull();
    expect(s.cwd).toBe(join(trees, 'kio-3'));
    expect(s.gone).toBe(join(trees, 'kio-3'));
    expect(s.resumeIn).toBe(shop);
    expect(s.worktree).toBe('kio-3');
    // Not on the board: the ticket from its worktree's name, the project from the folders known.
    expect(s.ticket).toBe('KIO-3');
    expect(s.projectId).toBe(shopId);
  });

  test('a transcript the board never imported: offered, its prompts from the prompt history', async () => {
    const s = get(await list(), 'unimported');
    expect(s.held).toBeNull();
    expect(s.names).toEqual(['Czech coupon page']);
    expect(s.firstPrompt).toBe('Translate the coupon page into Czech');
    expect(s.prompts).toBe(2);
    expect(s.resumeIn).toBe(join(trees, 'kio-4'));
    expect(s.worktree).toBe('kio-4');
    expect(s.gone).toBeNull();
    expect(s.projectId).toBe(shopId);
    // When it was last worked in: its last prompt, 400 hours ago.
    expect(Math.abs((s.lastAt ?? 0) - (NOW - 399.8 * HOUR))).toBeLessThan(1000);
  });

  test('one the board has but never read: offered, with what its transcript says', async () => {
    const s = get(await list(), 'unread');
    expect(s.held).toBeNull();
    expect(s.prompts).toBe(1);
    expect(s.firstPrompt).toBe('Speed up product search');
  });

  test('a name made from the folder’s comes with the title Claude Code generated', async () => {
    const s = get(await list(), 'slug');
    expect(s.held).toBeNull();
    expect(s.names).toEqual(['Invoice CSV export', 'shop-3f']);
  });

  test('one in another project is listed under that project', async () => {
    const s = get(await list(), 'catalog');
    expect(s.held).toBeNull();
    expect(s.projectId).toBe(catalogId);
    expect(s.ticket).toBe('KIO-7');
  });

  test('held back, each with why: hosted, running, archived, temporary, subagent, quiet, -p, nowhere', async () => {
    const all = await list();
    const hosted = get(all, 'hosted');
    expect(hosted.held).toBe('hosted');
    expect(hosted.hostedId).toBe('h1');
    expect(get(all, 'running').held).toBe('running');
    expect(get(all, 'archived').held).toBe('archived');
    expect(get(all, 'temporary').held).toBe('temporary');
    expect(get(all, 'subagent').held).toBe('subagent');
    expect(get(all, 'quiet').held).toBe('no-prompt');
    expect(get(all, 'quiet').prompts).toBe(0);
    expect(get(all, 'print').held).toBe('print');
    const nowhere = get(all, 'nowhere');
    expect(nowhere.held).toBe('gone');
    expect(nowhere.gone).toBe(join(work, 'vanished'));
    expect(nowhere.resumeIn).toBeNull();
    // Every transcript is listed, the latest worked in first.
    expect(all.size).toBe(Object.keys(IDS).length);
    const times = [...all.values()].map((s) => s.lastAt ?? 0);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  test('running in another terminal wins over a record asleep in Vitrine; a Vitrine terminal’s own Claude is hosted', async () => {
    const all = await list();
    const asleep = get(all, 'asleepElsewhere');
    expect(asleep.held).toBe('running');
    // Its record in Vitrine is still named, for its page (which does not wake it).
    expect(asleep.hostedId).toBe('h2');
    const own = get(all, 'hostedLive');
    expect(own.held).toBe('hosted');
    expect(own.hostedId).toBe('h3');
  });

  test('the board’s ids keep their meaning for pages loaded before the list', async () => {
    const res = await fetch(`${base}/api/hosted-sessions/resumable`, {
      headers: { 'X-Vitrine-Token': TOKEN },
    });
    const { ids } = (await res.json()) as HostedResumableResponse;
    // On the board, typed in, its folder there: only the slug-named one (kio-1 is gone, the
    // unread one has no count, the archived one is archived).
    expect(ids).toEqual([IDS.slug]);
  });

  test('a transcript that grows is read again: a new title, a later time', async () => {
    const path = join(claude, 'projects', shop.replace(/[^A-Za-z0-9]/g, '-'), `${IDS.slug}.jsonl`);
    appendFileSync(
      path,
      [typed(shop, 0.5, 'Add the totals row'), title('KIO-12 Invoice export')]
        .map((l) => `${JSON.stringify(l)}\n`)
        .join(''),
    );
    const s = get(await list(), 'slug');
    expect(s.names[0]).toBe('KIO-12 Invoice export');
    expect(Math.abs((s.lastAt ?? 0) - (NOW - 0.5 * HOUR))).toBeLessThan(1000);
  });

  test('it needs the terminal token', async () => {
    const res = await fetch(`${base}/api/hosted-sessions/resumable`);
    expect(res.status).toBe(403);
  });
});

// ------------------------------------------------------------------ search

const SEARCH = {
  // Its ticket and title name a gift wrap; a report the board read says "ledger".
  titled: 'a1b2c3d4-0000-4000-8000-000000000101',
  // Never imported: only its last reply (its report) says "zeppelin".
  reported: 'b2c3d4e5-0000-4000-8000-000000000102',
  // A prompt typed in it asked for a gift wrap; its title says nothing of it.
  prompted: 'c3d4e5f6-0000-4000-8000-000000000103',
  // Its report has both words, apart: found by the words, not by the phrase.
  apart: 'd4e5f6a7-0000-4000-8000-000000000104',
};
// Its report is Markdown: a heading, a table, bold, code, a link (not ranked with those above).
const MARKDOWN = 'e6f7a8b9-0000-4000-8000-000000000106';

/** A report as Claude writes one: Markdown. */
const MARKDOWN_REPORT = [
  '## Release notes',
  '',
  '| Area | Change |',
  '|---|:---:|',
  '| **Checkout** | The `applyVoucher()` call now rounds a [voucher](https://example.com/vouchers/42) total |',
  '',
  'Parcels come **stickered** and _labelled_ before they leave.',
].join('\n');

async function find(query: string, limit?: number): Promise<HostedResumableSearchResponse> {
  const res = await fetch(
    `${base}/api/hosted-sessions/resumable/search?q=${encodeURIComponent(query)}${limit ? `&limit=${limit}` : ''}`,
    { headers: { 'X-Vitrine-Token': TOKEN } },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as HostedResumableSearchResponse;
}

describe('searching what the sessions said', () => {
  beforeAll(() => {
    transcript(SEARCH.titled, shop, [
      typed(shop, 20, 'Offer gift wrap at the till'),
      title('KIO-20 Gift wrap at the till'),
    ]);
    boardSession({ id: SEARCH.titled, cwd: shop, ticket: 'KIO-20', name: 'KIO-20 Gift wrap' }, 1);
    db.sqlite
      .query('INSERT INTO activity_reports (session_id, at, text) VALUES (?, ?, ?)')
      .run(SEARCH.titled, NOW - 19 * HOUR, 'Wrapping is booked in the ledger as its own line.');
    const long = (words: string) =>
      `${words} ${'The receipt layout keeps its columns. '.repeat(8)}`;
    transcript(SEARCH.reported, shop, [
      typed(shop, 21, 'Make the receipt printer faster'),
      reply(shop, 20.9, long('The receipt printer now prints a zeppelin of a gift line first.')),
      title('Receipt printer speed'),
    ]);
    transcript(SEARCH.prompted, shop, [typed(shop, 22, 'Coupon codes'), title('Coupon codes')]);
    appendFileSync(
      join(claude, 'history.jsonl'),
      [
        { display: 'Coupon codes', sessionId: SEARCH.prompted },
        { display: 'and a gift wrap toggle on each coupon', sessionId: SEARCH.prompted },
      ]
        .map((l) => `${JSON.stringify({ ...l, project: shop, timestamp: NOW })}\n`)
        .join(''),
    );
    transcript(SEARCH.apart, shop, [typed(shop, 23, 'Boxes'), title('Packing boxes')]);
    boardSession({ id: SEARCH.apart, cwd: shop }, 1);
    db.sqlite
      .query('INSERT INTO activity_reports (session_id, at, text) VALUES (?, ?, ?)')
      .run(SEARCH.apart, NOW - 23 * HOUR, 'Wrap the boxes first, then add the gift card.');
    transcript(MARKDOWN, shop, [typed(shop, 24, 'Release notes'), title('Release notes')]);
    boardSession({ id: MARKDOWN, cwd: shop }, 1);
    db.sqlite
      .query('INSERT INTO activity_reports (session_id, at, text) VALUES (?, ?, ?)')
      .run(MARKDOWN, NOW - 24 * HOUR, MARKDOWN_REPORT);
  });

  const order = (r: HostedResumableSearchResponse) =>
    r.matches.map((m) => m.id).filter((id) => Object.values(SEARCH).includes(id));

  test('ranked: an exact ticket key first, then titles, then reports, then prompts', async () => {
    const gift = await find('gift');
    expect(order(gift)).toEqual([SEARCH.titled, SEARCH.reported, SEARCH.apart, SEARCH.prompted]);
    const by = new Map(gift.matches.map((m) => [m.id, m]));
    expect(by.get(SEARCH.titled)).toMatchObject({ rank: 1, source: 'title', snippet: null });
    expect(by.get(SEARCH.reported)).toMatchObject({ rank: 2, source: 'report' });
    expect(by.get(SEARCH.prompted)).toMatchObject({ rank: 3, source: 'prompt' });
    // The ticket key exactly: that session first, whatever else names it.
    const key = await find('kio-20');
    expect(key.matches[0]).toMatchObject({ id: SEARCH.titled, rank: 0, source: 'ticket' });
    // An id, or its first eight characters.
    const id = await find(SEARCH.reported.slice(0, 8));
    expect(id.matches.map((m) => m.id)).toEqual([SEARCH.reported]);
    expect(id.matches[0]).toMatchObject({ rank: 0, source: 'id' });
  });

  test('found only through its report, the words marked in a snippet that says so', async () => {
    const r = await find('zeppelin');
    expect(r.matches.map((m) => m.id)).toEqual([SEARCH.reported]);
    const [m] = r.matches;
    expect(m?.source).toBe('report');
    const [from, to] = m?.highlights[0] ?? [0, 0];
    expect(m?.snippet?.slice(from, to).toLowerCase()).toBe('zeppelin');
    // A report the board read counts the same.
    expect((await find('ledger')).matches.map((x) => x.id)).toEqual([SEARCH.titled]);
    expect((await find('ledger')).matches[0]?.source).toBe('report');
  });

  test('every word must be found, in any of its documents; a quoted phrase as typed', async () => {
    // "gift" in its title, "ledger" in its report.
    expect(order(await find('gift ledger'))).toEqual([SEARCH.titled]);
    expect((await find('zeppelin coupon')).total).toBe(0);
    const words = order(await find('gift wrap'));
    expect(words).toContain(SEARCH.apart);
    const phrase = order(await find('"gift wrap"'));
    expect(phrase).not.toContain(SEARCH.apart);
    expect(phrase).toContain(SEARCH.titled);
    expect(phrase).toContain(SEARCH.prompted);
  });

  test('the last word is the start of one while it is typed', async () => {
    expect(order(await find('zeppe'))).toEqual([SEARCH.reported]);
    // A space after it: the word is whole.
    expect((await find('zeppe ')).total).toBe(0);
    expect(order(await find('"gift wr'))).toContain(SEARCH.titled);
  });

  test('a report’s Markdown is read as words: no table rules, marks, code ticks, heading marks or link syntax', async () => {
    const marked = (m: HostedResumableSearchResponse['matches'][number] | undefined) =>
      (m?.highlights ?? []).map(([from, to]) => m?.snippet?.slice(from, to));
    // A whole word (a space after it), found in a table cell, in code and in a link.
    const voucher = (await find('voucher ')).matches.find((m) => m.id === MARKDOWN);
    expect(voucher?.source).toBe('report');
    const text = voucher?.snippet ?? '';
    for (const mark of ['|', '**', '`', '](', '##', '---', 'https://']) {
      expect(text).not.toContain(mark);
    }
    expect(text).toContain('Checkout The applyVoucher() call now rounds a voucher total');
    expect(marked(voucher).map((w) => w?.toLowerCase())).toEqual(['voucher']);
    expect(text).not.toMatch(/\s{2}|^\s|\s$/);
    // A match inside a bold word, and the italic one beside it.
    const stickered = (await find('sticker')).matches.find((m) => m.id === MARKDOWN);
    expect(stickered?.snippet).toContain('Parcels come stickered and labelled before they leave.');
    expect(marked(stickered)).toEqual(['stickered']);
  });

  test('a snippet is cleaned where it is made: words whole, the words found still marked', async () => {
    const { plainSnippet, SNIPPET_MAX } = await import('../src/core/resume-search.ts');
    // As the index cuts one, line breaks kept: an ellipsis, then text from inside `wrap_gift_tags`,
    // and at the end another ellipsis.
    const cut =
      '…_tags() wraps **Gift** boxes | [docs](https://example.com/gift) and\n\n## more on the till…';
    const at = (word: string, from = 0): [number, number] => {
      const i = cut.indexOf(word, from);
      return [i, i + word.length];
    };
    const out = plainSnippet(cut, [at('gift', cut.indexOf('example')), at('Gift')]);
    // The words at the cut ends go, the marks go; the link keeps its address while a word found
    // is in it.
    expect(out.snippet).toBe('…wraps Gift boxes docs (https://example.com/gift) and more on the…');
    expect(out.highlights.map(([a, b]) => out.snippet.slice(a, b))).toEqual(['Gift', 'gift']);
    // Long text is cut at spaces around the first word found, never in a word.
    const long = `${'alpha '.repeat(40)}zeppelin ${'omega '.repeat(40)}`.trim();
    const z = long.indexOf('zeppelin');
    const fit = plainSnippet(long, [[z, z + 8]]);
    expect(fit.snippet.length).toBeLessThanOrEqual(SNIPPET_MAX);
    expect(fit.snippet).toMatch(/^…(alpha )+zeppelin( omega)+…$/);
    expect(fit.highlights.map(([a, b]) => fit.snippet.slice(a, b))).toEqual(['zeppelin']);
  });

  test('every session found is counted per project, held back by reason, past a capped page', async () => {
    const quokka = (n: number) => `f7a8b9c0-0000-4000-8000-00000000020${n}`;
    for (const [n, folder] of [
      [1, shop],
      [2, shop],
      [3, shop],
      [4, catalog],
      [5, catalog],
    ] as const) {
      transcript(quokka(n), folder, [typed(folder, 30 + n, 'Quokka'), title(`Quokka ${n}`)]);
    }
    boardSession({ id: quokka(3), cwd: shop, archived: 1 }, 1);
    // The documents are written at most every two seconds.
    await Bun.sleep(2100);
    const r = await find('quokka', 1);
    expect(r.total).toBe(5);
    expect(r.matches).toHaveLength(1);
    const counts = new Map((r.counts ?? []).map((c) => [c.projectId, c]));
    expect(counts.get(shopId)).toEqual({
      projectId: shopId,
      offered: 2,
      held: [{ reason: 'archived', count: 1 }],
    });
    expect(counts.get(catalogId)).toEqual({ projectId: catalogId, offered: 2, held: [] });
  });

  test('held-back sessions are found too, and the board’s own search leaves these documents out', async () => {
    const r = await find('shipping');
    expect(r.matches.map((m) => m.id)).toContain(IDS.hosted);
    const { searchEngine } = await import('../src/core/search.ts');
    const hits = searchEngine(db).search('zeppelin');
    expect(hits).toEqual([]);
  });
});

// ------------------------------------------------------------ a removed worktree

describe('where a session whose worktree is gone resumes', () => {
  const kiosk = join(work, 'kiosk');
  const tree = join(kiosk, '.claude', 'worktrees', 'kio-5');
  const branch = 'feat/kio-5-gift-tags';
  const ID = 'e5f6a7b8-0000-4000-8000-000000000105';
  const git = async (cwd: string, ...args: string[]) => {
    const r = await child(
      ['git', '-c', 'user.email=t@example.com', '-c', 'user.name=Test', ...args],
      { cwd },
    );
    if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`);
    return r.out.trim();
  };
  const worktrees = (body: Record<string, unknown>) =>
    fetch(`${base}/api/hosted-sessions/worktrees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vitrine-Token': TOKEN },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    // A repository on main whose worktree kio-5 was removed; the branch it had is still there.
    mkdirSync(kiosk, { recursive: true });
    await git(kiosk, 'init', '-q', '-b', 'main');
    await git(kiosk, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first');
    await git(kiosk, 'branch', branch);
    projectForFolder(db, kiosk);
    transcript(ID, tree, [
      typed(tree, 30, 'Print gift tags', { gitBranch: branch }),
      title('KIO-5 Gift tags'),
    ]);
  });

  test('in the checkout, on the branch it has; a new worktree on its own branch is offered', async () => {
    const s = get(await list(), ID);
    expect(s.held).toBeNull();
    expect(s.gone).toBe(tree);
    expect(s.resumeIn).toBe(kiosk);
    // What the person finds in the checkout: its own branch, not the session's.
    expect(s.resumeBranch).toBe('main');
    expect(s.reopen).toEqual({ branch, remote: false, folder: kiosk, name: 'kio-5' });
  });

  test('archived, its worktree outside .claude gone: both said, the same choices as any gone worktree', async () => {
    // ledger: a repository whose linked worktree lived beside it, known to the board, removed since.
    const ledger = join(work, 'ledger');
    const outside = join(work, 'ledger-trees', 'l-1');
    mkdirSync(ledger, { recursive: true });
    await git(ledger, 'init', '-q', '-b', 'main');
    await git(ledger, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first');
    await git(ledger, 'worktree', 'add', '-q', '-b', 'feat/l-1', outside);
    projectForFolder(db, outside);
    const LEDGER = 'f6a7b8c9-0000-4000-8000-000000000107';
    transcript(LEDGER, outside, [
      typed(outside, 31, 'Export the ledger', { gitBranch: 'feat/l-1' }),
      title('L-1 Ledger export'),
    ]);
    boardSession({ id: LEDGER, cwd: outside, archived: 1 }, 1);
    await git(ledger, 'worktree', 'remove', outside);
    const s = get(await list(), LEDGER);
    expect(s.held).toBe('archived');
    expect(s.gone).toBe(outside);
    expect(s.resumeIn).toBe(ledger);
    expect(s.resumeBranch).toBe('main');
    expect(s.reopen).toEqual({ branch: 'feat/l-1', remote: false, folder: ledger, name: 'l-1' });
  });

  test('a new worktree takes that branch; another is refused while it is checked out', async () => {
    const made = await worktrees({ project: '', folder: kiosk, name: 'kio-5', branch });
    expect(made.status).toBe(201);
    expect(await git(tree, 'branch', '--show-current')).toBe(branch);
    const again = await worktrees({ project: '', folder: kiosk, name: 'kio-5b', branch });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toMatch(/checked out/);
    const none = await worktrees({ project: '', folder: kiosk, name: 'kio-6', branch: 'no-such' });
    expect(none.status).toBe(404);
  });
});
