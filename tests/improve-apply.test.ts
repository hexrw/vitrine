// Applying approved improvements (docs/improvements.md, "Applying"), in temporary folders only:
// the server's checks before a byte is written (a moved or changed target, a budget, a path or a
// link out of the allowed folder, Vitrine's block, the owner's tick for a weakened rule), the
// atomic write that keeps the mode, repository files as start cards, the never-written list one
// entry at a time, the setting off, the backups (layout, mode, pruning), Undo (restore, a preview
// when the file changed since, the backup offered when the added lines are gone) and the routes.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import { open } from '../src/core/db.ts';
import {
  APPLY_OFF,
  BLOCK_TOUCHED,
  backupsRoot,
  blocksKept,
  CHANGED,
  getApply,
  markedBlocks,
  NO_BACKUP,
  needsTick,
  overBudget,
  placeText,
  pruneBackups,
  sectionHash,
  TICK_NEEDED,
  undoText,
} from '../src/core/improve-apply.ts';
import { HOST } from '../src/core/paths.ts';
import { addSection, listSections } from '../src/core/project-sections.ts';
import * as t from '../src/core/schema.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { decideChange } from '../src/core/suggestion-decide.ts';
import { closeRun, openReview, recordVerdict } from '../src/core/suggestion-review.ts';
import { createSuggestion, getSuggestion } from '../src/core/suggestions.ts';
import {
  type ApplyContext,
  appliedTitle,
  applyChanges,
  COPY_MEMORY,
  COPY_NEVER,
  COPY_SETTING,
  ESCAPE,
  neverWritten,
  undoApply,
  undoBatch,
} from '../src/server/improve/apply.ts';
import {
  APPLY_OWNER_ONLY,
  IMPROVE_PREFIX,
  improveRoutes,
  readApply,
} from '../src/server/improve/routes.ts';
import { Reviewer } from '../src/server/improve/service.ts';
import { IMPROVE_SERVER } from '../src/server/improve/tools.ts';
import type { ImproveApplyResponse, SuggestionDraft } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-apply-')));
const DATA = join(root, 'data');
process.env.VITRINE_HOME = DATA;
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const CLAUDE = join(root, 'claude');
const GLOBAL = join(CLAUDE, 'CLAUDE.md');
const SHOP = join(root, 'work', 'shop');
for (const dir of [DATA, process.env.HOME, CLAUDE, SHOP]) mkdirSync(dir, { recursive: true });

const VITRINE_BLOCK = [
  '<!-- vitrine:start (managed by vitrine/install.sh) -->',
  '## Vitrine',
  '- Show the work instead of describing it.',
  '<!-- vitrine:end -->',
].join('\n');
const ORIGINAL = `# Global rules\n\n## Tests\n\n- Never run the whole suite.\n- Lint changed files only.\n\n## Style\n\n- Be concise.\n\n${VITRINE_BLOCK}\n`;

const db = open();
let clock = Date.now();
const ctx: ApplyContext = {
  db,
  claudeDir: CLAUDE,
  home: DATA,
  now: () => clock,
  tracked: async () => false,
};

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  db.delete(t.suggestions).run();
  db.delete(t.improveRuns).run();
  db.delete(t.improveApplies).run();
  db.delete(t.notifications).run();
  resetSettings(db, null);
  setSettings(db, { improveApply: true });
  writeFileSync(GLOBAL, ORIGINAL, { mode: 0o644 });
  chmodSync(GLOBAL, 0o644);
  rmSync(backupsRoot(DATA), { recursive: true, force: true });
  clock += 60_000;
});

let n = 0;
/** An approved change with this draft (its section's hash taken from the file as it is now). */
function approved(draft: Partial<SuggestionDraft>, text?: string): string {
  const row = createSuggestion(
    db,
    {
      source: 'session',
      sessionId: `s-${++n}`,
      target: 'global',
      text: `A rule (${n})`,
      what: 'A session got it wrong',
      from: ['owner'],
    },
    clock,
  );
  const opened = openReview(db, { trigger: 'owner' }, clock);
  if ('error' in opened) throw new Error(opened.error);
  const full: SuggestionDraft = {
    target: 'global',
    heading: 'Tests',
    text: '- Run one test file at a time.',
    tokens: 10,
    ...draft,
  };
  const v = recordVerdict(
    db,
    opened.run.id,
    {
      ids: [row.id],
      verdict: 'accept',
      topic: `topic-${n}`,
      reason: 'Covers a gap.',
      draft: full,
    },
    clock,
  );
  if ('error' in v) throw new Error(v.error);
  closeRun(db, opened.run.id, { outcome: 'done' }, clock);
  const d = decideChange(db, row.id, { decision: 'approve', ...(text ? { text } : {}) }, clock);
  if ('error' in d) throw new Error(d.error);
  return row.id;
}

const hashed = (heading: string | null = 'Tests', file = GLOBAL) =>
  sectionHash(readFileSync(file, 'utf8'), heading);

describe('applying one change', () => {
  test('an addition goes after the last line of its section; backed up, recorded, applied', async () => {
    const id = approved({ sectionHash: hashed() });
    const out = await applyChanges(ctx, [id], []);
    expect(out.results[0]).toMatchObject({ suggestionId: id, outcome: 'applied' });
    const now = readFileSync(GLOBAL, 'utf8');
    expect(now).toContain('- Lint changed files only.\n- Run one test file at a time.\n\n## Style');
    expect(now).toContain(VITRINE_BLOCK);
    expect(getSuggestion(db, id)?.state).toBe('applied');
    const entry = out.results[0]?.entry;
    const rec = entry ? getApply(db, entry.id) : null;
    expect(rec?.path).toBe(realpathSync(GLOBAL));
    expect(rec?.backup).toBe(`improvements/backups/${out.batch}/${entry?.id}-CLAUDE.md`);
    // The backup: the text before, mode 600 in a folder of mode 700, its original path indexed.
    const backup = join(DATA, rec?.backup ?? '');
    expect(readFileSync(backup, 'utf8')).toBe(ORIGINAL);
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(statSync(join(backupsRoot(DATA), out.batch ?? '')).mode & 0o777).toBe(0o700);
    const index = JSON.parse(
      readFileSync(join(backupsRoot(DATA), out.batch ?? '', 'index.json'), 'utf8'),
    );
    expect(index[0]).toMatchObject({
      apply: entry?.id,
      suggestion: id,
      original: realpathSync(GLOBAL),
    });
    // The Inbox line, with Undo reachable from the Improvements page.
    const note = db.select().from(t.notifications).all()[0];
    expect(note?.kind).toBe('improve-applied');
    expect(note?.title).toBe('Applied 1 change: 1 global');
  });

  test('a replacement puts the approved text in place of the drafted lines, word for word', async () => {
    const text = '- Lint the changed files only, never the whole repository.';
    const id = approved({ replaces: '- Lint changed files only.', sectionHash: hashed() }, text);
    const out = await applyChanges(ctx, [id], []);
    expect(out.results[0]?.outcome).toBe('applied');
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL.replace('- Lint changed files only.', text));
  });

  test('the atomic write keeps the file’s mode and leaves no temporary file', async () => {
    chmodSync(GLOBAL, 0o640);
    const id = approved({ sectionHash: hashed() });
    expect((await applyChanges(ctx, [id], [])).results[0]?.outcome).toBe('applied');
    expect(statSync(GLOBAL).mode & 0o777).toBe(0o640);
    expect(readdirSync(CLAUDE).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  test('a moved or changed target is refused, and nothing is written', async () => {
    const changed = approved({ sectionHash: hashed() });
    writeFileSync(GLOBAL, ORIGINAL.replace('- Never run the whole suite.', '- Never run it all.'));
    const before = readFileSync(GLOBAL, 'utf8');
    const out = await applyChanges(ctx, [changed], []);
    expect(out.results[0]).toMatchObject({ outcome: 'refused', why: CHANGED });
    expect(out.batch).toBeNull();
    expect(readFileSync(GLOBAL, 'utf8')).toBe(before);
    expect(getSuggestion(db, changed)?.state).toBe('approved');
    // Without a recorded hash, the replaced lines must still be there exactly.
    const gone = approved({ replaces: '- Lint changed files only, always.' });
    expect((await applyChanges(ctx, [gone], [])).results[0]?.why).toBe(CHANGED);
    // And the heading.
    const moved = approved({ heading: 'Testing' });
    expect((await applyChanges(ctx, [moved], [])).results[0]?.why).toBe(CHANGED);
  });

  test('a change over the global file’s budget is refused; one that does not grow it passes', async () => {
    const filler = `${'- A rule that takes room.\n'.repeat(140)}`;
    writeFileSync(GLOBAL, ORIGINAL.replace('## Style', `${filler}\n## Style`));
    const grows = approved({ heading: null });
    const out = await applyChanges(ctx, [grows], []);
    expect(out.results[0]?.outcome).toBe('refused');
    expect(out.results[0]?.why).toContain('over their budget of 150');
    const cut = approved(
      { heading: null, replaces: '- A rule that takes room.\n- A rule that takes room.' },
      '- One rule.',
    );
    // The same line twice: found more than once, so the cut is refused as changed.
    expect((await applyChanges(ctx, [cut], [])).results[0]?.why).toBe(CHANGED);
    expect(overBudget('global', 'x'.repeat(19_990), 'x'.repeat(20_010))).toContain(
      '20,010 characters, over their budget of 20,000',
    );
    expect(overBudget('global', 'x'.repeat(21_000), 'x'.repeat(20_500))).toBeNull();
  });

  test('a change touching Vitrine’s block is refused, whatever it replaces or adds', async () => {
    const inside = approved(
      { heading: null, replaces: '- Show the work instead of describing it.' },
      '- Describe it.',
    );
    expect((await applyChanges(ctx, [inside], [])).results[0]?.why).toBe(BLOCK_TOUCHED);
    const marker = approved({}, '<!-- vitrine:end -->');
    expect((await applyChanges(ctx, [marker], [])).results[0]?.why).toBe(BLOCK_TOUCHED);
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL);
  });

  test('another tool’s marked block comes out byte-identical, or nothing is written', async () => {
    const other = '<!-- other:start -->\n- Managed by another tool.\n<!-- other:end -->';
    const withOther = ORIGINAL.replace('- Be concise.\n', `- Be concise.\n\n${other}\n`);
    writeFileSync(GLOBAL, withOther);
    const inside = approved({ heading: null, replaces: '- Managed by another tool.' }, '- Mine.');
    expect((await applyChanges(ctx, [inside], [])).results[0]?.why).toBe(BLOCK_TOUCHED);
    expect(readFileSync(GLOBAL, 'utf8')).toBe(withOther);
    const added = approved({ heading: 'Style' }, '- Lead with the answer.');
    expect((await applyChanges(ctx, [added], [])).results[0]?.outcome).toBe('applied');
    expect(readFileSync(GLOBAL, 'utf8')).toContain(
      `- Be concise.\n- Lead with the answer.\n\n${other}\n\n${VITRINE_BLOCK}\n`,
    );
  });

  test('no backup, no write: a refusal, and the file and the section stay as they were', async () => {
    db.insert(t.projects)
      .values({ id: 'p-nobak', name: 'nobak', createdAt: 1, updatedAt: 1 })
      .onConflictDoNothing()
      .run();
    if (!listSections(db, 'p-nobak').some((s) => s.title === 'Rules')) {
      addSection(db, 'p-nobak', { title: 'Rules', instructions: '- Keep it short.\n' });
    }
    const id = approved({ sectionHash: hashed() });
    const sec = approved(
      { target: 'section:Rules', projectId: 'p-nobak', heading: null },
      '- Say why.',
    );
    // The backups' folder cannot be made: a file stands in its place.
    mkdirSync(join(DATA, 'improvements'), { recursive: true });
    writeFileSync(backupsRoot(DATA), 'not a folder\n');
    const out = await applyChanges(ctx, [id, sec], []);
    expect(out.results.map((r) => [r.outcome, r.why])).toEqual([
      ['refused', NO_BACKUP],
      ['refused', NO_BACKUP],
    ]);
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL);
    expect(listSections(db, 'p-nobak').find((s) => s.title === 'Rules')?.instructions).toBe(
      '- Keep it short.\n',
    );
    expect(getSuggestion(db, id)?.state).toBe('approved');
    expect(db.select().from(t.improveApplies).all()).toEqual([]);
    rmSync(backupsRoot(DATA), { force: true });
  });

  test('a change that weakens a rule needs the owner’s tick', async () => {
    const id = approved(
      { replaces: '- Never run the whole suite.' },
      '- Run the suite when unsure.',
    );
    expect((await applyChanges(ctx, [id], [])).results[0]?.why).toBe(TICK_NEEDED);
    expect((await applyChanges(ctx, [id], [id])).results[0]?.outcome).toBe('applied');
    expect(db.select().from(t.improveApplies).get()?.agreed).toBe(true);
  });

  test('a path escape and a link escape are refused', async () => {
    const outside = join(root, 'elsewhere.md');
    writeFileSync(outside, ORIGINAL);
    rmSync(GLOBAL);
    symlinkSync(outside, GLOBAL);
    const linked = approved({});
    expect((await applyChanges(ctx, [linked], [])).results[0]).toMatchObject({
      outcome: 'refused',
      why: ESCAPE,
    });
    expect(readFileSync(outside, 'utf8')).toBe(ORIGINAL);
    rmSync(GLOBAL);
    // A skill's folder linked out of Claude's skills folder, and a name with a parent part.
    mkdirSync(join(root, 'repo-skill'), { recursive: true });
    writeFileSync(join(root, 'repo-skill', 'SKILL.md'), '---\nname: x\n---\nBody.\n');
    mkdirSync(join(CLAUDE, 'skills'), { recursive: true });
    symlinkSync(join(root, 'repo-skill'), join(CLAUDE, 'skills', 'linked'));
    const skill = approved({ target: 'skill:linked', heading: null });
    expect((await applyChanges(ctx, [skill], [])).results[0]?.why).toBe(ESCAPE);
    const parent = approved({ target: 'skill:../repo-skill', heading: null });
    expect((await applyChanges(ctx, [parent], [])).results[0]?.outcome).toBe('refused');
    expect(readFileSync(join(root, 'repo-skill', 'SKILL.md'), 'utf8')).toBe(
      '---\nname: x\n---\nBody.\n',
    );
  });

  test('a personal skill’s body is written; its frontmatter never', async () => {
    const dir = join(CLAUDE, 'skills', 'review');
    mkdirSync(dir, { recursive: true });
    const body =
      '---\nname: review\ndescription: Reviews a diff.\n---\n\n## Steps\n\n- Read the diff.\n';
    writeFileSync(join(dir, 'SKILL.md'), body);
    const ok = approved({ target: 'skill:review', heading: 'Steps' }, '- Name the file and line.');
    expect((await applyChanges(ctx, [ok], [])).results[0]?.outcome).toBe('applied');
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toContain(
      '- Read the diff.\n- Name the file and line.\n',
    );
    const desc = approved(
      { target: 'skill:review', heading: null, replaces: 'description: Reviews a diff.' },
      'description: Reviews.',
    );
    expect((await applyChanges(ctx, [desc], [])).results[0]?.why).toBe(BLOCK_TOUCHED);
  });

  test('a project section is changed through the project page’s own check', async () => {
    db.insert(t.projects)
      .values({ id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 })
      .onConflictDoNothing()
      .run();
    if (!listSections(db, 'p-shop').some((s) => s.title === 'Decisions')) {
      addSection(db, 'p-shop', { title: 'Decisions', instructions: '- Record each decision.\n' });
    }
    const id = approved(
      { target: 'section:Decisions', projectId: 'p-shop', heading: null },
      '- Say why.',
    );
    const out = await applyChanges(ctx, [id], []);
    expect(out.results[0]?.outcome).toBe('applied');
    const now = listSections(db, 'p-shop').find((s) => s.title === 'Decisions');
    expect(now?.instructions).toBe('- Record each decision.\n- Say why.\n');
    const entry = out.results[0]?.entry;
    expect(entry && 'entry' in undoApply(ctx, entry.id)).toBe(true);
    expect(listSections(db, 'p-shop').find((s) => s.title === 'Decisions')?.instructions).toBe(
      '- Record each decision.\n',
    );
  });
});

describe('what is not written', () => {
  test('a repository’s file becomes a start card, and nothing is written', async () => {
    db.insert(t.projects)
      .values({ id: 'p-shop', name: 'shop', createdAt: 1, updatedAt: 1 })
      .onConflictDoNothing()
      .run();
    db.insert(t.projectRoots)
      .values({ host: HOST, path: SHOP, projectId: 'p-shop', worktree: false, createdAt: 1 })
      .onConflictDoNothing()
      .run();
    writeFileSync(join(SHOP, 'CLAUDE.md'), '# Shop\n\n## Tests\n\n- Use the stub.\n');
    writeFileSync(join(SHOP, 'CLAUDE.local.md'), '# Local\n\n## Tests\n\n- Port 4000.\n');
    const tracked = approved({ target: 'project', projectId: 'p-shop' }, '- Seed the store first.');
    const out = await applyChanges(ctx, [tracked], []);
    expect(out.results[0]).toMatchObject({
      outcome: 'card',
      card: { folder: SHOP, projectId: 'p-shop' },
    });
    expect(out.results[0]?.card?.prompt).toContain("through this repository's usual pull request");
    expect(out.results[0]?.card?.prompt).toContain('~~~\n- Seed the store first.\n~~~');
    expect(readFileSync(join(SHOP, 'CLAUDE.md'), 'utf8')).toBe(
      '# Shop\n\n## Tests\n\n- Use the stub.\n',
    );
    // CLAUDE.local.md is written while untracked; tracked, it is a card too.
    const local = approved({ target: 'local', projectId: 'p-shop' }, '- Port 4001.');
    const asCard = await applyChanges({ ...ctx, tracked: async () => true }, [local], []);
    expect(asCard.results[0]?.outcome).toBe('card');
    expect(readFileSync(join(SHOP, 'CLAUDE.local.md'), 'utf8')).toBe(
      '# Local\n\n## Tests\n\n- Port 4000.\n',
    );
    expect((await applyChanges(ctx, [local], [])).results[0]?.outcome).toBe('applied');
    expect(getSuggestion(db, tracked)?.state).toBe('approved');
  });

  test('the never-written list, one entry kind at a time', async () => {
    const copy = async (target: string) =>
      (await applyChanges(ctx, [approved({ target, heading: null })], [])).results[0];
    // settings.json and Vitrine's settings: a setting is copied, never written.
    expect(await copy('setting:improveRunUsd')).toMatchObject({
      outcome: 'copy',
      why: COPY_SETTING,
    });
    // Hooks and permission rules.
    expect(await copy('hook')).toMatchObject({ outcome: 'copy', why: COPY_NEVER });
    expect(await copy('permission')).toMatchObject({ outcome: 'copy', why: COPY_NEVER });
    // Claude Code's auto memory.
    expect(await copy('memory')).toMatchObject({ outcome: 'copy', why: COPY_MEMORY });
    // The reviewer's prompt and Vitrine's block: a Vitrine change, as a card.
    expect((await copy('vitrine'))?.outcome).toBe('card');
    // By path, whatever leads there: settings files, managed policy, hooks, .git, secrets,
    // Vitrine's data, auto memory, any other file.
    const never = (p: string) => neverWritten(ctx, p);
    expect(never(join(CLAUDE, 'settings.json'))).toContain('settings files');
    expect(never('/Library/Application Support/ClaudeCode/managed-settings.json')).toContain(
      'settings files',
    );
    expect(never(join(CLAUDE, 'hooks', 'CLAUDE.md'))).toContain('hooks');
    expect(never(join(SHOP, '.git', 'CLAUDE.md'))).toContain('.git');
    expect(never(join(CLAUDE, '.credentials.json'))).toContain('secret');
    expect(never(join(DATA, 'projects', 'shop', 'CLAUDE.md'))).toContain("Vitrine's own data");
    expect(never(join(CLAUDE, 'projects', 'x', 'memory', 'CLAUDE.md'))).toContain('auto memory');
    expect(never(join(CLAUDE, 'notes.md'))).toContain('only instructions files');
    expect(never(GLOBAL)).toBeNull();
    // A link inside the allowed folder to a file on the list is refused too.
    rmSync(GLOBAL);
    writeFileSync(join(CLAUDE, 'settings.json'), '{}\n');
    symlinkSync(join(CLAUDE, 'settings.json'), GLOBAL);
    const linked = await applyChanges(ctx, [approved({ heading: null })], []);
    expect(linked.results[0]?.why).toContain('settings files');
    expect(readFileSync(join(CLAUDE, 'settings.json'), 'utf8')).toBe('{}\n');
    rmSync(GLOBAL);
  });

  test('with improveApply off, applying is refused and nothing is written', async () => {
    setSettings(db, { improveApply: false });
    const id = approved({});
    const reviewer = new Reviewer({
      db,
      claudeDir: CLAUDE,
      home: DATA,
      tracked: async () => false,
    });
    expect(await reviewer.apply([id], [])).toEqual({ error: APPLY_OFF, status: 403 });
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL);
    expect(reviewer.status().apply).toBe(false);
    // Only an approved change is applied.
    setSettings(db, { improveApply: true });
    decideChange(db, id, { decision: 'later' }, clock);
    const again = await reviewer.apply([id], []);
    expect('results' in again ? again.results[0]?.why : again.error).toContain(
      'only an approved change',
    );
  });
});

describe('Undo', () => {
  test('restores the backup while the file has the hash the apply left', async () => {
    const id = approved({ sectionHash: hashed() });
    const out = await applyChanges(ctx, [id], []);
    const entry = out.results[0]?.entry;
    const undone = undoApply(ctx, entry?.id ?? '');
    expect(undone).toMatchObject({ entry: { undoneHow: 'restored' } });
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL);
    expect(getSuggestion(db, id)?.state).toBe('approved');
    expect(undoApply(ctx, entry?.id ?? '')).toMatchObject({ status: 409 });
  });

  test('the file changed since: only the added lines come out, shown first, written on confirm', async () => {
    const id = approved({ sectionHash: hashed() });
    const entry = (await applyChanges(ctx, [id], [])).results[0]?.entry;
    const edited = `${readFileSync(GLOBAL, 'utf8')}\n## Mine\n\n- Added by hand.\n`;
    writeFileSync(GLOBAL, edited);
    const preview = undoApply(ctx, entry?.id ?? '');
    if (!('preview' in preview)) throw new Error('no preview');
    expect(preview.preview).not.toContain('- Run one test file at a time.');
    expect(preview.preview).toContain('- Added by hand.');
    expect(readFileSync(GLOBAL, 'utf8')).toBe(edited);
    expect(undoApply(ctx, entry?.id ?? '', 'not-the-base')).toHaveProperty('preview');
    expect(undoApply(ctx, entry?.id ?? '', preview.base)).toMatchObject({
      entry: { undoneHow: 'removed' },
    });
    expect(readFileSync(GLOBAL, 'utf8')).toBe(`${ORIGINAL}\n## Mine\n\n- Added by hand.\n`);
  });

  test('refuses when the added lines are gone, and offers the backup’s text', async () => {
    const id = approved({ sectionHash: hashed() });
    const entry = (await applyChanges(ctx, [id], [])).results[0]?.entry;
    writeFileSync(
      GLOBAL,
      readFileSync(GLOBAL, 'utf8').replace('- Run one test file at a time.', '- Run one file.'),
    );
    const refused = undoApply(ctx, entry?.id ?? '');
    expect(refused).toMatchObject({ status: 409, backupText: ORIGINAL });
    expect(readFileSync(GLOBAL, 'utf8')).toContain('- Run one file.');
  });

  test('a whole Apply undone newest first, back to the file before it', async () => {
    const a = approved({ sectionHash: hashed() });
    const b = approved({ heading: 'Style' }, '- Lead with the answer.');
    const out = await applyChanges(ctx, [a, b], []);
    expect(out.results.map((r) => r.outcome)).toEqual(['applied', 'applied']);
    expect(db.select().from(t.notifications).all()[0]?.title).toBe('Applied 2 changes: 2 global');
    const undone = undoBatch(ctx, out.batch ?? '');
    expect(undone.results.every((r) => r.undone)).toBe(true);
    expect(readFileSync(GLOBAL, 'utf8')).toBe(ORIGINAL);
  });
});

describe('the backups', () => {
  test('pruned by count and by age; the records lose their place', () => {
    const rootDir = backupsRoot(DATA);
    const now = Date.now();
    for (let i = 0; i < 23; i++) {
      const name = `ab-${i.toString(16).padStart(8, '0')}`;
      mkdirSync(join(rootDir, name), { recursive: true });
      const at = (now - i * 3_600_000) / 1000;
      utimesSync(join(rootDir, name), at, at);
    }
    const old = 'ab-0000000a';
    utimesSync(
      join(rootDir, old),
      (now - 100 * 86_400_000) / 1000,
      (now - 100 * 86_400_000) / 1000,
    );
    db.insert(t.improveApplies)
      .values({
        id: 'ia-00000001',
        batch: old,
        suggestionId: 'sg-00000001',
        kind: 'global',
        target: 'Global instructions',
        beforeHash: 'a',
        afterHash: 'b',
        backup: `improvements/backups/${old}/x`,
        added: 'x',
        appliedAt: now,
      })
      .run();
    const gone = pruneBackups(db, now, DATA);
    expect(gone).toContain(old);
    expect(gone).toHaveLength(3);
    expect(readdirSync(rootDir)).toHaveLength(20);
    expect(existsSync(join(rootDir, 'ab-00000000'))).toBe(true);
    expect(getApply(db, 'ia-00000001')?.backup).toBeNull();
  });
});

describe('the text rules', () => {
  test('marked blocks: Vitrine’s, any tool’s pair, BEGIN/END and a frontmatter', () => {
    const text =
      '---\nname: x\n---\nA\n<!-- other:start -->\nB\n<!-- other:end -->\n<!-- BEGIN tool -->\nC\n<!-- END tool -->\n';
    expect(markedBlocks(text)).toHaveLength(3);
    expect(blocksKept(text, `${text}D\n`)).toBe(true);
    expect(blocksKept(text, text.replace('B', 'b'))).toBe(false);
  });

  test('placing: unique replaced lines only; an addition joins a list without a blank line', () => {
    expect(placeText('a\na\n', { replaces: 'a', text: 'b' })).toBeNull();
    expect(placeText('## H\n\n- one\n', { heading: 'H', text: '- two' })?.text).toBe(
      '## H\n\n- one\n- two\n',
    );
    expect(placeText('## H\n\nProse.\n', { heading: 'H', text: 'More.' })?.text).toBe(
      '## H\n\nProse.\n\nMore.\n',
    );
    // A marked block opening in the section (its own heading inside) stays below the addition.
    expect(
      placeText('## H\n\n- one\n\n<!-- x:start -->\n## X\n<!-- x:end -->\n', {
        heading: 'H',
        text: '- two',
      })?.text,
    ).toBe('## H\n\n- one\n- two\n\n<!-- x:start -->\n## X\n<!-- x:end -->\n');
    const placed = placeText('## H\n\n- one\n', { heading: 'H', text: '- two' });
    expect(placed && undoText(placed.text, placed.added, placed.removed)).toBe('## H\n\n- one\n');
  });

  test('the tick: a line holding never, must, limit, confirm or ask deleted or rewritten', () => {
    expect(needsTick('- Never push to main.', '- Push to main after review.')).toBe(true);
    expect(needsTick('- Ask before deleting.', '- Ask before deleting.\n- And say why.')).toBe(
      false,
    );
    expect(needsTick(null, '- Anything.')).toBe(false);
  });

  test('the Inbox line names the kinds', () => {
    expect(appliedTitle([{ kind: 'global' }, { kind: 'skill' }, { kind: 'skill' }])).toBe(
      'Applied 3 changes: 1 global, 2 skills',
    );
  });
});

describe('the routes', () => {
  test('applying and Undo answer only the owner’s page on this machine', async () => {
    const app = new Hono();
    improveRoutes(
      app,
      new Reviewer({ db, claudeDir: CLAUDE, home: DATA, tracked: async () => false }),
    );
    const post = (path: string, headers: Record<string, string> = {}) =>
      app.request(`${IMPROVE_PREFIX}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ ids: ['sg-00000001'] }),
      });
    // A command (no Sec-Fetch-Site), and a page whose caller the gate did not find local.
    const callers: Record<string, string>[] = [{}, { 'Sec-Fetch-Site': 'same-origin' }];
    for (const headers of callers) {
      for (const path of ['/apply', '/apply/ia-00000001/undo', '/apply/batch/ab-00000001/undo']) {
        const res = await post(path, headers);
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: APPLY_OWNER_ONLY });
      }
    }
    // The owner's page on this machine: a loopback peer, no proxy header.
    const local = await app.request(
      `${IMPROVE_PREFIX}/apply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
        body: JSON.stringify({ ids: [approved({ sectionHash: hashed() })] }),
      },
      { requestIP: () => ({ address: '127.0.0.1' }) },
    );
    expect(local.status).toBe(200);
    expect(((await local.json()) as ImproveApplyResponse).results[0]?.outcome).toBe('applied');
    // With improveApply off the owner's page is refused as well, and nothing is written.
    setSettings(db, { improveApply: false });
    const before = readFileSync(GLOBAL, 'utf8');
    const off = await app.request(
      `${IMPROVE_PREFIX}/apply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
        body: JSON.stringify({ ids: [approved({ heading: 'Style' }, '- Lead with the answer.')] }),
      },
      { requestIP: () => ({ address: '127.0.0.1' }) },
    );
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({ error: APPLY_OFF });
    expect(readFileSync(GLOBAL, 'utf8')).toBe(before);
    expect(readApply({ ids: [] })).toHaveProperty('error');
    expect(readApply({ ids: ['sg-1'], agree: ['../x'] })).toHaveProperty('error');
    expect(readApply({ ids: ['sg-1'] })).toEqual({ ids: ['sg-1'], agree: [] });
  });
});

// ------------------------------------------------------------------ the apply mode, SDK faked

interface FakeRun {
  prompt: string;
  call: (name: string, args: unknown) => Promise<unknown>;
}
let script: (run: FakeRun) => Promise<void> = async () => {};
const fakeSdk = {
  tool: (name: string, description: string, inputSchema: unknown, handler: unknown) => ({
    name,
    description,
    inputSchema,
    handler,
  }),
  createSdkMcpServer: (o: { name: string; tools: unknown[] }) => ({
    type: 'sdk',
    name: o.name,
    instance: { tools: o.tools },
  }),
  query({
    prompt,
    options,
  }: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: {
      mcpServers: Record<
        string,
        {
          instance: {
            tools: { name: string; handler: (a: unknown, e: unknown) => Promise<unknown> }[];
          };
        }
      >;
    };
  }) {
    const run: FakeRun = {
      prompt: '',
      call: async (name, args) => {
        const found = options.mcpServers[IMPROVE_SERVER]?.instance.tools.find(
          (x) => x.name === name,
        );
        if (!found) throw new Error(`no tool ${name}`);
        return found.handler(args, {});
      },
    };
    const steps = script;
    async function* go() {
      const input = prompt[Symbol.asyncIterator]();
      const first = await input.next();
      run.prompt = first.value?.message.content ?? '';
      yield { type: 'system', subtype: 'init', session_id: 'claude-session-apply' };
      await steps(run);
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '',
        total_cost_usd: 0.12,
        num_turns: 3,
        usage: { input_tokens: 9000, output_tokens: 300 },
        errors: [],
      };
    }
    return Object.assign(go(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;

/** Waits for the apply run the answer left going to close. */
async function applyRunEnded(): Promise<void> {
  const open = () =>
    db
      .select()
      .from(t.improveRuns)
      .all()
      .some((x) => x.mode === 'apply' && x.outcome === 'running');
  for (let i = 0; i < 200 && open(); i++) await Bun.sleep(10);
}

describe('the reviewer’s apply mode', () => {
  const reviewer = () =>
    new Reviewer({
      db,
      sdk: async () => fakeSdk,
      claude: async () => ({ ok: true, path: '/usr/bin/false', version: '2.1.400' }),
      folder: join(root, 'improve'),
      claudeDir: CLAUDE,
      home: DATA,
      now: () => clock,
      tracked: async () => false,
    });

  test('a change whose heading moved is placed where the agent says, word for word', async () => {
    setSettings(db, { improveReviewer: true });
    const id = approved({ sectionHash: hashed() });
    writeFileSync(GLOBAL, ORIGINAL.replace('## Tests', '## Testing'));
    const seen: unknown[] = [];
    script = async (run) => {
      seen.push(run.prompt);
      seen.push(await run.call('get_approved', {}));
      seen.push(await run.call('apply_change', { id, heading: 'Testing' }));
      await run.call('finish', { lines: [`${id}: applied under Testing`] });
    };
    const r = reviewer();
    const out = await r.apply([id], []);
    if (!('results' in out)) throw new Error(out.error);
    expect(out.results[0]?.why).toBe(CHANGED);
    expect(out.refitting).toEqual([id]);
    // The run goes on after the answer: wait for it.
    await applyRunEnded();
    expect(seen[0]).toContain('Apply mode, run ir-');
    expect(seen[0]).toContain(': 1 approved change whose section changed');
    // A tool's answer reaches the agent as the SDK's text content, its JSON inside.
    const answer = seen[2] as { content: { type: string; text: string }[] };
    expect(JSON.parse(answer.content[0]?.text ?? '')).toEqual({ outcome: 'applied', why: null });
    expect(readFileSync(GLOBAL, 'utf8')).toContain(
      '- Lint changed files only.\n- Run one test file at a time.\n\n## Style',
    );
    expect(
      db
        .select()
        .from(t.improveRuns)
        .all()
        .find((x) => x.mode === 'apply')?.outcome,
    ).toBe('done');
  });

  test('a change that no longer fits goes back to the owner with the new fit', async () => {
    setSettings(db, { improveReviewer: true });
    const id = approved(
      { replaces: '- Lint changed files only.', sectionHash: hashed() },
      '- Lint only what changed.',
    );
    writeFileSync(
      GLOBAL,
      ORIGINAL.replace('- Lint changed files only.', '- Lint the changed files.'),
    );
    script = async (run) => {
      await run.call('refit_change', {
        id,
        heading: 'Tests',
        replaces: '- Lint the changed files.',
        text: '- Lint only what changed.',
        why: 'The replaced line was reworded since.',
      });
      await run.call('finish', { lines: [`${id}: refitted`] });
    };
    await reviewer().apply([id], []);
    await applyRunEnded();
    const row = getSuggestion(db, id);
    expect(row?.state).toBe('proposed');
    expect(row?.approvedText).toBeNull();
    expect(JSON.parse(row?.draft ?? '{}').replaces).toBe('- Lint the changed files.');
    expect(readFileSync(GLOBAL, 'utf8')).toContain('- Lint the changed files.');
  });
});
