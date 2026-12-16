// Project sections (docs/project-sections.md): sections of every session's page that a project
// defines, each with the owner's instructions, which its sessions are told about and fill.
//
//   <data>/projects/<folder>/sections/<file>.md   a live section's instructions, plain Markdown
//   <data>/projects/<folder>/removed/<file>.md    a removed section's, kept for the pages it is on
//
// The store holds the rest: the project's folder (project_folders), each definition's title,
// order, switch and options (project_sections), and each session's part (session_sections: when
// it was told, its summary, steps, or why the section does not apply). A session's items are in a
// section when their own section is its title (`--section "QA report"`), so they need nothing more.
// The instructions file is read as it is now each time a session is told, so a hand edit counts at
// the next session start; a change from the page carries the version it read and is refused when
// the file changed since.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { and, asc, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import {
  cleanTitle,
  DEFAULT_OPTIONS,
  expectedNow,
  INSTRUCTIONS_MAX,
  instructionsProblem,
  missingText,
  NA_MAX,
  namesSection,
  optionsProblem,
  SECTIONS_MAX,
  STEP_MAX,
  STEPS_MAX,
  SUMMARY_LIMIT,
  sectionState,
  summaryProblem,
  TITLE_MAX,
  titleProblem,
} from '../shared/project-sections.ts';
import type {
  Item,
  ProjectSection,
  ProjectSectionInput,
  ProjectSectionOptions,
  ProjectSectionPatch,
  ProjectSectionsResponse,
  SectionExpected,
  SessionSection,
} from '../shared/types.ts';
import { reportedDone } from './checks.ts';
import { atomic, type Db, newId } from './db.ts';
import { homeDir } from './paths.ts';
import { locate, throwawayFolder } from './projects.ts';
import { listRecords } from './records.ts';
import * as t from './schema.ts';
import { getSession, sessionItems, slugify } from './store.ts';

type SectionRow = typeof t.projectSections.$inferSelect;
type PartRow = typeof t.sessionSections.$inferSelect;

/** A refused change: `status` is the HTTP answer (400 bad input, 404 unknown, 409 changed meanwhile). */
export class SectionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** Every project's folder: <data>/projects. */
export const projectsDir = (home = homeDir()) => join(home, 'projects');

/** The version of some instructions: a short hash of the text. */
export const versionOf = (text: string) => Bun.hash(text).toString(36);

// ------------------------------------------------------------------ the folder

/** The project's folder name, or null while it has none. */
export function projectFolderName(db: Db, projectId: string): string | null {
  return (
    db
      .select({ folder: t.projectFolders.folder })
      .from(t.projectFolders)
      .where(eq(t.projectFolders.projectId, projectId))
      .get()?.folder ?? null
  );
}

/**
 * The project's folder in the data folder, made when it has none: named after the project, with
 * -2, -3... when another project or a leftover folder has that name. Never renamed.
 */
export function ensureProjectFolder(db: Db, projectId: string): string {
  const name = atomic(db, () => {
    const known = projectFolderName(db, projectId);
    if (known) return known;
    const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
    if (!project) throw new SectionError('no such project', 404);
    const base = slugify(project.name, 'project');
    const taken = (folder: string) =>
      existsSync(join(projectsDir(), folder)) ||
      db
        .select({ id: t.projectFolders.projectId })
        .from(t.projectFolders)
        .where(eq(t.projectFolders.folder, folder))
        .get() !== undefined;
    let folder = base;
    for (let n = 2; taken(folder); n++) folder = `${base}-${n}`;
    db.insert(t.projectFolders).values({ projectId, folder, createdAt: Date.now() }).run();
    return folder;
  });
  mkdirSync(join(projectsDir(), name, 'sections'), { recursive: true, mode: 0o700 });
  return name;
}

/** Where a section's instructions are: sections/ while it is live, removed/ once removed. */
function filePath(folder: string, row: Pick<SectionRow, 'file' | 'removedAt'>): string {
  return join(projectsDir(), folder, row.removedAt ? 'removed' : 'sections', row.file);
}

/** A file's text, or null when it is missing or not a plain file. */
function readText(path: string): string | null {
  try {
    if (!lstatSync(path).isFile()) return null;
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** Writes a file whole or not at all: a temporary file beside it, then a rename. */
function writeWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text, { mode: 0o600 });
  renameSync(temp, path);
}

// ------------------------------------------------------------- the definitions

const optionsOf = (row: SectionRow): ProjectSectionOptions => ({
  expected: row.expected === 'done' ? 'done' : 'always',
  summaryRequired: row.summaryRequired,
  summaryMin: row.summaryMin,
  summaryMax: row.summaryMax,
  itemRequired: row.itemRequired,
});

function toSection(row: SectionRow, folder: string | null): ProjectSection {
  const text = folder ? readText(filePath(folder, row)) : null;
  const instructions = text ?? '';
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    instructions,
    version: versionOf(instructions),
    file: folder ? `projects/${folder}/${row.removedAt ? 'removed' : 'sections'}/${row.file}` : '',
    ...(text === null ? { missing: true } : {}),
    enabled: row.enabled,
    position: row.position,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    removedAt: row.removedAt,
    ...optionsOf(row),
  };
}

function rows(db: Db, projectId: string, { removed = false } = {}): SectionRow[] {
  return db
    .select()
    .from(t.projectSections)
    .where(
      removed
        ? eq(t.projectSections.projectId, projectId)
        : and(eq(t.projectSections.projectId, projectId), isNull(t.projectSections.removedAt)),
    )
    .orderBy(asc(t.projectSections.position), asc(t.projectSections.createdAt))
    .all();
}

/** A project's live sections, in order, with their instructions as their files hold them. */
export function listSections(db: Db, projectId: string): ProjectSection[] {
  const folder = projectFolderName(db, projectId);
  return rows(db, projectId).map((row) => toSection(row, folder));
}

const isNotBlank = (column: SQLiteColumn): SQL => sql`coalesce(trim(${column}), '') <> ''`;

/** How many sessions filled each of these sections, or said it does not apply. */
function filledCounts(db: Db, ids: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  if (ids.length === 0) return counts;
  const parts = db
    .select({ id: t.sessionSections.sectionId, session: t.sessionSections.sessionId })
    .from(t.sessionSections)
    .where(
      and(
        inArray(t.sessionSections.sectionId, ids),
        or(
          isNotBlank(t.sessionSections.summary),
          isNotBlank(t.sessionSections.na),
          isNotBlank(t.sessionSections.steps),
        ),
      ),
    )
    .all();
  const sessions = new Map<string, Set<string>>();
  for (const { id, session } of parts)
    sessions.set(id, (sessions.get(id) ?? new Set()).add(session));
  // Sessions that only put items in it count too.
  const withItems = db.sqlite.query(
    `SELECT DISTINCT i.session_id AS session FROM items i
     WHERE i.trashed_at IS NULL AND lower(trim(i.section)) = lower(?)
       AND (i.session_id IN (SELECT id FROM sessions WHERE project_id = ?)
         OR i.session_id IN (SELECT session_id FROM session_sections WHERE section_id = ?))`,
  );
  for (const row of db
    .select()
    .from(t.projectSections)
    .where(inArray(t.projectSections.id, ids))
    .all()) {
    const found = sessions.get(row.id) ?? new Set<string>();
    for (const { session } of withItems.all(row.title, row.projectId, row.id) as {
      session: string;
    }[]) {
      found.add(session);
    }
    if (found.size > 0) counts[row.id] = found.size;
  }
  return counts;
}

export function sectionsResponse(db: Db, projectId: string): ProjectSectionsResponse {
  if (!db.select().from(t.projects).where(eq(t.projects.id, projectId)).get()) {
    throw new SectionError('no such project', 404);
  }
  const sections = listSections(db, projectId);
  const folder = projectFolderName(db, projectId);
  return {
    projectId,
    sections,
    folder: folder ? join(projectsDir(), folder) : null,
    filled: filledCounts(
      db,
      sections.map((s) => s.id),
    ),
    limits: { titleMax: TITLE_MAX, instructionsMax: INSTRUCTIONS_MAX, summaryLimit: SUMMARY_LIMIT },
  };
}

function checkOptions(options: ProjectSectionOptions): void {
  const problem = optionsProblem(options);
  if (problem) throw new SectionError(problem);
}

/** The options a change leaves: the given ones over the section's own. */
function mergedOptions(
  base: ProjectSectionOptions,
  given: Partial<ProjectSectionOptions>,
): ProjectSectionOptions {
  const pick = <K extends keyof ProjectSectionOptions>(key: K): ProjectSectionOptions[K] => {
    const value = given[key];
    return value === undefined ? base[key] : (value as ProjectSectionOptions[K]);
  };
  return {
    expected: pick('expected'),
    summaryRequired: pick('summaryRequired'),
    summaryMin: pick('summaryMin'),
    summaryMax: pick('summaryMax'),
    itemRequired: pick('itemRequired'),
  };
}

function checkTitle(db: Db, projectId: string, title: string, except: string | null): string {
  const problem = titleProblem(title);
  if (problem) throw new SectionError(problem);
  const clean = cleanTitle(title);
  const twin = rows(db, projectId).find(
    (r) => r.id !== except && r.title.toLowerCase() === clean.toLowerCase(),
  );
  if (twin) throw new SectionError(`the project already has a section called ${twin.title}`);
  return clean;
}

/** A file name for a new section's instructions, not used by any of the project's sections. */
function freshFile(db: Db, projectId: string, folder: string, title: string): string {
  const used = new Set(rows(db, projectId, { removed: true }).map((r) => r.file));
  const base = slugify(title, 'section');
  const taken = (file: string) =>
    used.has(file) ||
    existsSync(join(projectsDir(), folder, 'sections', file)) ||
    existsSync(join(projectsDir(), folder, 'removed', file));
  let file = `${base}.md`;
  for (let n = 2; taken(file); n++) file = `${base}-${n}.md`;
  return file;
}

/** Adds a section at the end of the project's list; its instructions go to a file of their own. */
export function addSection(db: Db, projectId: string, input: ProjectSectionInput): ProjectSection {
  if (!db.select().from(t.projects).where(eq(t.projects.id, projectId)).get()) {
    throw new SectionError('no such project', 404);
  }
  const instructions = input.instructions ?? '';
  const problem = instructionsProblem(instructions);
  if (problem) throw new SectionError(problem);
  const options = mergedOptions(DEFAULT_OPTIONS, input);
  checkOptions(options);
  const title = checkTitle(db, projectId, input.title, null);
  if (rows(db, projectId).length >= SECTIONS_MAX) {
    throw new SectionError(`a project has at most ${SECTIONS_MAX} sections`);
  }
  const folder = ensureProjectFolder(db, projectId);
  const file = freshFile(db, projectId, folder, title);
  const now = Date.now();
  const last = rows(db, projectId).at(-1)?.position ?? 0;
  const id = newId();
  writeWhole(join(projectsDir(), folder, 'sections', file), instructions);
  try {
    db.insert(t.projectSections)
      .values({
        id,
        projectId,
        title,
        file,
        position: last + 1,
        enabled: input.enabled ?? true,
        ...options,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  } catch (error) {
    rmSync(join(projectsDir(), folder, 'sections', file), { force: true });
    throw error;
  }
  return toSection(rowOf(db, projectId, id), folder);
}

function rowOf(db: Db, projectId: string, id: string): SectionRow {
  const row = db
    .select()
    .from(t.projectSections)
    .where(and(eq(t.projectSections.id, id), eq(t.projectSections.projectId, projectId)))
    .get();
  if (!row || row.removedAt) throw new SectionError('no such section', 404);
  return row;
}

/**
 * Changes a section: its title (the items its sessions put in it move with it), instructions
 * (`base`, the version read, must still be the file's), options or switch.
 */
export function changeSection(
  db: Db,
  projectId: string,
  id: string,
  patch: ProjectSectionPatch,
): ProjectSection {
  const row = rowOf(db, projectId, id);
  const folder = ensureProjectFolder(db, projectId);
  const options = mergedOptions(optionsOf(row), patch);
  checkOptions(options);
  const title = patch.title === undefined ? row.title : checkTitle(db, projectId, patch.title, id);
  if (patch.instructions !== undefined) {
    const problem = instructionsProblem(patch.instructions);
    if (problem) throw new SectionError(problem);
    const now = readText(filePath(folder, row)) ?? '';
    if (patch.base === undefined || patch.base !== versionOf(now)) {
      throw new SectionError(
        `the instructions of ${row.title} changed since they were read (in their file, or ` +
          'another tab): read them again before saving',
        409,
      );
    }
    if (patch.instructions !== now) writeWhole(filePath(folder, row), patch.instructions);
  }
  atomic(db, () => {
    db.update(t.projectSections)
      .set({
        title,
        ...options,
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        updatedAt: Date.now(),
      })
      .where(eq(t.projectSections.id, id))
      .run();
    if (title !== row.title) renameItems(db, projectId, id, row.title, title);
  });
  return toSection(rowOf(db, projectId, id), folder);
}

/** The items a section's sessions put in it follow its new title. */
function renameItems(db: Db, projectId: string, id: string, before: string, after: string): void {
  db.sqlite
    .query(
      `UPDATE items SET section = ?
       WHERE lower(trim(section)) = lower(?)
         AND (session_id IN (SELECT id FROM sessions WHERE project_id = ?)
           OR session_id IN (SELECT session_id FROM session_sections WHERE section_id = ?))`,
    )
    .run(after, cleanTitle(before), projectId, id);
}

/** Puts the project's sections in the given order: every live one, once. */
export function orderSections(db: Db, projectId: string, ids: readonly string[]): void {
  atomic(db, () => {
    const live = rows(db, projectId).map((r) => r.id);
    const given = new Set(ids);
    if (
      given.size !== ids.length ||
      given.size !== live.length ||
      live.some((i) => !given.has(i))
    ) {
      throw new SectionError('the order must name each of the project’s sections once', 409);
    }
    ids.forEach((id, i) => {
      db.update(t.projectSections)
        .set({ position: i + 1 })
        .where(eq(t.projectSections.id, id))
        .run();
    });
  });
}

/**
 * Removes a section: sessions are no longer told about it, and what they filled stays on their
 * pages, marked as from a removed section. Its instructions move to the folder's removed/.
 */
export function removeSection(db: Db, projectId: string, id: string): void {
  const row = rowOf(db, projectId, id);
  const folder = projectFolderName(db, projectId);
  const at = Date.now();
  if (folder) {
    const from = filePath(folder, row);
    const to = filePath(folder, { file: row.file, removedAt: at });
    if (existsSync(from)) {
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      renameSync(from, to);
    }
  }
  db.update(t.projectSections)
    .set({ removedAt: at, updatedAt: at })
    .where(eq(t.projectSections.id, id))
    .run();
}

// ------------------------------------------------------------- a session's part

/**
 * The project a folder belongs to, as far as the store knows it, without making one: a worktree
 * or a subfolder of a known checkout, or a checkout of a known remote. Null for a throwaway folder
 * or one of no known project.
 */
export function knownProjectOf(db: Db, cwd: string): string | null {
  if (!cwd.startsWith('/') || throwawayFolder(cwd)) return null;
  const where = locate(cwd);
  const candidates = [where.worktreeRoot, where.mainRoot, where.folder].filter(
    (p): p is string => p !== null,
  );
  const roots = db
    .select({ path: t.projectRoots.path, projectId: t.projectRoots.projectId })
    .from(t.projectRoots)
    .where(inArray(t.projectRoots.path, candidates))
    .all();
  const byRoot = candidates
    .map((path) => roots.find((r) => r.path === path)?.projectId)
    .find((id) => id !== undefined);
  if (byRoot) return byRoot;
  if (!where.remote) return null;
  return (
    db
      .select({ id: t.projects.id })
      .from(t.projects)
      .where(
        and(
          eq(t.projects.forgeHost, where.remote.host),
          eq(t.projects.repoPath, where.remote.repoPath),
        ),
      )
      .get()?.id ?? null
  );
}

/** The project whose sections a session fills: its own, else its folder's. */
export function sessionProject(db: Db, sessionId: string, cwd: string | null): string | null {
  const session = getSession(db, sessionId);
  if (session) return session.projectId ?? null;
  return cwd ? knownProjectOf(db, cwd) : null;
}

const parseSteps = (text: string | null): string[] => {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
};

function partsOf(db: Db, sessionId: string): Map<string, PartRow> {
  return new Map(
    db
      .select()
      .from(t.sessionSections)
      .where(eq(t.sessionSections.sessionId, sessionId))
      .all()
      .map((p) => [p.sectionId, p]),
  );
}

/** Reported done: a summary, a goal met, a check-it-yourself line, or a pull request set. */
export function workDone(db: Db, sessionId: string): boolean {
  const session = getSession(db, sessionId);
  if (!session) return false;
  return !!session.prUrl || reportedDone(session.summary, listRecords(db, sessionId));
}

const hasContent = (part: PartRow | undefined, items: number) =>
  items > 0 ||
  !!part?.summary?.trim() ||
  !!part?.na?.trim() ||
  parseSteps(part?.steps ?? null).length > 0;

/**
 * A session's project sections as its page shows them: its project's live sections it was told
 * about or put something in, and any other (off, removed, another project's) it has content in,
 * in the project's order. Items go to a live section before a removed one of the same title.
 */
export function sessionSections(
  db: Db,
  sessionId: string,
  items: readonly Item[] = sessionItems(db, sessionId),
): SessionSection[] {
  const session = getSession(db, sessionId);
  if (!session) return [];
  const parts = partsOf(db, sessionId);
  const ids = [...parts.keys()];
  const where = [
    ...(session.projectId ? [eq(t.projectSections.projectId, session.projectId)] : []),
    ...(ids.length > 0 ? [inArray(t.projectSections.id, ids)] : []),
  ];
  if (where.length === 0) return [];
  const defs = db
    .select()
    .from(t.projectSections)
    .where(or(...where))
    .orderBy(asc(t.projectSections.position), asc(t.projectSections.createdAt))
    .all();
  if (defs.length === 0) return [];
  const folders = new Map<string, string | null>();
  const folderOf = (projectId: string) => {
    if (!folders.has(projectId)) folders.set(projectId, projectFolderName(db, projectId));
    return folders.get(projectId) ?? null;
  };
  // Live sections claim their title's items first.
  const claimed = new Set<number>();
  const itemsOf = new Map<string, number[]>();
  for (const def of [...defs].sort((a, b) => Number(!!a.removedAt) - Number(!!b.removedAt))) {
    const mine = items.filter((i) => !claimed.has(i.id) && namesSection(i.section, def.title));
    for (const i of mine) claimed.add(i.id);
    itemsOf.set(
      def.id,
      mine.map((i) => i.id),
    );
  }
  const done = workDone(db, sessionId);
  const out: SessionSection[] = [];
  for (const def of defs) {
    const part = parts.get(def.id);
    const itemIds = itemsOf.get(def.id) ?? [];
    const content = hasContent(part, itemIds.length);
    const live = !def.removedAt && def.enabled && def.projectId === session.projectId;
    if (!(content || (live && part?.toldAt))) continue;
    const options = optionsOf(def);
    const steps = parseSteps(part?.steps ?? null);
    const { state, missing } = sectionState(options, {
      summary: part?.summary ?? null,
      na: part?.na ?? null,
      steps,
      items: itemIds.length,
    });
    const folder = folderOf(def.projectId);
    out.push({
      id: def.id,
      projectId: def.projectId,
      title: def.title,
      instructions: folder ? (readText(filePath(folder, def)) ?? '') : '',
      enabled: def.enabled,
      removed: def.removedAt !== null,
      expectedNow: live && expectedNow(options.expected, done),
      state,
      missing,
      summary: part?.summary ?? null,
      steps,
      na: part?.na ?? null,
      itemIds,
      filledBy: part?.filledBy === 'owner' ? 'owner' : part?.filledBy === 'agent' ? 'agent' : null,
      filledAt: part?.filledAt ?? null,
      ...options,
    });
  }
  return out;
}

/** A live, turned-on section of the session's project, with the session's part in it. */
export interface SectionForSession {
  section: ProjectSection;
  state: SessionSection['state'];
  missing: SessionSection['missing'];
  expectedNow: boolean;
  told: boolean;
  summary: string | null;
  steps: string[];
  na: string | null;
  items: number;
}

/** The sections the session's project asks of it now: live and on, in order. */
export function sectionsForSession(
  db: Db,
  sessionId: string,
  projectId: string | null,
  { done: doneNow = false }: { done?: boolean } = {},
): SectionForSession[] {
  if (!projectId) return [];
  const sections = listSections(db, projectId).filter((s) => s.enabled);
  if (sections.length === 0) return [];
  const parts = partsOf(db, sessionId);
  const items = getSession(db, sessionId) ? sessionItems(db, sessionId) : [];
  const done = doneNow || workDone(db, sessionId);
  return sections.map((section) => {
    const part = parts.get(section.id);
    const steps = parseSteps(part?.steps ?? null);
    const count = items.filter((i) => namesSection(i.section, section.title)).length;
    const { state, missing } = sectionState(section, {
      summary: part?.summary ?? null,
      na: part?.na ?? null,
      steps,
      items: count,
    });
    return {
      section,
      state,
      missing,
      expectedNow: expectedNow(section.expected, done),
      told: !!part?.toldAt,
      summary: part?.summary ?? null,
      steps,
      na: part?.na ?? null,
      items: count,
    };
  });
}

/**
 * Notes that the session was told about these sections: from then on they apply to it. The
 * session needs a row in the store (the hook makes one, as a first publish does).
 */
export function markTold(db: Db, sessionId: string, sectionIds: readonly string[]): void {
  if (sectionIds.length === 0) return;
  const now = Date.now();
  atomic(db, () => {
    for (const sectionId of sectionIds) {
      db.insert(t.sessionSections)
        .values({ sessionId, sectionId, toldAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [t.sessionSections.sessionId, t.sessionSections.sectionId],
          set: { toldAt: sql`coalesce(${t.sessionSections.toldAt}, ${now})` },
        })
        .run();
    }
  });
}

/** The session's project's live section with this title (any case), or null. */
export function sectionNamed(
  db: Db,
  projectId: string | null,
  title: string,
): ProjectSection | null {
  if (!projectId) return null;
  return listSections(db, projectId).find((s) => namesSection(title, s.title)) ?? null;
}

export interface SectionFill {
  summary?: string | null;
  steps?: readonly string[];
  na?: string | null;
  by: 'agent' | 'owner';
}

/**
 * Fills the session's part in a live section of its project: a summary (refused outside the
 * section's range, with its count), steps (replacing those given before), or why it does not
 * apply (a summary or steps given later clear that). Null clears a field.
 */
export function fillSection(
  db: Db,
  sessionId: string,
  section: ProjectSection,
  fill: SectionFill,
): void {
  if (section.removedAt) throw new SectionError(`${section.title} was removed`, 404);
  const summary = fill.summary === undefined ? undefined : fill.summary?.trim() || null;
  if (summary) {
    if (summary.length > SUMMARY_LIMIT) {
      throw new SectionError(
        `a summary takes at most ${SUMMARY_LIMIT.toLocaleString('en')} characters`,
      );
    }
    const problem = summaryProblem(section, summary);
    if (problem) throw new SectionError(problem);
  }
  const steps = fill.steps?.map((s) => s.trim()).filter(Boolean);
  if (steps && steps.length > STEPS_MAX) throw new SectionError(`at most ${STEPS_MAX} steps`);
  if (steps?.some((s) => s.length > STEP_MAX)) {
    throw new SectionError(`a step takes at most ${STEP_MAX} characters`);
  }
  const na = fill.na === undefined ? undefined : fill.na?.trim() || null;
  if (na && na.length > NA_MAX) throw new SectionError(`--na takes at most ${NA_MAX} characters`);
  const now = Date.now();
  const filling = !!summary || (steps !== undefined && steps.length > 0);
  const set = {
    ...(summary === undefined ? {} : { summary }),
    ...(steps === undefined ? {} : { steps: steps.length > 0 ? JSON.stringify(steps) : null }),
    ...(na !== undefined ? { na } : filling ? { na: null } : {}),
    filledBy: fill.by,
    filledAt: now,
    updatedAt: now,
  };
  atomic(db, () => {
    db.insert(t.sessionSections)
      .values({ sessionId, sectionId: section.id, toldAt: now, ...set })
      .onConflictDoUpdate({
        target: [t.sessionSections.sessionId, t.sessionSections.sectionId],
        set: { ...set, toldAt: sql`coalesce(${t.sessionSections.toldAt}, ${now})` },
      })
      .run();
  });
}

// ------------------------------------------------------------------ upkeep

/** What `vitrine doctor` says about the projects' folders, a line each. */
export function sectionsDoctor(db: Db): string[] {
  const all = db.select().from(t.projectSections).all();
  const folders = new Map(
    db
      .select()
      .from(t.projectFolders)
      .all()
      .map((f) => [f.projectId, f.folder]),
  );
  const live = all.filter((r) => !r.removedAt);
  const projects = new Set(live.map((r) => r.projectId)).size;
  const lines = [
    live.length === 0
      ? `none; kept in ${projectsDir()} when made (a project's page, Sections)`
      : `${live.length} in ${projects} project${projects === 1 ? '' : 's'}, kept in ${projectsDir()}`,
  ];
  const missing: string[] = [];
  const long: string[] = [];
  const known = new Set<string>();
  for (const row of all) {
    const folder = folders.get(row.projectId);
    if (!folder) {
      if (!row.removedAt) missing.push(`${row.title} (no folder)`);
      continue;
    }
    const path = filePath(folder, row);
    known.add(path);
    if (row.removedAt) continue;
    const text = readText(path);
    if (text === null) missing.push(relative(homeDir(), path));
    else if (text.length > INSTRUCTIONS_MAX) {
      long.push(`${relative(homeDir(), path)} (${text.length.toLocaleString('en')})`);
    }
  }
  const strays: string[] = [];
  for (const folder of folders.values()) {
    for (const part of ['sections', 'removed']) {
      const dir = join(projectsDir(), folder, part);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (name.endsWith('.md') && !known.has(path)) strays.push(relative(homeDir(), path));
      }
    }
  }
  if (missing.length > 0) {
    lines.push(`MISSING instructions, sessions are told none: ${missing.join(', ')}`);
  }
  if (long.length > 0) {
    lines.push(
      `over ${INSTRUCTIONS_MAX.toLocaleString('en')} characters, cut when told: ${long.join(', ')}`,
    );
  }
  if (strays.length > 0) lines.push(`no section's, never told: ${strays.join(', ')}`);
  return lines;
}

/** Every plain file under the projects' folder, as paths relative to the data folder. */
export function projectFiles(home = homeDir()): string[] {
  const root = projectsDir(home);
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      const path = join(dir, name);
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(path);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(path, depth + 1);
      else if (st.isFile() && !name.endsWith('.tmp')) out.push(relative(home, path));
    }
  };
  walk(root, 0);
  return out;
}

/** What a session's card still expects of its project's sections, as `vitrine card` lists it. */
export interface SectionGap {
  text: string;
  fix: string;
}

/**
 * The sections the session owes now (expected, neither filled nor not applicable) among those that
 * apply to it (it was told about them, or put something in them), for its card.
 */
export function sectionGaps(db: Db, sessionId: string): SectionGap[] {
  const project = getSession(db, sessionId)?.projectId ?? null;
  return sectionsForSession(db, sessionId, project)
    .filter(
      (s) =>
        s.expectedNow &&
        (s.told || s.items > 0) &&
        (s.state === 'empty' || s.state === 'incomplete'),
    )
    .map((s) => ({
      text: `section ${s.section.title}${s.state === 'incomplete' ? ` (${missingText(s.missing)})` : ''}`,
      fix: `vitrine section "${s.section.title}"`,
    }));
}

/** A section's expectation in words the owner reads. */
export const EXPECTED_WORDS: Record<SectionExpected, string> = {
  always: 'always',
  done: 'once the work is reported done',
};
