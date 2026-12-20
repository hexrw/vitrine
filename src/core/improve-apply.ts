// Applying the owner's approved changes (docs/improvements.md, "Applying"): the text checks the
// server makes before any byte is written, placing the approved text where the reviewer drafted
// it, the atomic write that keeps the file's mode, the backup taken before it, the record of each
// apply (improve_applies) and Undo's text. Which files may be written at all, and where they are,
// is decided by the server (src/server/improve/apply.ts). Nothing here runs a model, and the
// approved text is placed word for word: no check changes it.
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { FILE_BUDGETS, type FileBudget, linesOf } from '../shared/improve-budgets.ts';
import type { ImproveApplyEntry } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { homeDir } from './paths.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { weakens } from './suggestion-decide.ts';
import { improvementsOn } from './suggestions.ts';

/** The kinds of target the server writes. */
export type ApplyKind = 'global' | 'local' | 'skill' | 'section';

export const APPLY_OFF =
  'Applying is off: turn on Apply approved changes in Settings, under Improvements.';
/** Check 2's refusal: the section is not as it was when the change was drafted. */
export const CHANGED = 'The file changed since this was drafted.';
/** The file changed between reading it and writing it. */
export const CHANGED_NOW =
  'The file changed while the change was being applied; nothing was written.';
/** Check 5's refusal: the backup before the write could not be made. */
export const NO_BACKUP = 'The backup could not be taken; nothing was written.';
export const BLOCK_TOUCHED =
  "The change would touch Vitrine's block or another tool's marked block, which the loop never writes.";
export const TICK_NEEDED =
  'It deletes or rewrites a line holding never, must, limit, confirm or ask: tick "weakens a rule: I agree" to apply it.';

/** The setting improveApply, only while improvements are on. Off by default. */
export const applyOn = (db: Db): boolean =>
  improvementsOn(db) && getSettings(db).improveApply === true;

/** A refusal: one plain sentence, nothing written. */
export class ApplyRefusal extends Error {}

const hex8 = () => randomBytes(4).toString('hex');
export const newApplyId = (): string => `ia-${hex8()}`;
export const newApplyBatch = (): string => `ab-${hex8()}`;

export const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A target file larger than this is not written (the reviewer does not read one either). */
export const MAX_APPLY_BYTES = 256 * 1024;

// ------------------------------------------------------------------ sections

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

interface Heading {
  /** 0-based line index. */
  line: number;
  level: number;
  text: string;
}

function headingsOf(lines: string[]): Heading[] {
  const found: Heading[] = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = fence ? null : HEADING.exec(l.replace(/\r$/, ''));
    if (m?.[1] && m[2]) found.push({ line: i, level: m[1].length, text: m[2] });
  });
  return found;
}

const headingKey = (heading: string) =>
  heading
    .replace(/^#+\s*/, '')
    .trim()
    .toLowerCase();

/**
 * A heading's section as character offsets: from its line to the line before the next heading of
 * the same or a higher level. The heading must match one heading exactly (case aside), or be part
 * of exactly one; null when it is in none or several.
 */
export function sectionSpan(text: string, heading: string): { start: number; end: number } | null {
  const lines = text.split('\n');
  const want = headingKey(heading);
  if (!want) return null;
  const all = headingsOf(lines);
  const exact = all.filter((h) => h.text.toLowerCase() === want);
  const part = all.filter((h) => h.text.toLowerCase().includes(want));
  const h =
    exact.length === 1 ? exact[0] : exact.length === 0 && part.length === 1 ? part[0] : null;
  if (!h) return null;
  const next = all.find((n) => n.line > h.line && n.level <= h.level);
  const offset = (line: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  return { start: offset(h.line), end: next ? offset(next.line) : text.length };
}

/**
 * The hash a draft records and applying compares: the section under the heading, or the whole
 * text without one; null when the heading is not there.
 */
export function sectionHash(text: string, heading: string | null | undefined): string | null {
  const body = text.replace(/\r\n/g, '\n');
  if (!heading) return hashOf(body).slice(0, 16);
  const span = sectionSpan(body, heading);
  return span ? hashOf(body.slice(span.start, span.end)).slice(0, 16) : null;
}

// ------------------------------------------------------------------ marked blocks

const OPEN = /^\s*<!--\s*([\w.-]+):start\b.*-->\s*$/;
const CLOSE = /^\s*<!--\s*([\w.-]+):end\b.*-->\s*$/;
const BEGIN = /^\s*<!--\s*BEGIN\b(.*?)-->\s*$/i;
const END = /^\s*<!--\s*END\b(.*?)-->\s*$/i;

/**
 * The blocks a tool manages: Vitrine's (`<!-- vitrine:start ... -->` to `<!-- vitrine:end -->`),
 * any other `<name>:start`/`<name>:end` or `BEGIN`/`END` pair, and a leading frontmatter (a
 * skill's name and description). An unclosed block runs to the end of the text; a closing marker
 * alone is a block of its own line.
 */
export function markedBlocks(text: string): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let i = 0;
  if (lines[0] === '---') {
    const close = lines.indexOf('---', 1);
    const to = close < 0 ? lines.length : close + 1;
    blocks.push(lines.slice(0, to).join('\n'));
    i = to;
  }
  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const open = OPEN.exec(line);
    const begin = open ? null : BEGIN.exec(line);
    if (!open && !begin) {
      // A closing marker on its own is kept as a block too, so a change cannot add or drop one.
      if (CLOSE.test(line) || END.test(line)) blocks.push(line);
      continue;
    }
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j] ?? '';
      if (open && CLOSE.exec(l)?.[1] === open[1]) break;
      if (begin && END.test(l)) break;
    }
    blocks.push(lines.slice(i, Math.min(j + 1, lines.length)).join('\n'));
    i = j;
  }
  return blocks;
}

/** The marked blocks are the same, in the same order, before and after. */
export const blocksKept = (before: string, after: string): boolean => {
  const a = markedBlocks(before);
  const b = markedBlocks(after);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

// ------------------------------------------------------------------ placing

export interface Placement {
  heading?: string | null;
  replaces?: string | null;
  /** The approved text, placed word for word. */
  text: string;
}

export interface Placed {
  text: string;
  /** Exactly what was put in, line breaks before it included: Undo takes this out. */
  added: string;
  /** What it replaced; null for an addition. */
  removed: string | null;
}

const trimBreaks = (s: string) => s.replace(/^\n+/, '').replace(/\s+$/, '');
const LIST = /^\s*([-*+]|\d+[.)])\s/;

/** One occurrence of `needle` in `hay`, or -1 when there is none or more than one. */
function onlyAt(hay: string, needle: string): number {
  const at = hay.indexOf(needle);
  return at >= 0 && hay.indexOf(needle, at + 1) < 0 ? at : -1;
}

/**
 * The text with the approved text placed: in place of the lines it replaces (found exactly once in
 * its section, or in the whole text without a heading), or after the last line of its section (at
 * the end without one). Null when the heading or the replaced lines are not there as drafted.
 */
export function placeText(content: string, p: Placement): Placed | null {
  const text = trimBreaks(p.text);
  if (!text && !p.replaces) return null;
  const span = p.heading ? sectionSpan(content, p.heading) : { start: 0, end: content.length };
  if (!span) return null;
  const region = content.slice(span.start, span.end);
  if (p.replaces) {
    const replaces = trimBreaks(p.replaces);
    const at = replaces ? onlyAt(region, replaces) : -1;
    if (at < 0) return null;
    const from = span.start + at;
    if (!text) {
      // A removal (a prune's "remove"): the lines go, with the line break after them when they
      // were whole lines.
      const whole =
        (from === 0 || content[from - 1] === '\n') && content[from + replaces.length] === '\n';
      const removed = whole ? `${replaces}\n` : replaces;
      return {
        text: content.slice(0, from) + content.slice(from + removed.length),
        added: '',
        removed,
      };
    }
    return {
      text: content.slice(0, from) + text + content.slice(from + replaces.length),
      added: text,
      removed: replaces,
    };
  }
  // An addition: after the section's last line that is not blank, above a marked block that opens
  // in it (Vitrine's block holds its own "## Vitrine", so the section before it runs into it).
  const lines = region.split('\n');
  const opens = p.heading ? lines.findIndex((l) => OPEN.test(l) || BEGIN.test(l)) : -1;
  const own = opens < 0 ? region : lines.slice(0, opens).join('\n');
  const kept = own.replace(/\s+$/, '');
  const from = span.start + kept.length;
  const lastLine = kept.slice(kept.lastIndexOf('\n') + 1);
  const joined = kept === '' || (LIST.test(text) && LIST.test(lastLine)) ? '\n' : '\n\n';
  const added = kept === '' && span.start === 0 ? text : `${joined}${text}`;
  const rest = content.slice(from);
  return {
    text: content.slice(0, from) + added + (rest === '' ? '\n' : rest),
    added,
    removed: null,
  };
}

/** Undo's text when the file changed since: the added text taken out (or the replaced lines put back). */
export function undoText(current: string, added: string, removed: string | null): string | null {
  const at = onlyAt(current, added);
  if (at < 0) return null;
  return current.slice(0, at) + (removed ?? '') + current.slice(at + added.length);
}

// ------------------------------------------------------------------ the owner's tick

const TICK_WORDS = /\bnever\b|\bmust\b|\blimits?\b|\bconfirm|\bask\b/i;

/**
 * Check 4: the change deletes or rewrites a line holding never, must, limit, confirm or ask (or
 * drops a guard word the replaced lines had: the card's "weakens a rule").
 */
export function needsTick(replaces: string | null | undefined, text: string): boolean {
  if (!replaces) return false;
  if (weakens(replaces, text)) return true;
  const kept = new Set(text.split('\n').map((l) => l.trim()));
  return replaces.split('\n').some((l) => TICK_WORDS.test(l) && !kept.has(l.trim()));
}

// ------------------------------------------------------------------ budgets

/**
 * The size budgets per kind written, from the one table (src/shared/improve-budgets.ts); a
 * section's own limit is the project page's.
 */
export const BUDGETS: Record<ApplyKind, FileBudget | null> = {
  global: FILE_BUDGETS.global,
  local: FILE_BUDGETS.local,
  skill: FILE_BUDGETS.skill,
  section: null,
};

const lineCount = linesOf;
/** A skill's text without its frontmatter: what its budget counts. */
export const skillBody = (s: string): string => {
  const fm = markedBlocks(s)[0];
  return s.startsWith('---') && fm ? s.slice(fm.length) : s;
};
const n = (x: number) => x.toLocaleString('en-US');

/**
 * Check 3: why the file would be over its budget after the change, or null. A change that does not
 * grow it passes, so a file already over can still be cut.
 */
export function overBudget(kind: ApplyKind, before: string, after: string): string | null {
  const b = BUDGETS[kind];
  if (!b) return null;
  const was = kind === 'skill' ? skillBody(before) : before;
  const now = kind === 'skill' ? skillBody(after) : after;
  if (b.chars && now.length > b.chars && now.length > was.length) {
    return `${b.label} would be ${n(now.length)} characters, over their budget of ${n(b.chars)}: cut as much as the change adds.`;
  }
  if (b.lines && lineCount(now) > b.lines && lineCount(now) > lineCount(was)) {
    return `${b.label} would be ${n(lineCount(now))} lines, over their budget of ${n(b.lines)}: cut as much as the change adds.`;
  }
  return null;
}

// ------------------------------------------------------------------ writing

/**
 * Check 5's write: a temporary file in the same folder, with the file's own mode, renamed over it,
 * only while the file still holds `expect` (what the checks read).
 */
export function writeAtomic(path: string, text: string, expect: string): void {
  const mode = statSync(path).mode & 0o777;
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}-${hex8()}.tmp`);
  writeFileSync(temp, text, { mode, flag: 'wx' });
  try {
    chmodSync(temp, mode);
    if (readFileSync(path, 'utf8') !== expect) throw new ApplyRefusal(CHANGED_NOW);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

// ------------------------------------------------------------------ backups

/** Batches' backup folders kept, and the days one is kept at most (whichever goes first). */
export const BACKUPS_KEPT = 20;
export const BACKUP_DAYS = 90;
const INDEX = 'index.json';

export const backupsRoot = (home = homeDir()): string => join(home, 'improvements', 'backups');

interface IndexEntry {
  apply: string;
  suggestion: string;
  /** The file's real path, or section:<title> in a project. */
  original: string;
  file: string;
  at: number;
}

/**
 * A copy of the text before the write: <data>/improvements/backups/<batch>/<apply>-<name>, mode
 * 600 in a folder of mode 700, listed with its original path in the folder's index.json. Returns
 * its place relative to the data folder.
 */
export function takeBackup(
  e: {
    batch: string;
    apply: string;
    suggestion: string;
    original: string;
    text: string;
    at: number;
  },
  home = homeDir(),
): string {
  const dir = join(backupsRoot(home), e.batch);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const name = `${e.apply}-${
    basename(e.original)
      .replace(/[^\w.-]/g, '_')
      .slice(0, 60) || 'text'
  }`;
  const file = join(dir, name);
  writeFileSync(file, e.text, { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  const indexPath = join(dir, INDEX);
  const index = readIndex(indexPath);
  index.push({
    apply: e.apply,
    suggestion: e.suggestion,
    original: e.original,
    file: name,
    at: e.at,
  });
  const temp = `${indexPath}.tmp`;
  writeFileSync(temp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, indexPath);
  return relative(home, file);
}

function readIndex(path: string): IndexEntry[] {
  try {
    const v: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(v) ? (v as IndexEntry[]) : [];
  } catch {
    return [];
  }
}

/** A backup's text, or null when it was pruned or never taken. */
export function readBackup(rel: string | null, home = homeDir()): string | null {
  if (!rel || rel.split(/[\\/]/).includes('..')) return null;
  try {
    return readFileSync(join(home, rel), 'utf8');
  } catch {
    return null;
  }
}

/**
 * Keeps the newest BACKUPS_KEPT batches' folders younger than BACKUP_DAYS; the rest go, and their
 * records lose the backup's place (Undo then takes out only the added lines). The folders removed.
 */
export function pruneBackups(
  db: Db,
  now: number,
  home = homeDir(),
  keep = BACKUPS_KEPT,
  days = BACKUP_DAYS,
): string[] {
  const root = backupsRoot(home);
  if (!existsSync(root)) return [];
  const folders = readdirSync(root)
    .filter((name) => /^ab-[0-9a-f]{8}$/.test(name))
    .flatMap((name) => {
      try {
        return [{ name, at: statSync(join(root, name)).mtimeMs }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at - a.at);
  const gone = folders.filter((f, i) => i >= keep || now - f.at > days * 86_400_000);
  for (const f of gone) {
    rmSync(join(root, f.name), { recursive: true, force: true });
    db.update(t.improveApplies)
      .set({ backup: null })
      .where(eq(t.improveApplies.batch, f.name))
      .run();
  }
  return gone.map((f) => f.name);
}

/** What `vitrine doctor` says: applies, undone, and the backups kept. */
export function applyDoctor(db: Db, home = homeDir()): string {
  const rows = db.select({ undoneAt: t.improveApplies.undoneAt }).from(t.improveApplies).all();
  const undone = rows.filter((r) => r.undoneAt !== null).length;
  const root = backupsRoot(home);
  let folders = 0;
  let files = 0;
  try {
    for (const name of readdirSync(root)) {
      folders += 1;
      files += readdirSync(join(root, name)).filter((f) => f !== INDEX).length;
    }
  } catch {
    // no backups yet
  }
  const on = applyOn(db) ? 'on' : 'off';
  return `applying ${on}: ${rows.length} applied (${undone} undone); ${files} backups kept in ${folders} batch folders`;
}

/** The backups' files, relative to the data folder, for `vitrine backup`. */
export function backupFiles(home = homeDir()): string[] {
  const root = backupsRoot(home);
  const out: string[] = [];
  try {
    for (const name of readdirSync(root).sort()) {
      for (const file of readdirSync(join(root, name)).sort()) {
        if (!file.endsWith('.tmp')) out.push(relative(home, join(root, name, file)));
      }
    }
  } catch {
    // none
  }
  return out;
}

// ------------------------------------------------------------------ the record

export type ApplyRow = typeof t.improveApplies.$inferSelect;
export type ApplyInsert = typeof t.improveApplies.$inferInsert;

/** The home folder shortened to ~ for the page. */
export function shortPath(path: string | null, home = process.env.HOME ?? ''): string | null {
  if (!path) return null;
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

export const applyView = (r: ApplyRow): ImproveApplyEntry => ({
  id: r.id,
  batch: r.batch,
  suggestionId: r.suggestionId,
  kind: r.kind,
  target: r.target,
  path: shortPath(r.path),
  at: r.appliedAt,
  backup: r.backup,
  agreed: r.agreed,
  undoneAt: r.undoneAt,
  undoneHow: r.undoneHow,
});

export const getApply = (db: Db, id: string): ApplyRow | null =>
  db.select().from(t.improveApplies).where(eq(t.improveApplies.id, id)).get() ?? null;

/**
 * A batch's applies, oldest first. The changes of one Apply often share a millisecond, and their
 * ids are random, so the order they were written in (rowid) breaks a tie: Undo of the batch
 * takes them back newest first.
 */
export const appliesOfBatch = (db: Db, batch: string): ApplyRow[] =>
  db
    .select()
    .from(t.improveApplies)
    .where(eq(t.improveApplies.batch, batch))
    .orderBy(asc(t.improveApplies.appliedAt), asc(sql`rowid`))
    .all();

/** Each suggestion's latest apply. */
export function latestApplies(db: Db, ids: readonly string[]): Map<string, ApplyRow> {
  const out = new Map<string, ApplyRow>();
  if (ids.length === 0) return out;
  const rows = db
    .select()
    .from(t.improveApplies)
    .where(inArray(t.improveApplies.suggestionId, [...ids]))
    .orderBy(desc(t.improveApplies.appliedAt), desc(t.improveApplies.id))
    .all();
  for (const r of rows) if (!out.has(r.suggestionId)) out.set(r.suggestionId, r);
  return out;
}

/** The latest apply of a file or section not undone, by its path or section. */
export function liveApplyOf(db: Db, where: { path?: string; sectionId?: string }): ApplyRow | null {
  const by = where.path
    ? eq(t.improveApplies.path, where.path)
    : eq(t.improveApplies.sectionId, where.sectionId ?? '');
  return (
    db
      .select()
      .from(t.improveApplies)
      .where(and(by, isNull(t.improveApplies.undoneAt)))
      .orderBy(desc(t.improveApplies.appliedAt))
      .get() ?? null
  );
}

/** Records an apply and moves its suggestion to applied, in one transaction. */
export function recordApply(db: Db, row: ApplyInsert): ApplyRow {
  return atomic(db, () => {
    db.insert(t.improveApplies).values(row).run();
    db.update(t.suggestions)
      .set({ state: 'applied', stateAt: row.appliedAt, stateBy: 'owner', updatedAt: row.appliedAt })
      .where(eq(t.suggestions.id, row.suggestionId))
      .run();
    const saved = getApply(db, row.id);
    if (!saved) throw new Error(`apply ${row.id} vanished`);
    return saved;
  });
}

/** Marks an apply undone and puts its suggestion back to approved, in one transaction. */
export function recordUndo(db: Db, id: string, how: 'restored' | 'removed', now: number): ApplyRow {
  return atomic(db, () => {
    const row = getApply(db, id);
    if (!row) throw new Error(`apply ${id} vanished`);
    db.update(t.improveApplies)
      .set({ undoneAt: now, undoneHow: how })
      .where(eq(t.improveApplies.id, id))
      .run();
    db.update(t.suggestions)
      .set({ state: 'approved', stateAt: now, stateBy: 'owner', updatedAt: now })
      .where(and(eq(t.suggestions.id, row.suggestionId), eq(t.suggestions.state, 'applied')))
      .run();
    return getApply(db, id) ?? row;
  });
}
