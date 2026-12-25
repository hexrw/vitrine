// Project sections (src/core/project-sections.ts, docs/project-sections.md) on a temporary store:
// the project's folder and the instructions' files, a definition's rules, order, off, rename and
// remove, the version a change to instructions carries, which project a folder belongs to, the
// backup, and what doctor says.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restoreBackup, writeBackup } from '../src/core/backup.ts';
import { briefCard, buildCard } from '../src/core/card.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  addSection,
  changeSection,
  fillSection,
  knownProjectOf,
  listSections,
  orderSections,
  projectsDir,
  removeSection,
  SectionError,
  sectionsDoctor,
  sectionsResponse,
  sessionSections,
} from '../src/core/project-sections.ts';
import { projectForFolder } from '../src/core/projects.ts';
import * as store from '../src/core/store.ts';
import { noteTold, owedNote, owedSections, sectionsBlock } from '../src/hooks/sections.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import {
  instructionsProblem,
  sectionState,
  summaryProblem,
  TOLD_MAX,
} from '../src/shared/project-sections.ts';
import type { ProjectSectionsResponse, SessionResponse } from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-sections-'));
const HOME = join(ROOT, 'data');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');

/** A section shaped like the owner's example: a recording, steps and a summary of 200 to 500 characters. */
export const QA_REPORT = {
  title: 'QA report',
  instructions:
    'When the work is done, show that it works: record the main flow of the change and list the ' +
    'steps to repeat it. If a recording does not fit, add screenshots; if those do not either, a ' +
    'log, an export or a query with its result. Write a summary of 200 to 500 characters in the ' +
    'present tense on what was checked and how ("The cart is opened, the coupon removed and the ' +
    'total read again"), so a reviewer can repeat it without asking.',
  expected: 'done' as const,
  summaryRequired: true,
  summaryMin: 200,
  summaryMax: 500,
  itemRequired: true,
};

/** The second shape: text only, always expected. */
const RELEASE_NOTES = {
  title: 'Release notes',
  instructions: 'Two or three lines for the release notes: what changes for the people using it.',
  summaryRequired: true,
};

let db: Db;
/** A git checkout, a worktree of it and the project they make. */
const SHOP = join(ROOT, 'work', 'shop');
const WORKTREE = join(ROOT, 'work', 'shop-worktrees', 'prj-12');
let shop = '';

function fakeCheckout() {
  mkdirSync(join(SHOP, '.git', 'worktrees', 'prj-12'), { recursive: true });
  writeFileSync(
    join(SHOP, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:acme/shop.git\n',
  );
  writeFileSync(join(SHOP, '.git', 'worktrees', 'prj-12', 'commondir'), '../..\n');
  mkdirSync(WORKTREE, { recursive: true });
  writeFileSync(join(WORKTREE, '.git'), `gitdir: ${join(SHOP, '.git', 'worktrees', 'prj-12')}\n`);
  mkdirSync(join(SHOP, 'web', 'src'), { recursive: true });
}

beforeAll(() => {
  db = open();
  fakeCheckout();
  shop = projectForFolder(db, SHOP).id;
});

afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

const refused = (fn: () => unknown): { status: number; message: string } => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SectionError) return { status: error.status, message: error.message };
    throw error;
  }
  throw new Error('not refused');
};

describe('the rules a definition keeps', () => {
  test('a summary outside the range is refused with its count and the range', () => {
    expect(summaryProblem(QA_REPORT, 'x'.repeat(150))).toBe(
      'the summary has 150 characters; it takes 200 to 500 characters',
    );
    expect(summaryProblem(QA_REPORT, 'x'.repeat(501))).toBe(
      'the summary has 501 characters; it takes 200 to 500 characters',
    );
    expect(summaryProblem(QA_REPORT, ` ${'x'.repeat(200)} `)).toBeNull();
    expect(summaryProblem({ summaryMin: null, summaryMax: null }, '')).toBeNull();
  });

  test('where a session stands: empty, what is missing, filled, does not apply', () => {
    const part = { summary: null, na: null, steps: [], items: 0 };
    expect(sectionState(QA_REPORT, part)).toEqual({ state: 'empty', missing: ['summary', 'item'] });
    expect(sectionState(QA_REPORT, { ...part, items: 1 })).toEqual({
      state: 'incomplete',
      missing: ['summary'],
    });
    expect(sectionState(QA_REPORT, { ...part, summary: 'x'.repeat(250), items: 2 })).toEqual({
      state: 'filled',
      missing: [],
    });
    expect(sectionState(QA_REPORT, { ...part, na: 'Docs only.' })).toEqual({
      state: 'na',
      missing: [],
    });
  });
});

describe("the project's folder and its sections", () => {
  test('the first section makes the folder, named after the project; the instructions are a Markdown file in it', () => {
    expect(sectionsResponse(db, shop).folder).toBeNull();
    const plan = addSection(db, shop, QA_REPORT);
    expect(plan).toMatchObject({
      title: 'QA report',
      file: 'projects/shop/sections/qa-report.md',
      enabled: true,
      expected: 'done',
      summaryMin: 200,
      summaryMax: 500,
      itemRequired: true,
    });
    expect(readFileSync(join(HOME, plan.file), 'utf8')).toBe(QA_REPORT.instructions);
    expect(sectionsResponse(db, shop).folder).toBe(join(projectsDir(), 'shop'));
    const notes = addSection(db, shop, RELEASE_NOTES);
    expect(notes).toMatchObject({
      file: 'projects/shop/sections/release-notes.md',
      expected: 'always',
      summaryRequired: true,
      itemRequired: false,
    });
    expect(listSections(db, shop).map((s) => s.title)).toEqual(['QA report', 'Release notes']);
    // Nothing of it is in the project's checkout.
    expect(existsSync(join(SHOP, '.vitrine'))).toBe(false);
  });

  test('another project of the same name gets shop-2', () => {
    const other = join(ROOT, 'elsewhere', 'shop');
    mkdirSync(other, { recursive: true });
    const id = projectForFolder(db, other).id;
    const made = addSection(db, id, RELEASE_NOTES);
    expect(made.file).toBe('projects/shop-2/sections/release-notes.md');
  });

  test('a definition is refused without a title, with a twin title, with long instructions or a range upside down', () => {
    expect(refused(() => addSection(db, shop, { title: ' ', instructions: '' }))).toEqual({
      status: 400,
      message: 'a section needs a title',
    });
    expect(refused(() => addSection(db, shop, { title: 'qa REPORT', instructions: '' }))).toEqual({
      status: 400,
      message: 'the project already has a section called QA report',
    });
    // Up to 6,000 characters are kept (the owner's own run to 3,499); one more is refused.
    expect(instructionsProblem('x'.repeat(3_499))).toBeNull();
    expect(instructionsProblem('x'.repeat(6_000))).toBeNull();
    expect(
      refused(() => addSection(db, shop, { title: 'Long', instructions: 'x'.repeat(6_001) })),
    ).toEqual({
      status: 400,
      message: 'instructions take at most 6,000 characters (these have 6,001)',
    });
    expect(
      refused(() =>
        addSection(db, shop, { title: 'Range', instructions: '', summaryMin: 9, summaryMax: 3 }),
      ).message,
    ).toBe("a summary's shortest length is above its longest");
    expect(refused(() => addSection(db, 'nope', { title: 'X', instructions: '' })).status).toBe(
      404,
    );
  });

  test('order, off and on', () => {
    const [plan, notes] = listSections(db, shop);
    if (!plan || !notes) throw new Error('two sections expected');
    orderSections(db, shop, [notes.id, plan.id]);
    expect(listSections(db, shop).map((s) => s.title)).toEqual(['Release notes', 'QA report']);
    expect(refused(() => orderSections(db, shop, [plan.id])).status).toBe(409);
    changeSection(db, shop, notes.id, { enabled: false });
    expect(listSections(db, shop).find((s) => s.id === notes.id)?.enabled).toBe(false);
    changeSection(db, shop, notes.id, { enabled: true });
    orderSections(db, shop, [plan.id, notes.id]);
  });

  test('a change to the instructions carries the version read; a hand edit since is refused, then read as it is', () => {
    const plan = listSections(db, shop)[0];
    if (!plan) throw new Error('no section');
    const path = join(HOME, plan.file);
    writeFileSync(path, `${QA_REPORT.instructions}\n\nAdded by hand.`);
    const stale = refused(() =>
      changeSection(db, shop, plan.id, { instructions: 'Mine.', base: plan.version }),
    );
    expect(stale.status).toBe(409);
    const fresh = listSections(db, shop)[0];
    expect(fresh?.instructions.endsWith('Added by hand.')).toBe(true);
    const saved = changeSection(db, shop, plan.id, {
      instructions: QA_REPORT.instructions,
      base: fresh?.version,
    });
    expect(readFileSync(path, 'utf8')).toBe(QA_REPORT.instructions);
    expect(saved.version).not.toBe(fresh?.version);
  });

  test('a rename keeps the file and takes the items its sessions put in it along', async () => {
    store.ensureSession(db, 'renamed-1', { cwd: SHOP });
    await store.addItem(db, 'renamed-1', { kind: 'note', body: 'x', section: 'release NOTES' });
    const notes = listSections(db, shop)[1];
    if (!notes) throw new Error('no section');
    const renamed = changeSection(db, shop, notes.id, { title: 'Changelog' });
    expect(renamed.file).toBe('projects/shop/sections/release-notes.md');
    expect(store.sessionItems(db, 'renamed-1').map((i) => i.section)).toEqual(['Changelog']);
    changeSection(db, shop, notes.id, { title: 'Release notes' });
  });

  test('remove: sessions are no longer told; what was filled stays, marked removed; the file moves to removed/', async () => {
    const gone = addSection(db, shop, { title: 'Screens', instructions: 'Each screen changed.' });
    store.ensureSession(db, 'filled-1', { cwd: SHOP });
    fillSection(db, 'filled-1', gone, { summary: 'The cart and the checkout.', by: 'agent' });
    await store.addItem(db, 'filled-1', { kind: 'note', body: 'cart', section: 'Screens' });
    expect(sectionsResponse(db, shop).filled[gone.id]).toBe(1);
    removeSection(db, shop, gone.id);
    expect(listSections(db, shop).map((s) => s.title)).toEqual(['QA report', 'Release notes']);
    expect(existsSync(join(projectsDir(), 'shop', 'sections', 'screens.md'))).toBe(false);
    expect(readFileSync(join(projectsDir(), 'shop', 'removed', 'screens.md'), 'utf8')).toBe(
      'Each screen changed.',
    );
    const shown = sessionSections(db, 'filled-1').find((s) => s.title === 'Screens');
    expect(shown).toMatchObject({
      removed: true,
      expectedNow: false,
      state: 'filled',
      summary: 'The cart and the checkout.',
      instructions: 'Each screen changed.',
    });
    expect(shown?.itemIds.length).toBe(1);
    // A new section may take the name again; its file does not overwrite the old one.
    const again = addSection(db, shop, { title: 'Screens', instructions: 'New.' });
    expect(again.file).toBe('projects/shop/sections/screens-2.md');
    removeSection(db, shop, again.id);
  });
});

describe('which project a folder belongs to', () => {
  test('its checkout, a subfolder, a worktree; a folder of no known project and a throwaway one belong to none', () => {
    expect(knownProjectOf(db, SHOP)).toBe(shop);
    expect(knownProjectOf(db, join(SHOP, 'web', 'src'))).toBe(shop);
    expect(knownProjectOf(db, WORKTREE)).toBe(shop);
    const loose = join(ROOT, 'loose');
    mkdirSync(loose, { recursive: true });
    expect(knownProjectOf(db, loose)).toBeNull();
    const throwaway = mkdtempSync(join(tmpdir(), 'not-vitrine-'));
    try {
      expect(knownProjectOf(db, throwaway)).toBeNull();
    } finally {
      rmSync(throwaway, { recursive: true, force: true });
    }
  });
});

describe('the routes', () => {
  const TOKEN = 'd'.repeat(64);
  const app = () =>
    createApp({
      db,
      hub: new ChangeHub(1),
      webRoot: join(ROOT, 'web'),
      findSession: async () => null,
      skillToken: () => TOKEN,
    });
  const call = async (
    method: string,
    path: string,
    {
      body,
      headers = { 'X-Vitrine-Token': TOKEN },
      peer = '127.0.0.1',
    }: { body?: unknown; headers?: Record<string, string>; peer?: string } = {},
  ) => {
    const res = await app().request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { requestIP: () => ({ address: peer, family: 'IPv4', port: 1 }) },
    );
    return {
      status: res.status,
      body: (await res.json()) as ProjectSectionsResponse & { error?: string },
    };
  };
  const path = () => `/api/projects/${shop}/sections`;

  test('GET lists the live sections with their instructions, the folder and the limits', async () => {
    const res = await call('GET', path(), { headers: {} });
    expect(res.status).toBe(200);
    expect(res.body.sections.map((s) => s.title)).toEqual(['QA report', 'Release notes']);
    expect(res.body.sections[0]?.instructions).toBe(QA_REPORT.instructions);
    expect(res.body.folder).toBe(join(projectsDir(), 'shop'));
    expect(res.body.limits).toEqual({ titleMax: 60, instructionsMax: 6000, summaryLimit: 4000 });
    expect((await call('GET', '/api/projects/nope/sections')).status).toBe(404);
    // Another site's page reads nothing.
    expect(
      (await call('GET', path(), { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status,
    ).toBe(403);
  });

  test('a change needs this machine, this page and the terminal token; nothing changes without them', async () => {
    const add = { title: 'Screens', instructions: 'Each screen changed.' };
    const without = await call('POST', path(), { body: add, headers: {} });
    expect(without).toEqual({
      status: 403,
      body: { error: 'missing or wrong terminal token' },
    } as never);
    expect((await call('POST', path(), { body: add, peer: '192.168.1.20' })).status).toBe(403);
    expect(
      (
        await call('POST', path(), {
          body: add,
          headers: { 'X-Vitrine-Token': TOKEN, 'Sec-Fetch-Site': 'same-site' },
        })
      ).status,
    ).toBe(403);
    expect(listSections(db, shop).map((s) => s.title)).toEqual(['QA report', 'Release notes']);
  });

  test('add, change, order, remove through the API; bad input is refused in words', async () => {
    const added = await call('POST', path(), {
      body: { title: 'Screens', instructions: 'Each screen changed.', itemRequired: true },
    });
    expect(added.status).toBe(200);
    const screens = added.body.sections.find((s) => s.title === 'Screens');
    if (!screens) throw new Error('not added');
    expect(screens.itemRequired).toBe(true);
    const long = await call('POST', path(), {
      body: { title: 'Long', instructions: 'x'.repeat(6_001) },
    });
    expect<{ status: number; body: unknown }>(long).toEqual({
      status: 400,
      body: { error: 'instructions take at most 6,000 characters (these have 6,001)' },
    });
    const twin = await call('POST', path(), { body: { title: 'screens', instructions: '' } });
    expect(twin).toEqual({
      status: 400,
      body: { error: 'the project already has a section called Screens' },
    } as never);
    expect((await call('POST', path(), { body: { title: 'X' } })).body.error).toBe(
      'a new section needs a title and instructions',
    );
    expect(
      (await call('POST', path(), { body: { title: 'X', instructions: '', oops: 1 } })).body.error,
    ).toBe('unknown field oops');
    const stale = await call('PATCH', `${path()}/${screens.id}`, {
      body: { instructions: 'Mine.', base: 'old' },
    });
    expect(stale.status).toBe(409);
    const changedOne = await call('PATCH', `${path()}/${screens.id}`, {
      body: { instructions: 'Every screen.', base: screens.version, enabled: false },
    });
    expect(changedOne.body.sections.find((s) => s.id === screens.id)).toMatchObject({
      instructions: 'Every screen.',
      enabled: false,
    });
    const ids = changedOne.body.sections.map((s) => s.id);
    const ordered = await call('PUT', `${path()}/order`, { body: { ids: [...ids].reverse() } });
    expect(ordered.body.sections.map((s) => s.title)).toEqual([
      'Screens',
      'Release notes',
      'QA report',
    ]);
    await call('PUT', `${path()}/order`, { body: { ids } });
    const removed = await call('DELETE', `${path()}/${screens.id}`);
    expect(removed.body.sections.map((s) => s.title)).toEqual(['QA report', 'Release notes']);
    expect((await call('DELETE', `${path()}/${screens.id}`)).status).toBe(404);
  });

  test("a session's page carries its project's sections it was told about, with what it filled", async () => {
    store.ensureSession(db, 'page-1', { cwd: WORKTREE });
    const plan = listSections(db, shop)[0];
    if (!plan) throw new Error('no section');
    // Not told and nothing in it: not on the page.
    let page = (await (await app().request('/api/sessions/page-1')).json()) as SessionResponse;
    expect(page.sections).toEqual([]);
    fillSection(db, 'page-1', plan, { na: 'Only the docs changed.', by: 'agent' });
    page = (await (await app().request('/api/sessions/page-1')).json()) as SessionResponse;
    expect(page.sections?.map((s) => [s.title, s.state, s.na])).toEqual([
      ['QA report', 'na', 'Only the docs changed.'],
    ]);
  });
});

describe('what a session is told', () => {
  test('its project’s sections with the owner’s instructions and how to fill them, under 400 tokens for the example', () => {
    const block = sectionsBlock(db, 'told-1', WORKTREE);
    if (!block) throw new Error('nothing told');
    expect(block.ids.length).toBe(2);
    expect(block.text).toContain(
      '[QA report] once your work is done; needs a summary of 200 to 500 characters and at least one item.',
    );
    expect(block.text).toContain(QA_REPORT.instructions);
    expect(block.text).toContain('[Release notes] in every session; needs a summary.');
    expect(block.text).toContain('vitrine section "<title>" --summary');
    expect(block.text).not.toContain('Screens');
    // About four characters a token in English prose: the example alone stays under 400 tokens.
    const plan = listSections(db, shop)[0];
    if (!plan) throw new Error('no section');
    changeSection(db, shop, listSections(db, shop)[1]?.id ?? '', { enabled: false });
    const one = sectionsBlock(db, 'told-1', WORKTREE)?.text ?? '';
    changeSection(db, shop, listSections(db, shop)[1]?.id ?? '', { enabled: true });
    expect(one.length).toBeLessThan(1_600);
    expect(one).not.toContain('Release notes');
  });

  test('a session of another project, or of none, is told nothing of these', () => {
    const other = sectionsBlock(db, 'other-1', join(ROOT, 'elsewhere', 'shop'));
    expect(other?.text).not.toContain('QA report');
    expect(other?.text).toContain('[Release notes]');
    expect(sectionsBlock(db, 'loose-1', join(ROOT, 'loose'))).toBeNull();
    expect(sectionsBlock(db, 'nowhere-1', null)).toBeNull();
  });

  test('once told, a section expected always is still expected on the card until filled; one expected when done waits for the work to be done', () => {
    const block = sectionsBlock(db, 'told-1', WORKTREE);
    noteTold(db, 'told-1', WORKTREE, block?.ids ?? []);
    const gaps = () =>
      buildCard(db, 'told-1')
        .gaps.filter((g) => g.section)
        .map((g) => g.text);
    expect(gaps()).toEqual(['section Release notes']);
    // The session-start card leaves them to the block of their own.
    store.setTaskType(db, 'told-1', 'feature', 'agent');
    expect(briefCard(buildCard(db, 'told-1'))).not.toContain('Release notes');
    const notes = listSections(db, shop)[1];
    if (!notes) throw new Error('no section');
    fillSection(db, 'told-1', notes, { summary: 'Adds a coupon field.', by: 'agent' });
    expect(gaps()).toEqual([]);
    store.setSession(db, 'told-1', { summary: 'Done: coupons work.' });
    expect(gaps()).toEqual(['section QA report']);
    expect(owedNote(owedSections(db, 'told-1'))).toBe(
      'Vitrine: this project\'s section QA report is still to fill on your page (vitrine section "QA report" says what it asks).',
    );
    // Told again after a compaction: a filled section takes one line.
    expect(sectionsBlock(db, 'told-1', WORKTREE)?.text).toContain(
      '[Release notes] filled; vitrine section "Release notes" shows it.',
    );
  });

  test('instructions of 3,500 characters are told whole; several long sections stay within the bound, the later cut with where to read the rest', () => {
    const write = (title: string, text: string) => {
      const s = listSections(db, shop).find((x) => x.title === title);
      if (!s) throw new Error(`no section ${title}`);
      changeSection(db, shop, s.id, { instructions: text, base: s.version });
    };
    const long = `${'Check the cart, the coupon and the total. '.repeat(84)}Done.`.slice(0, 3_500);
    expect(long.length).toBe(3_500);
    write('QA report', long);
    const one = sectionsBlock(db, 'told-2', WORKTREE)?.text ?? '';
    expect(one).toContain(long);
    expect(one).not.toContain('shows all of it');
    // One section at the cap is told whole too, beside a filled or short one.
    write('QA report', 'q'.repeat(6_000));
    expect(sectionsBlock(db, 'told-2', WORKTREE)?.text).toContain('q'.repeat(6_000));
    // Two at the cap: the block keeps to its bound, the second cut and pointed to its command.
    write('Release notes', 'r'.repeat(6_000));
    const two = sectionsBlock(db, 'told-2', WORKTREE)?.text ?? '';
    expect(two.length).toBeLessThanOrEqual(TOLD_MAX);
    expect(two).toContain('q'.repeat(6_000));
    expect(two).not.toContain('r'.repeat(6_000));
    expect(two).toMatch(
      /\[Release notes\] in every session; needs a summary\.\n(r+… \(vitrine section "Release notes" shows all of it\)|Its instructions: vitrine section "Release notes"\.)\n/,
    );
    write('QA report', QA_REPORT.instructions);
    write('Release notes', RELEASE_NOTES.instructions);
  });
});

describe('upkeep', () => {
  test('a backup holds the projects’ folders, and a restore brings them back', async () => {
    const archive = join(ROOT, 'backup.tar');
    const manifest = await writeBackup(db, HOME, archive);
    expect(manifest.counts.projectFiles).toBe(6);
    const other = join(ROOT, 'restored');
    mkdirSync(other, { recursive: true });
    const restored = restoreBackup(archive, other);
    expect(restored.schemaTo).toBe(restored.manifest.schemaVersion);
    expect(readFileSync(join(other, 'projects', 'shop', 'sections', 'qa-report.md'), 'utf8')).toBe(
      QA_REPORT.instructions,
    );
    expect(existsSync(join(other, 'projects', 'shop', 'removed', 'screens.md'))).toBe(true);
  });

  test('doctor says where they are kept and what is wrong with a file', () => {
    expect(sectionsDoctor(db)).toEqual([`3 in 2 projects, kept in ${projectsDir()}`]);
    const notes = join(projectsDir(), 'shop', 'sections', 'release-notes.md');
    const text = readFileSync(notes, 'utf8');
    rmSync(notes);
    writeFileSync(join(projectsDir(), 'shop', 'sections', 'stray.md'), 'x');
    const qa = join(projectsDir(), 'shop', 'sections', 'qa-report.md');
    writeFileSync(qa, 'y'.repeat(6_000));
    expect(sectionsDoctor(db).slice(1)).toEqual([
      'MISSING instructions, sessions are told none: projects/shop/sections/release-notes.md',
      "no section's, never told: projects/shop/sections/stray.md",
    ]);
    writeFileSync(qa, 'y'.repeat(6_001));
    expect(sectionsDoctor(db).slice(1)).toEqual([
      'MISSING instructions, sessions are told none: projects/shop/sections/release-notes.md',
      'over 6,000 characters, cut when told: projects/shop/sections/qa-report.md (6,001)',
      "no section's, never told: projects/shop/sections/stray.md",
    ]);
    writeFileSync(notes, text);
    rmSync(join(projectsDir(), 'shop', 'sections', 'stray.md'));
    writeFileSync(join(projectsDir(), 'shop', 'sections', 'qa-report.md'), QA_REPORT.instructions);
  });
});
