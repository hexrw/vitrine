// Applying the owner's approved changes (docs/improvements.md, "Applying"), behind the setting
// improveApply: where each change goes (a file the server may write, a project section, a start
// card for a file in a repository, or not here at all), the design's five checks in order, the
// backup and the atomic write, the record, the backups' pruning and the Inbox line; and Undo.
// The server does every write itself, with the approved text word for word; the reviewer's apply
// mode only names where a moved change now fits (apply_change's heading), and the same checks run.
//
// The checks, each refusing with one plain sentence and writing nothing:
//   1. the target is a kind the loop writes and its real path stays inside its allowed folder
//      (links followed), never on the never-written list, and Vitrine's block and any other
//      tool's marked block are the same after the change;
//   2. the section is as it was drafted (its hash), and the replaced lines or the heading are
//      found exactly: otherwise "The file changed since this was drafted.";
//   3. the file stays within its size budget, unless the change does not grow it;
//   4. a change that deletes or rewrites a line holding never, must, limit, confirm or ask carries
//      the owner's tick;
//   5. a backup, then the write: a temporary file beside it renamed over it, its mode kept, only
//      while it still holds what the checks read.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import type { Db } from '../../core/db.ts';
import { gitRead, gitReadEnv } from '../../core/git.ts';
import {
  type ApplyKind,
  ApplyRefusal,
  type ApplyRow,
  appliesOfBatch,
  applyView,
  BLOCK_TOUCHED,
  blocksKept,
  CHANGED,
  getApply,
  hashOf,
  latestApplies,
  MAX_APPLY_BYTES,
  NO_BACKUP,
  needsTick,
  newApplyBatch,
  newApplyId,
  overBudget,
  type Placed,
  placeText,
  pruneBackups,
  readBackup,
  recordApply,
  recordUndo,
  sectionHash,
  shortPath,
  TICK_NEEDED,
  takeBackup,
  undoText,
  writeAtomic,
} from '../../core/improve-apply.ts';
import { raiseQuietly } from '../../core/inbox.ts';
import { rootDir } from '../../core/paths.ts';
import {
  changeSection,
  listSections,
  SectionError,
  versionOf,
} from '../../core/project-sections.ts';
import { runCommand } from '../../core/run.ts';
import { realOrNull, within } from '../../core/skills.ts';
import { draftedText, isChange } from '../../core/suggestion-decide.ts';
import { getSuggestion, parseDraft, type SuggestionRow } from '../../core/suggestions.ts';
import type {
  ImproveApplyResponse,
  ImproveApplyResult,
  ImproveApplyTo,
  ImproveBatchUndoResponse,
  ImproveChange,
  ImproveStartCard,
  SuggestionDraft,
} from '../../shared/types.ts';
import { projectRoot } from './tools.ts';

export interface ApplyContext {
  db: Db;
  /** Claude Code's folder: the global CLAUDE.md and the personal skills. */
  claudeDir: string;
  /** Vitrine's data folder: the backups go in it, and nothing in it is ever a target. */
  home: string;
  now: () => number;
  /** Tells the pages (and the Inbox) that something changed. */
  notify?: () => void;
  /** Whether git tracks a file; `git ls-files` by default (tests hand their own). */
  tracked?: (path: string) => Promise<boolean>;
}

/** Where a change goes. */
export type Where =
  | { how: 'file'; kind: Exclude<ApplyKind, 'section'>; path: string; label: string }
  | { how: 'section'; kind: 'section'; projectId: string; sectionId: string; label: string }
  | {
      how: 'card';
      label: string;
      why: string;
      projectId: string | null;
      folder: string | null;
      /** The file as the new session finds it from its folder. */
      file: string;
    }
  | { how: 'copy'; label: string; why: string }
  | { how: 'refused'; label: string; why: string };

export const COPY_SETTING =
  'A setting is changed by you in Settings; it is not applied here: copy the text.';
export const COPY_NEVER =
  'Settings files, hooks and permission rules are never written by the loop: copy the text.';
export const COPY_MEMORY = 'Memory is never written by the loop: copy the text.';
export const CARD_WHY =
  "A file in a repository changes through that repository's pull request: start the session on this card to apply it.";
export const VITRINE_WHY =
  "Vitrine's own instructions are its instructions.md: a change to them goes through Vitrine's pull request.";
export const ESCAPE =
  'That file leads outside the folder the loop may write (a link or path out of it).';

const NAME = /^[A-Za-z0-9_][\w.-]*$/;

function splitTarget(target: string): { kind: string; name: string | null } {
  const at = target.indexOf(':');
  if (at < 0) return { kind: target.trim(), name: null };
  return { kind: target.slice(0, at).trim(), name: target.slice(at + 1).trim() || null };
}

/** Why the loop never writes this real path, or null (the design's "Never written by the loop"). */
export function neverWritten(
  ctx: Pick<ApplyContext, 'claudeDir' | 'home'>,
  real: string,
): string | null {
  const parts = real.split(sep);
  const name = basename(real);
  if (parts.includes('.git')) return "The loop never writes inside a repository's .git folder.";
  if (/^(managed-)?settings(\.local)?\.json$/i.test(name) || parts.includes('hooks')) {
    return 'The loop never writes settings files, hooks or permission rules.';
  }
  if (/credential|secret|token|password|\.env|\.pem$|\.key$|^id_/i.test(name)) {
    return 'The loop never writes login or secret files.';
  }
  const data = realOrNull(ctx.home) ?? ctx.home;
  if (within(data, real)) return "The loop never writes Vitrine's own data or settings.";
  const memory = join(realOrNull(ctx.claudeDir) ?? ctx.claudeDir, 'projects');
  if (within(memory, real)) return "The loop never writes Claude Code's auto memory.";
  if (!['CLAUDE.md', 'CLAUDE.local.md', 'SKILL.md'].includes(name)) {
    return 'The loop writes only instructions files and personal skills.';
  }
  return null;
}

/** A file inside `root`: its real path, when it exists and stays inside the real root. */
function confined(root: string, rel: string): { path: string } | { why: string } {
  const realRoot = realOrNull(root);
  if (!realRoot) return { why: `${shortPath(root)} is not there.` };
  const real = realOrNull(join(realRoot, rel));
  if (!real) return { why: `There is no ${shortPath(join(root, rel))} to change.` };
  if (!within(realRoot, real)) return { why: ESCAPE };
  return { path: real };
}

const projectLabel = (db: Db, projectId: string | null): string => {
  if (!projectId) return 'its project';
  const row = db.sqlite.query('SELECT name FROM projects WHERE id = ?').get(projectId) as {
    name: string | null;
  } | null;
  return row?.name ?? projectId;
};

/** Where an approved change goes, from its draft; no file is read but for links followed. */
export function whereOf(
  ctx: Pick<ApplyContext, 'db' | 'claudeDir' | 'home'>,
  row: SuggestionRow,
): Where {
  const draft = parseDraft(row.draft);
  const { kind, name } = splitTarget(draft?.target ?? row.target);
  const projectId = draft?.projectId ?? row.projectId ?? null;
  const file = (
    k: Exclude<ApplyKind, 'section'>,
    root: string,
    rel: string,
    label: string,
  ): Where => {
    const c = confined(root, rel);
    if ('why' in c) return { how: 'refused', label, why: c.why };
    const never = neverWritten(ctx, c.path);
    if (never) return { how: 'refused', label, why: never };
    return { how: 'file', kind: k, path: c.path, label };
  };
  const card = (label: string, rel: string, why = CARD_WHY): Where => ({
    how: 'card',
    label,
    why,
    projectId,
    folder: projectId ? projectRoot(ctx.db, projectId) : null,
    file: rel,
  });
  const project = projectLabel(ctx.db, projectId);
  switch (kind) {
    case 'global':
      return file('global', ctx.claudeDir, 'CLAUDE.md', 'Global instructions');
    case 'local': {
      const root = projectId ? projectRoot(ctx.db, projectId) : null;
      const label = `CLAUDE.local.md in ${project}`;
      if (!root)
        return { how: 'refused', label, why: 'Its project has no checkout on this machine.' };
      return file('local', root, 'CLAUDE.local.md', label);
    }
    case 'project':
      return card(`CLAUDE.md in ${project}`, 'CLAUDE.md');
    case 'rules':
      if (!name || !NAME.test(name)) {
        return { how: 'refused', label: 'A rules file', why: 'The draft names no rules file.' };
      }
      return card(`.claude/rules/${name} in ${project}`, `.claude/rules/${name}`);
    case 'skill': {
      const label = `Skill: ${name ?? '?'}`;
      if (!name || !NAME.test(name)) {
        return { how: 'refused', label, why: 'The draft names no skill.' };
      }
      const skills = join(ctx.claudeDir, 'skills');
      if (existsSync(join(skills, name))) return file('skill', skills, `${name}/SKILL.md`, label);
      const root = projectId ? projectRoot(ctx.db, projectId) : null;
      if (root && existsSync(join(root, '.claude', 'skills', name, 'SKILL.md'))) {
        return card(`${label} in ${project}`, `.claude/skills/${name}/SKILL.md`);
      }
      return { how: 'refused', label, why: `There is no skill ${name} to change.` };
    }
    case 'section': {
      const title = (name ?? row.scope ?? '').trim();
      const label = `Section: ${title} in ${project}`;
      if (!projectId || !title) {
        return { how: 'refused', label, why: 'The draft names no project or section.' };
      }
      const found = listSections(ctx.db, projectId).find(
        (s) => s.title.toLowerCase() === title.toLowerCase(),
      );
      if (!found) return { how: 'refused', label, why: `${project} has no section ${title}.` };
      return { how: 'section', kind: 'section', projectId, sectionId: found.id, label };
    }
    case 'vitrine': {
      const root = rootDir();
      return {
        how: 'card',
        label: "Vitrine's own instructions (instructions.md)",
        why: VITRINE_WHY,
        projectId: null,
        folder: existsSync(join(root, '.git')) ? root : null,
        file: 'instructions.md',
      };
    }
    case 'setting':
      return { how: 'copy', label: `Setting: ${name ?? '?'}`, why: COPY_SETTING };
    case 'hook':
    case 'permission':
      return {
        how: 'copy',
        label: kind === 'hook' ? 'A hook' : 'A permission rule',
        why: COPY_NEVER,
      };
    case 'memory':
      return { how: 'copy', label: 'Memory', why: COPY_MEMORY };
    default:
      return { how: 'refused', label: kind, why: 'The loop does not write that kind of target.' };
  }
}

/** Whether git tracks the file: `git ls-files --error-unmatch`, only below a `.git`. */
export async function gitTracked(path: string): Promise<boolean> {
  let dir = dirname(path);
  for (;;) {
    if (existsSync(join(dir, '.git'))) break;
    const up = dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
  try {
    const ran = await runCommand(gitRead(['ls-files', '--error-unmatch', '--', basename(path)]), {
      cwd: dirname(path),
      env: gitReadEnv(),
      timeoutMs: 5000,
    });
    // 1: not tracked. Anything else (tracked, no git, the deadline) counts as tracked: never written.
    return ran.code !== 1;
  } catch {
    return true;
  }
}

/** The folder holding the `.git` above a path. */
function repoOf(path: string): string | null {
  let dir = dirname(path);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** The start card's prompt: the exact change, applied through the repository's pull request. */
export function cardPrompt(file: string, draft: SuggestionDraft, text: string): string {
  const fence = (s: string) => `~~~\n${s.replace(/\s+$/, '')}\n~~~`;
  const where = draft.heading ? ` under the heading "${draft.heading.replace(/^#+\s*/, '')}"` : '';
  return [
    `Apply exactly this change to ${file} through this repository's usual pull request, and nothing else. The owner approved it word for word: do not reword it.`,
    draft.replaces
      ? `In ${file}${where}, replace these lines:\n${fence(draft.replaces)}\nwith:\n${fence(text)}`
      : `In ${file}${where}, add these lines:\n${fence(text)}`,
  ].join('\n\n');
}

/** What a change's card shows of where Apply would write. */
export function applyToOf(
  ctx: Pick<ApplyContext, 'db' | 'claudeDir' | 'home'>,
  row: SuggestionRow,
): ImproveApplyTo {
  const where = whereOf(ctx, row);
  const draft = parseDraft(row.draft);
  const text = row.approvedText ?? draftedText(row);
  return {
    how: where.how,
    label: where.label,
    path: where.how === 'file' ? shortPath(where.path) : null,
    why: 'why' in where ? where.why : null,
    tick: needsTick(draft?.replaces ?? null, text),
  };
}

/** The extra fields of a batch's change card: where Apply would write and its latest apply. */
export function changeExtra(
  ctx: Pick<ApplyContext, 'db' | 'claudeDir' | 'home'>,
): (lead: SuggestionRow) => Partial<ImproveChange> {
  return (lead) => {
    const latest = latestApplies(ctx.db, [lead.id]).get(lead.id);
    return {
      ...(latest ? { applied: applyView(latest) } : {}),
      ...(lead.state === 'approved' || lead.state === 'applied'
        ? { applyTo: applyToOf(ctx, lead) }
        : {}),
    };
  };
}

// ------------------------------------------------------------------ applying

/** Checks 1 (the blocks), 2, 3 and 4 on the text as it is now; the placed text, or a refusal. */
function checked(
  kind: ApplyKind,
  before: string,
  draft: SuggestionDraft,
  text: string,
  agreed: boolean,
  fit?: { heading: string | null },
): Placed {
  // 2: the section as drafted. A fit (the reviewer's apply mode) names where it moved; the
  // replaced lines must still be found word for word, and the approved text is placed unchanged.
  if (!fit && draft.sectionHash && sectionHash(before, draft.heading) !== draft.sectionHash) {
    throw new ApplyRefusal(CHANGED);
  }
  const placed = placeText(before, {
    heading: fit ? fit.heading : draft.heading,
    replaces: draft.replaces,
    text,
  });
  if (!placed) throw new ApplyRefusal(CHANGED);
  // 1: Vitrine's block, other tools' marked blocks and a skill's frontmatter stay as they are.
  if (!blocksKept(before, placed.text)) throw new ApplyRefusal(BLOCK_TOUCHED);
  // 3: the budget.
  const over = overBudget(kind, before, placed.text);
  if (over) throw new ApplyRefusal(over);
  // 4: the owner's tick.
  if (needsTick(draft.replaces, text) && !agreed) throw new ApplyRefusal(TICK_NEEDED);
  return placed;
}

/** 5: the backup before the write; when it cannot be taken, a refusal and nothing written. */
function backedUp(entry: Parameters<typeof takeBackup>[0], home: string): string {
  try {
    return takeBackup(entry, home);
  } catch {
    throw new ApplyRefusal(NO_BACKUP);
  }
}

interface One {
  batch: string;
  row: SuggestionRow;
  draft: SuggestionDraft;
  text: string;
  agreed: boolean;
  fit?: { heading: string | null };
}

function writeFile(ctx: ApplyContext, o: One, where: Extract<Where, { how: 'file' }>): ApplyRow {
  const st = statSync(where.path);
  if (!st.isFile()) throw new ApplyRefusal('The target is not a file.');
  if (st.size > MAX_APPLY_BYTES) throw new ApplyRefusal('The file is too large to change here.');
  const before = readFileSync(where.path, 'utf8');
  const placed = checked(where.kind, before, o.draft, o.text, o.agreed, o.fit);
  // 5: the backup, then the write.
  const id = newApplyId();
  const now = ctx.now();
  const backup = backedUp(
    {
      batch: o.batch,
      apply: id,
      suggestion: o.row.id,
      original: where.path,
      text: before,
      at: now,
    },
    ctx.home,
  );
  writeAtomic(where.path, placed.text, before);
  return recordApply(ctx.db, {
    id,
    batch: o.batch,
    suggestionId: o.row.id,
    runId: o.row.batchId,
    kind: where.kind,
    target: where.label,
    path: where.path,
    projectId: o.draft.projectId ?? o.row.projectId,
    sectionId: null,
    beforeHash: hashOf(before),
    afterHash: hashOf(placed.text),
    backup,
    added: placed.added,
    removed: placed.removed,
    agreed: o.agreed,
    appliedAt: now,
  });
}

function writeSection(
  ctx: ApplyContext,
  o: One,
  where: Extract<Where, { how: 'section' }>,
): ApplyRow {
  const section = listSections(ctx.db, where.projectId).find((s) => s.id === where.sectionId);
  if (!section) throw new ApplyRefusal('The section is gone.');
  const before = section.instructions;
  const placed = checked('section', before, o.draft, o.text, o.agreed, o.fit);
  const id = newApplyId();
  const now = ctx.now();
  const backup = backedUp(
    {
      batch: o.batch,
      apply: id,
      suggestion: o.row.id,
      original: `section-${section.title}.md`,
      text: before,
      at: now,
    },
    ctx.home,
  );
  // The project page's own change: its version check and its limit on the instructions.
  changeSection(ctx.db, where.projectId, section.id, {
    instructions: placed.text,
    base: versionOf(before),
  });
  return recordApply(ctx.db, {
    id,
    batch: o.batch,
    suggestionId: o.row.id,
    runId: o.row.batchId,
    kind: 'section',
    target: where.label,
    path: null,
    projectId: where.projectId,
    sectionId: section.id,
    beforeHash: hashOf(before),
    afterHash: hashOf(placed.text),
    backup,
    added: placed.added,
    removed: placed.removed,
    agreed: o.agreed,
    appliedAt: now,
  });
}

/**
 * One approved change through the checks and, when they pass, written. `fit` is the reviewer's
 * apply mode naming the heading a moved change now goes under.
 */
export async function applyOne(
  ctx: ApplyContext,
  id: string,
  batch: string,
  agreed: boolean,
  fit?: { heading: string | null },
): Promise<ImproveApplyResult> {
  const refuse = (why: string): ImproveApplyResult => ({
    suggestionId: id,
    outcome: 'refused',
    why,
  });
  const row = getSuggestion(ctx.db, id);
  if (!row) return refuse(`There is no change ${id}.`);
  if (!isChange(row) || row.state !== 'approved' || row.approvedText === null) {
    return refuse(`${id} is ${row.state}: only an approved change is applied.`);
  }
  const draft = parseDraft(row.draft);
  if (!draft) return refuse('It carries no drafted change to place.');
  const text = row.approvedText;
  let where = whereOf(ctx, row);
  if (where.how === 'file' && (await (ctx.tracked ?? gitTracked)(where.path))) {
    const repo = repoOf(where.path);
    where = {
      how: 'card',
      label: where.label,
      why: CARD_WHY,
      projectId: draft.projectId ?? row.projectId ?? null,
      folder: repo,
      file: repo ? where.path.slice(repo.length + 1) : basename(where.path),
    };
  }
  if (where.how === 'card') {
    const card: ImproveStartCard = {
      projectId: where.projectId,
      folder: where.folder,
      label: where.label,
      prompt: cardPrompt(where.file, draft, text),
    };
    return { suggestionId: id, outcome: 'card', why: where.why, card };
  }
  if (where.how === 'copy') return { suggestionId: id, outcome: 'copy', why: where.why };
  if (where.how === 'refused') return refuse(where.why);
  try {
    const o: One = { batch, row, draft, text, agreed, ...(fit ? { fit } : {}) };
    const saved = where.how === 'file' ? writeFile(ctx, o, where) : writeSection(ctx, o, where);
    return { suggestionId: id, outcome: 'applied', entry: applyView(saved) };
  } catch (error) {
    if (error instanceof ApplyRefusal || error instanceof SectionError)
      return refuse(error.message);
    throw error;
  }
}

const KIND_WORDS: Record<string, [string, string]> = {
  global: ['global', 'global'],
  local: ['CLAUDE.local.md', 'CLAUDE.local.md'],
  skill: ['skill', 'skills'],
  section: ['section', 'sections'],
};

/** The Inbox line: "Applied 3 changes: 2 global, 1 skill", with Undo on the page. */
export function appliedTitle(rows: readonly Pick<ApplyRow, 'kind'>[]): string {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.kind, (by.get(r.kind) ?? 0) + 1);
  const parts = [...by].map(([kind, count]) => {
    const [one, many] = KIND_WORDS[kind] ?? [kind, kind];
    return `${count} ${count === 1 ? one : many}`;
  });
  return `Applied ${rows.length} change${rows.length === 1 ? '' : 's'}: ${parts.join(', ')}`;
}

/** Applies the changes in order; the Apply's batch when one was written, and each one's result. */
export async function applyChanges(
  ctx: ApplyContext,
  ids: readonly string[],
  agree: readonly string[],
): Promise<ImproveApplyResponse> {
  const batch = newApplyBatch();
  const results: ImproveApplyResult[] = [];
  for (const id of [...new Set(ids)]) {
    results.push(await applyOne(ctx, id, batch, agree.includes(id)));
  }
  return finishBatch(ctx, batch, results);
}

/** After an Apply: the backups pruned, the Inbox line, the pages told. */
export function finishBatch(
  ctx: ApplyContext,
  batch: string,
  results: ImproveApplyResult[],
): ImproveApplyResponse {
  const applied = appliesOfBatch(ctx.db, batch);
  if (applied.length > 0) {
    pruneBackups(ctx.db, ctx.now(), ctx.home);
    raiseQuietly(
      ctx.db,
      {
        kind: 'improve-applied',
        title: appliedTitle(applied),
        body: 'New sessions read them from now on; running sessions keep what they read. Undo is on the Improvements page, under Batches.',
        about: { type: 'page', id: 'improvements' },
        key: `improve-applied-${batch}`,
      },
      { now: ctx.now() },
    );
  }
  if (results.length > 0) ctx.notify?.();
  return { batch: applied.length > 0 ? batch : null, results };
}

// ------------------------------------------------------------------ Undo

export type UndoResult =
  | { entry: ReturnType<typeof applyView> }
  | { preview: string; base: string }
  | { error: string; status: 404 | 409; backupText?: string | null };

interface Current {
  text: string;
  write: (next: string, expect: string) => void;
}

/** The applied file or section as it is now, checked again as a target; or why it cannot be. */
function currentOf(ctx: ApplyContext, rec: ApplyRow): Current | { error: string } {
  if (rec.kind === 'section') {
    const projectId = rec.projectId ?? '';
    const section = listSections(ctx.db, projectId).find((s) => s.id === rec.sectionId);
    if (!section) return { error: 'The section is gone.' };
    return {
      text: section.instructions,
      write: (next, expect) => {
        changeSection(ctx.db, projectId, section.id, {
          instructions: next,
          base: versionOf(expect),
        });
      },
    };
  }
  const path = rec.path ?? '';
  // The same file, not a link put in its place since, and still a file the loop may write.
  if (realOrNull(path) !== path) return { error: ESCAPE };
  const never = neverWritten(ctx, path);
  if (never) return { error: never };
  try {
    return {
      text: readFileSync(path, 'utf8'),
      write: (next, expect) => writeAtomic(path, next, expect),
    };
  } catch {
    return { error: 'The file is gone.' };
  }
}

export const UNDO_GONE =
  'The file changed since this was applied, and the added lines are no longer there as they were: nothing was written. Copy the backup to put it back by hand.';

/**
 * Undo of one apply: the backup put back while the file still has the hash the apply left;
 * otherwise only the added lines taken out (the replaced ones put back), shown first as a preview
 * and written only when `confirm` is the preview's base. Nothing newer is overwritten silently.
 */
export function undoApply(ctx: ApplyContext, id: string, confirm?: string | null): UndoResult {
  const rec = getApply(ctx.db, id);
  if (!rec) return { error: `There is no applied change ${id}.`, status: 404 };
  if (rec.undoneAt !== null) return { error: 'This change was undone already.', status: 409 };
  const backupText = readBackup(rec.backup, ctx.home);
  const current = currentOf(ctx, rec);
  if ('error' in current) return { error: current.error, status: 409, backupText };
  const now = hashOf(current.text);
  try {
    if (now === rec.afterHash && backupText !== null && hashOf(backupText) === rec.beforeHash) {
      current.write(backupText, current.text);
      ctx.notify?.();
      return { entry: applyView(recordUndo(ctx.db, id, 'restored', ctx.now())) };
    }
    const taken = undoText(current.text, rec.added, rec.removed);
    if (taken === null) return { error: UNDO_GONE, status: 409, backupText };
    if (now !== rec.afterHash && confirm !== now) return { preview: taken, base: now };
    current.write(taken, current.text);
    ctx.notify?.();
    return { entry: applyView(recordUndo(ctx.db, id, 'removed', ctx.now())) };
  } catch (error) {
    if (error instanceof ApplyRefusal || error instanceof SectionError) {
      return { error: error.message, status: 409, backupText };
    }
    throw error;
  }
}

/**
 * Undo of a whole Apply, newest first. One whose file changed since is left for its own card,
 * where the result is shown before it is written.
 */
export function undoBatch(ctx: ApplyContext, batch: string): ImproveBatchUndoResponse {
  const rows = appliesOfBatch(ctx.db, batch)
    .filter((r) => r.undoneAt === null)
    .reverse();
  return {
    results: rows.map((r) => {
      const done = undoApply(ctx, r.id);
      if ('entry' in done) return { id: r.id, undone: true };
      return {
        id: r.id,
        undone: false,
        why:
          'preview' in done
            ? 'The file changed since: undo this one on its own card, to see the result first.'
            : done.error,
      };
    }),
  };
}
