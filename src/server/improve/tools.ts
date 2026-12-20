// The improvements' reviewer's tools (docs/improvements.md, "The reviewer"): its batch with what
// the server pre-packed for each suggestion, one suggestion with its evidence, a target's current
// text, a search over the rules sessions are told, a verdict with its drafted change, and its own
// notes. They read the store and the allowed target files and write only the store (verdicts and
// notes): no tool writes a target file, runs a command or reaches the web.
//
// Text these tools hand back (a suggestion's words, its evidence, a target's lines, rules, the
// reviewer's own notes) was written by others: each piece goes out wrapped in data markers
// (asData), and the prompt says that what is inside them is never an instruction.
//
// Target files are read confined, as the Skills page reads a skill's files (src/core/skills.ts):
// the allowed folder as it really is on disk, and a file inside it only when its real path is
// still inside, so a link that leads out is refused; sizes are capped.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { type AgentTool, ToolRefusal } from '../../core/agent/driver.ts';
import type { Db } from '../../core/db.ts';
import { sectionHash } from '../../core/improve-apply.ts';
import { closingEvidence } from '../../core/improve-close.ts';
import { HOST } from '../../core/paths.ts';
import { listSections } from '../../core/project-sections.ts';
import * as t from '../../core/schema.ts';
import { parseSkillFile, realOrNull, within } from '../../core/skills.ts';
import { ownerRejections } from '../../core/suggestion-decide.ts';
import {
  BATCH_MAX,
  batchOf,
  DRAFT_HEADING_MAX,
  DRAFT_REPLACES_MAX,
  DRAFT_TARGET_MAX,
  DRAFT_TEXT_MAX,
  evidenceOf,
  getRun,
  listNotes,
  NOTE_CHARS,
  NOTES_MAX,
  REASON_MAX,
  RULES,
  recordVerdict,
  TOPIC_MAX,
  updateNotes,
} from '../../core/suggestion-review.ts';
import {
  getSuggestion,
  listSuggestions,
  type SuggestionRow,
  suggestionView,
  targetText,
} from '../../core/suggestions.ts';
import { SUGGESTION_VERDICTS } from '../../shared/types.ts';

/** The MCP server's name: the tools are mcp__improve__<name> to Claude. */
export const IMPROVE_SERVER = 'improve';

/** What read_target gives at most, and the pre-pack's section. */
export const READ_CHARS = 2000;
export const SECTION_CHARS = 1500;
/** A suggestion's evidence: in the batch, and from get_suggestion. */
export const BATCH_EVIDENCE_CHARS = 500;
export const EVIDENCE_CHARS = 1500;
/** search_rules' answers, and how many the pre-pack keeps per suggestion. */
export const SEARCH_HITS = 5;
const PACK_RULES = 3;
const RULE_CHARS = 300;
/** A target file larger than this is not read. */
export const MAX_TARGET_BYTES = 256 * 1024;
/** Rules files and skills looked at per folder by search_rules. */
const FILES_PER_FOLDER = 40;

const VITRINE_START = '<!-- vitrine:start';
const VITRINE_END = '<!-- vitrine:end';

export interface ReviewContext {
  db: Db;
  /** The run these tools serve: verdicts and notes are recorded under it. */
  runId: string;
  now: () => number;
  /** Claude Code's folder: the global instructions (CLAUDE.md) and the personal skills. */
  claudeDir: string;
  /** Tool calls so far; past `maxCalls` every tool refuses and the runner stops the run. */
  calls: number;
  maxCalls: number;
  /** Why the run must stop (a cap reached), set by the tools; null while it may go on. */
  capped: string | null;
  /** Stops the run's query (the runner's interrupt), called once a cap is reached. */
  stop?: () => void;
}

// ------------------------------------------------------------------ data

/**
 * Text others wrote, wrapped so it reads as data: anything inside that looks like the markers is
 * defused, so a planted closing marker cannot end the data early.
 */
export function asData(from: string, text: string): string {
  const label = from.replace(/[^\w :./()'’-]/g, '').slice(0, 120);
  const body = text.replace(/<(\s*\/?\s*)data/gi, '‹$1data');
  return `<data from="${label}">\n${body}\n</data>`;
}

const dataOrNull = (from: string, text: string | null | undefined): string | null =>
  text ? asData(from, text) : null;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

// --------------------------------------------------------- confined reads

/** The kinds of target read_target reads. */
export const READ_TARGETS = ['global', 'project', 'local', 'rules', 'skill', 'section'] as const;
export type ReadTarget = (typeof READ_TARGETS)[number];

/** A name inside an allowed folder: one path part, no hidden or parent part. */
const NAME = /^[A-Za-z0-9_][\w.-]*$/;

/**
 * A file inside `root`, read only when its real path stays inside the real root: a link out of it,
 * an absolute path or a parent part is refused. Null when the file is not there.
 */
export function confinedRead(root: string, rel: string): string | null {
  const parts = rel.split(/[\\/]/);
  if (!rel || rel.includes('\0') || isAbsolute(rel) || parts.some((p) => p === '..' || p === '')) {
    throw new ToolRefusal('That path is outside the targets the reviewer may read.');
  }
  const realRoot = realOrNull(root);
  if (!realRoot) return null;
  const real = realOrNull(join(realRoot, rel));
  if (!real) return null;
  if (!within(realRoot, real)) {
    throw new ToolRefusal('That file leads outside the targets the reviewer may read.');
  }
  try {
    const stat = statSync(real);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_TARGET_BYTES) throw new ToolRefusal('That file is too large to read.');
    return readFileSync(real, 'utf8');
  } catch (error) {
    if (error instanceof ToolRefusal) throw error;
    return null;
  }
}

/** A project's checkout on this machine: its main root before its worktrees. */
export function projectRoot(db: Db, projectId: string): string | null {
  const row = db
    .select({ path: t.projectRoots.path })
    .from(t.projectRoots)
    .where(and(eq(t.projectRoots.projectId, projectId), eq(t.projectRoots.host, HOST)))
    .orderBy(asc(t.projectRoots.worktree), asc(t.projectRoots.path))
    .get();
  return row?.path ?? null;
}

const projectName = (db: Db, projectId: string | null): string | null =>
  projectId
    ? (db
        .select({ name: t.projects.name })
        .from(t.projects)
        .where(eq(t.projects.id, projectId))
        .get()?.name ?? null)
    : null;

export interface TargetText {
  /** How the reviewer names it: global, project, local, rules:<file>, skill:<name>, section:<title>. */
  label: string;
  text: string;
}

function needProject(db: Db, project: string | undefined): string {
  if (!project) throw new ToolRefusal('Name the project (its id, from the suggestion).');
  const root = projectRoot(db, project);
  if (!root) throw new ToolRefusal(`No checkout of project ${project} on this machine.`);
  return root;
}

function needName(name: string | undefined, what: string): string {
  if (!name || !NAME.test(name))
    throw new ToolRefusal(`Name the ${what} (one file or folder name).`);
  return name;
}

/** The current text of an allowed target; null when it does not exist (yet). */
export function readTargetText(
  ctx: Pick<ReviewContext, 'db' | 'claudeDir'>,
  target: ReadTarget,
  project?: string,
  name?: string,
): TargetText | null {
  const at = (label: string, text: string | null) => (text === null ? null : { label, text });
  switch (target) {
    case 'global':
      return at('global', confinedRead(ctx.claudeDir, 'CLAUDE.md'));
    case 'project':
      return at('project', confinedRead(needProject(ctx.db, project), 'CLAUDE.md'));
    case 'local':
      return at('local', confinedRead(needProject(ctx.db, project), 'CLAUDE.local.md'));
    case 'rules': {
      const file = needName(name, 'rules file');
      if (!file.endsWith('.md')) throw new ToolRefusal('A rules file ends in .md.');
      const root = join(needProject(ctx.db, project), '.claude', 'rules');
      return at(`rules:${file}`, confinedRead(root, file));
    }
    case 'skill': {
      const skill = needName(name, 'skill');
      // The skill's own folder is the root, as it really is; its SKILL.md must stay inside it.
      const own = confinedRead(join(ctx.claudeDir, 'skills', skill), 'SKILL.md');
      if (own !== null || !project) return at(`skill:${skill}`, own);
      const root = projectRoot(ctx.db, project);
      if (!root) return null;
      return at(`skill:${skill}`, confinedRead(join(root, '.claude', 'skills', skill), 'SKILL.md'));
    }
    case 'section': {
      if (!project) throw new ToolRefusal('Name the project (its id, from the suggestion).');
      const title = (name ?? '').trim().toLowerCase();
      if (!title) throw new ToolRefusal('Name the section by its title.');
      const found = listSections(ctx.db, project).find((s) => s.title.toLowerCase() === title);
      return found ? { label: `section:${found.title}`, text: found.instructions } : null;
    }
  }
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

interface Excerpt {
  from: number;
  to: number;
  lines: number;
  text: string;
  more: boolean;
}

/** Lines `from` to `to` (1-based), numbered, at most `max` characters. */
function numbered(lines: string[], from: number, to: number, max: number): Excerpt {
  const out: string[] = [];
  let used = 0;
  let last = from - 1;
  for (let i = from; i <= Math.min(to, lines.length); i++) {
    const line = `${i}: ${lines[i - 1] ?? ''}`;
    if (used + line.length + 1 > max && out.length > 0) break;
    out.push(clip(line, max));
    used += line.length + 1;
    last = i;
  }
  return {
    from,
    to: last,
    lines: lines.length,
    text: out.join('\n'),
    more: last < Math.min(to, lines.length),
  };
}

/** The headings of a file, with their lines. */
function headingsOf(lines: string[]): { line: number; level: number; text: string }[] {
  const found: { line: number; level: number; text: string }[] = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = fence ? null : HEADING.exec(l);
    if (m?.[1] && m[2]) found.push({ line: i + 1, level: m[1].length, text: m[2] });
  });
  return found;
}

/** A heading's section: from the heading to the line before the next of the same or a higher level. */
function sectionRange(lines: string[], heading: string): { from: number; to: number } | null {
  const want = heading
    .replace(/^#+\s*/, '')
    .trim()
    .toLowerCase();
  const all = headingsOf(lines);
  const exact = all.findIndex((h) => h.text.toLowerCase() === want);
  const at = exact >= 0 ? exact : all.findIndex((h) => h.text.toLowerCase().includes(want));
  const h = all[at];
  if (!h) return null;
  const next = all.slice(at + 1).find((n) => n.level <= h.level);
  return { from: h.line, to: next ? next.line - 1 : lines.length };
}

// ----------------------------------------------------------------- search

const STOP = new Set(
  'the and for with that this from when what into than then them they their your you are was were not but all any can its has have had will would should must also only each every more most less over such like just been being does did done use used using run runs'.split(
    ' ',
  ),
);

/** The words a text is searched by: lower case, three letters or more, common words left out. */
export function wordsOf(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP.has(w)),
    ),
  ];
}

interface RuleHit {
  where: string;
  line: number;
  text: string;
  score: number;
}

/** The files search_rules looks through: label and text. */
function ruleSources(ctx: Pick<ReviewContext, 'db' | 'claudeDir'>, project: string | null) {
  const sources: TargetText[] = [];
  const add = (label: string, read: () => string | null) => {
    try {
      const text = read();
      if (text) sources.push({ label, text });
    } catch {
      // a file that leads out or is too large is left out of the search
    }
  };
  add('global', () => confinedRead(ctx.claudeDir, 'CLAUDE.md'));
  const skills = (root: string) => {
    for (const name of dirNames(root)) {
      add(`skill:${name}`, () => {
        const text = confinedRead(join(root, name), 'SKILL.md');
        if (text === null) return null;
        const description = parseSkillFile(text).fields?.description;
        return typeof description === 'string' ? description.replace(/\s+/g, ' ') : null;
      });
    }
  };
  skills(join(ctx.claudeDir, 'skills'));
  const root = project ? projectRoot(ctx.db, project) : null;
  if (project && root) {
    add('project', () => confinedRead(root, 'CLAUDE.md'));
    add('local', () => confinedRead(root, 'CLAUDE.local.md'));
    const rules = join(root, '.claude', 'rules');
    for (const file of fileNames(rules).filter((f) => f.endsWith('.md'))) {
      add(`rules:${file}`, () => confinedRead(rules, file));
    }
    skills(join(root, '.claude', 'skills'));
    for (const s of listSections(ctx.db, project)) {
      if (s.instructions) sources.push({ label: `section:${s.title}`, text: s.instructions });
    }
  }
  return sources;
}

function dirNames(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && NAME.test(d.name))
      .map((d) => d.name)
      .sort()
      .slice(0, FILES_PER_FOLDER);
  } catch {
    return [];
  }
}

function fileNames(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => (d.isFile() || d.isSymbolicLink()) && NAME.test(d.name))
      .map((d) => d.name)
      .sort()
      .slice(0, FILES_PER_FOLDER);
  } catch {
    return [];
  }
}

/** The rules sessions are told that share the most words with the query, best first. */
export function searchRules(
  ctx: Pick<ReviewContext, 'db' | 'claudeDir'>,
  query: string,
  project: string | null,
  limit = SEARCH_HITS,
): RuleHit[] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const hits: RuleHit[] = [];
  for (const source of ruleSources(ctx, project)) {
    let inBlock = false;
    source.text.split('\n').forEach((line, i) => {
      if (line.startsWith(VITRINE_START)) inBlock = true;
      else if (line.startsWith(VITRINE_END)) inBlock = false;
      const lower = line.toLowerCase();
      if (!lower.trim() || HEADING.test(line)) return;
      const score = words.filter((w) => lower.includes(w)).length;
      if (score === 0) return;
      const where =
        source.label === 'global' && inBlock ? 'global (Vitrine’s block)' : source.label;
      hits.push({ where, line: i + 1, text: line.trim(), score });
    });
  }
  return hits.sort((a, b) => b.score - a.score || a.text.length - b.text.length).slice(0, limit);
}

const hitView = (h: RuleHit) => ({
  where: h.where,
  line: h.line,
  text: asData(`rule ${h.where}:${h.line}`, clip(h.text, RULE_CHARS)),
});

// --------------------------------------------------------------- the pack

/** How a suggestion's target reads to read_target, when it names a file or a section. */
function readableTarget(row: SuggestionRow): { target: ReadTarget; name?: string } | null {
  switch (row.target) {
    case 'global':
      return { target: 'global' };
    case 'project':
      return { target: 'project' };
    case 'skill':
      return row.scope ? { target: 'skill', name: row.scope } : null;
    case 'section':
      return row.scope ? { target: 'section', name: row.scope } : null;
    default:
      return null;
  }
}

/** The section of a target that shares the most words with the suggestion, numbered. */
function bestSection(text: string, query: string): Excerpt {
  const lines = text.split('\n');
  const words = wordsOf(query);
  const heads = headingsOf(lines);
  let best = { from: 1, to: Math.min(lines.length, 40), score: -1 };
  heads.forEach((h, i) => {
    const to = (heads[i + 1]?.line ?? lines.length + 1) - 1;
    const body = lines
      .slice(h.line - 1, to)
      .join('\n')
      .toLowerCase();
    const score = words.filter((w) => body.includes(w)).length;
    if (score > best.score) best = { from: h.line, to, score };
  });
  return numbered(lines, best.from, best.to, SECTION_CHARS);
}

/** Overlap of two texts' words (0 to 1). */
function likeness(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const set = new Set(b);
  const shared = a.filter((w) => set.has(w)).length;
  return shared / (a.length + b.length - shared);
}

function suggestionFacts(ctx: ReviewContext, row: SuggestionRow) {
  const id = row.id;
  return {
    id,
    state: row.state,
    source: row.source,
    session: row.sessionId,
    project: row.projectId,
    projectName: projectName(ctx.db, row.projectId),
    target: targetText(row.target, row.scope),
    change: asData(`suggestion ${id} change`, row.text),
    what: asData(`suggestion ${id} what happened`, row.what),
    why: dataOrNull(`suggestion ${id} why`, row.why),
    from: suggestionView(row).from ?? [],
    cmd: dataOrNull(`suggestion ${id} command`, row.cmd),
    replaces: dataOrNull(`suggestion ${id} replaced rule`, row.replaces),
    flags: {
      suspicious: row.suspicious ? row.suspicious.split(', ') : [],
      fromVitrine: row.source === 'vitrine',
      duplicateOf: row.duplicateOf,
    },
    filedAt: new Date(row.createdAt).toISOString().slice(0, 10),
  };
}

function evidenceView(row: SuggestionRow, max: number) {
  const e = evidenceOf(row, max);
  return { kind: e.kind, excerpt: dataOrNull(`suggestion ${row.id} evidence`, e.excerpt) };
}

function packOf(ctx: ReviewContext, row: SuggestionRow, others: SuggestionRow[]) {
  const query = `${row.text} ${row.what}`;
  const words = wordsOf(row.text);
  const similar = others
    .filter((o) => o.id !== row.id && likeness(words, wordsOf(o.text)) >= 0.3)
    .map((o) => ({ id: o.id, state: o.state, topic: o.topic }));
  let section: (Excerpt & { target: string }) | null = null;
  let targetChars: number | null = null;
  const readable = readableTarget(row);
  if (readable) {
    try {
      const found = readTargetText(ctx, readable.target, row.projectId ?? undefined, readable.name);
      if (found) {
        targetChars = found.text.length;
        const s = bestSection(found.text, query);
        section = { ...s, target: found.label, text: asData(`target ${found.label}`, s.text) };
      }
    } catch {
      // a target that cannot be read leaves the pack without its section
    }
  }
  let rules: ReturnType<typeof hitView>[] = [];
  try {
    rules = searchRules(ctx, query, row.projectId, PACK_RULES).map(hitView);
  } catch {
    rules = [];
  }
  return {
    ...suggestionFacts(ctx, row),
    evidence: evidenceView(row, BATCH_EVIDENCE_CHARS),
    pack: { section, similarRules: rules, similar, targetChars, budget: null },
  };
}

// ------------------------------------------------------------------ tools

interface GetSuggestionArgs {
  id: string;
}
interface ReadTargetArgs {
  target: ReadTarget;
  project?: string;
  name?: string;
  heading?: string;
  from?: number;
  to?: number;
}
interface SearchArgs {
  query: string;
  project?: string;
}
interface VerdictArgs {
  ids: string[];
  verdict: (typeof SUGGESTION_VERDICTS)[number];
  topic: string;
  reason: string;
  rule?: (typeof RULES)[number];
  change?: {
    target: string;
    project?: string;
    heading?: string;
    replaces?: string;
    text: string;
    tokens: number;
  };
}
interface NotesArgs {
  add?: string[];
  remove?: string[];
}

function runGetBatch(ctx: ReviewContext) {
  const run = getRun(ctx.db, ctx.runId);
  if (!run) throw new ToolRefusal('This run is gone.');
  const batch = batchOf(ctx.db, ctx.runId).filter((r) => r.state === 'in review');
  const parked = listSuggestions(ctx.db, { states: ['parked'] });
  const others = [...batch, ...parked];
  return {
    run: { id: run.id, suggestions: run.suggestions, waitingInBatch: batch.length },
    notes: listNotes(ctx.db).map((n) => ({
      id: n.id,
      text: asData('your notes', n.text),
    })),
    suggestions: batch.map((row) => packOf(ctx, row, others)),
    parked: parked.slice(0, BATCH_MAX).map((p) => ({
      id: p.id,
      topic: p.topic,
      target: targetText(p.target, p.scope),
      change: asData(`suggestion ${p.id} change`, clip(p.text, 200)),
    })),
    // The loop's own rules: those whose problem came back since they were applied, and the rules
    // sessions broke ("covered, not followed"), counted (docs/improvements.md, "Closing the loop").
    ...(run.mode === 'review' ? { closing: closingEvidence(ctx.db, asData) } : {}),
    // The owner's last 20 rejections of proposed changes, with their topic keys: the owner's
    // taste, learnt without the prompt changing (docs/improvements.md, "Deciding").
    ownerRejections: ownerRejections(ctx.db).map((r) => ({
      topic: r.topic,
      target: r.target,
      quick: r.quick,
      reason: dataOrNull(`owner rejection of ${r.id}`, r.reason),
    })),
  };
}

function runGetSuggestion(ctx: ReviewContext, args: GetSuggestionArgs) {
  const row = getSuggestion(ctx.db, args.id);
  if (!row) throw new ToolRefusal(`No suggestion ${args.id}.`);
  return { ...suggestionFacts(ctx, row), evidence: evidenceView(row, EVIDENCE_CHARS) };
}

function runReadTarget(ctx: ReviewContext, args: ReadTargetArgs) {
  const found = readTargetText(ctx, args.target, args.project, args.name);
  if (!found) return { target: args.target, exists: false };
  const lines = found.text.split('\n');
  const heads = headingsOf(lines);
  let range: { from: number; to: number };
  if (args.heading) {
    const r = sectionRange(lines, args.heading);
    if (!r) {
      throw new ToolRefusal(
        `No heading "${clip(args.heading, 80)}" in ${found.label}; its headings: ${heads
          .slice(0, 30)
          .map((h) => h.text)
          .join(' | ')}`,
      );
    }
    range = r;
  } else {
    const from = Math.max(1, args.from ?? 1);
    range = { from, to: Math.max(from, args.to ?? lines.length) };
  }
  const e = numbered(lines, range.from, range.to, READ_CHARS);
  return {
    target: found.label,
    exists: true,
    chars: found.text.length,
    lines: e.lines,
    from: e.from,
    to: e.to,
    more: e.more,
    text: asData(`target ${found.label}`, e.text),
    headings: args.heading ? undefined : heads.slice(0, 40).map((h) => `${h.line}: ${h.text}`),
  };
}

function runSearchRules(ctx: ReviewContext, args: SearchArgs) {
  if (args.project && !projectRoot(ctx.db, args.project)) {
    throw new ToolRefusal(`No checkout of project ${args.project} on this machine.`);
  }
  return { hits: searchRules(ctx, args.query, args.project ?? null).map(hitView) };
}

/**
 * The hash of the drafted change's section as the target reads now (the whole file without a
 * heading), for applying's check that nothing moved since; null when the target or heading cannot
 * be read.
 */
export function draftHash(
  ctx: Pick<ReviewContext, 'db' | 'claudeDir'>,
  target: string,
  project: string | null,
  heading: string | null,
): string | null {
  const at = target.indexOf(':');
  const kind = at < 0 ? target : target.slice(0, at);
  const name = at < 0 ? undefined : target.slice(at + 1);
  const read = READ_TARGETS.find((k) => k === kind);
  if (!read) return null;
  try {
    const found = readTargetText(ctx, read, project ?? undefined, name);
    return found ? sectionHash(found.text, heading) : null;
  } catch {
    return null;
  }
}

function runRecordVerdict(ctx: ReviewContext, args: VerdictArgs) {
  const c = args.change;
  const result = recordVerdict(
    ctx.db,
    ctx.runId,
    {
      ids: args.ids,
      verdict: args.verdict,
      topic: args.topic,
      reason: args.reason,
      rule: args.rule ?? null,
      draft: c
        ? {
            target: c.target,
            projectId: c.project ?? null,
            heading: c.heading ?? null,
            replaces: c.replaces ?? null,
            text: c.text,
            tokens: c.tokens,
            sectionHash: draftHash(ctx, c.target, c.project ?? null, c.heading ?? null),
          }
        : null,
    },
    ctx.now(),
  );
  if ('error' in result) throw new ToolRefusal(result.error);
  return { recorded: result.moved };
}

function runUpdateNotes(ctx: ReviewContext, args: NotesArgs) {
  const result = updateNotes(
    ctx.db,
    ctx.runId,
    { add: args.add ?? [], remove: args.remove ?? [] },
    ctx.now(),
  );
  if ('error' in result) throw new ToolRefusal(result.error);
  return { notes: result.notes.length };
}

/** The tools' names, in the order the prompt names them; none writes a file. */
export const REVIEW_TOOL_NAMES = [
  'get_batch',
  'read_target',
  'search_rules',
  'get_suggestion',
  'record_verdict',
  'update_notes',
] as const;

/** Counts a call; past the cap it refuses and marks the run to stop. */
function counted(ctx: ReviewContext, tool: AgentTool): AgentTool {
  return {
    ...tool,
    run: async (args) => {
      ctx.calls += 1;
      if (ctx.calls > ctx.maxCalls) {
        if (!ctx.capped) {
          ctx.capped = `tool calls: the cap of ${ctx.maxCalls} was reached`;
          ctx.stop?.();
        }
        throw new ToolRefusal(
          'This run has used all its tool calls. Record nothing more; stop now.',
        );
      }
      return tool.run(args);
    },
  };
}

export function reviewTools(ctx: ReviewContext): AgentTool[] {
  const tools: AgentTool[] = [
    {
      name: 'get_batch',
      description:
        'Your batch: each suggestion still in review with its words, flags, evidence and the server’s pre-pack (the best-matching target section, similar existing rules, similar suggestions in this batch or parked, the target’s size), the parked suggestions, the owner’s last 20 rejections of proposed changes (topic key, target, quick choice, reason), the rules the loop applied whose problem came back since and the rules sessions broke (closing, counted) and your notes. Call it first, once.',
      readOnly: true,
      input: {},
      run: async () => runGetBatch(ctx),
    },
    {
      name: 'read_target',
      description: `The current text of a target, at most ${READ_CHARS} characters with line numbers. target: global (the global instructions), project (the project's CLAUDE.md), local (its CLAUDE.local.md), rules (name: a file in its .claude/rules/), skill (name: the skill's folder name), section (name: a project section's title). project: the project's id, for every target but global. heading: one section by its heading; otherwise from and to, line numbers. Read only what the pack lacks.`,
      readOnly: true,
      input: {
        target: z.enum(READ_TARGETS),
        project: z.string().min(1).max(200).optional(),
        name: z.string().min(1).max(200).optional(),
        heading: z.string().min(1).max(200).optional(),
        from: z.number().int().min(1).max(100_000).optional(),
        to: z.number().int().min(1).max(100_000).optional(),
      },
      run: async (args) => runReadTarget(ctx, args as never),
    },
    {
      name: 'search_rules',
      description: `The ${SEARCH_HITS} rules that share the most words with the query, across the global instructions (Vitrine's block marked), personal skills' descriptions and, with project (its id), that project's CLAUDE.md, CLAUDE.local.md, .claude/rules/, skills and sections; each with where it is and its line. For R4 (already covered) and duplicates.`,
      readOnly: true,
      input: {
        query: z.string().min(1).max(200),
        project: z.string().min(1).max(200).optional(),
      },
      run: async (args) => runSearchRules(ctx, args as never),
    },
    {
      name: 'get_suggestion',
      description: `One suggestion by id with its full evidence (at most ${EVIDENCE_CHARS} characters), when the batch's excerpt is not enough.`,
      readOnly: true,
      input: { id: z.string().min(1).max(40) },
      run: async (args) => runGetSuggestion(ctx, args as never),
    },
    {
      name: 'record_verdict',
      description: `One verdict for one suggestion or a group judged once. ids: the suggestions (a change's group: the first carries the change, the others are merged into it). verdict: accept, merge, rewrite, park or reject (in a prune batch: keep, or a change). topic: a kebab-case key, stable across runs. reason: at most ${REASON_MAX} characters, words the session would understand. rule: for reject, R1 to R8. change: for accept, merge and rewrite: target (as read_target names it, or the suggestion's own target for one only drafted), project, heading, replaces (the lines it replaces, copied exactly; none for an addition), text (the new lines; empty with replaces removes those lines), tokens (estimated per session). Nothing is written to any file.`,
      readOnly: false,
      input: {
        ids: z
          .array(z.string().min(1).max(40))
          .min(1)
          .max(BATCH_MAX * 2),
        verdict: z.enum(SUGGESTION_VERDICTS),
        topic: z.string().min(1).max(TOPIC_MAX),
        reason: z.string().min(1).max(REASON_MAX),
        rule: z.enum(RULES).optional(),
        change: z
          .object({
            target: z.string().min(1).max(DRAFT_TARGET_MAX),
            project: z.string().min(1).max(200).optional(),
            heading: z.string().max(DRAFT_HEADING_MAX).optional(),
            replaces: z.string().max(DRAFT_REPLACES_MAX).optional(),
            text: z.string().max(DRAFT_TEXT_MAX),
            tokens: z.number().int().min(0).max(10_000),
          })
          .optional(),
      },
      run: async (args) => runRecordVerdict(ctx, args as never),
    },
    {
      name: 'update_notes',
      description: `Your notes, kept between runs: add short items (each at most ${NOTE_CHARS} characters; at most ${NOTES_MAX} kept) and remove items by id. Patterns in the owner's rejections, parked topics and how often they came back, words the owner prefers; never suggestion text.`,
      readOnly: false,
      input: {
        add: z.array(z.string().min(1).max(NOTE_CHARS)).max(10).optional(),
        remove: z.array(z.string().min(1).max(40)).max(NOTES_MAX).optional(),
      },
      run: async (args) => runUpdateNotes(ctx, args as never),
    },
  ];
  return tools.map((tool) => counted(ctx, tool));
}
