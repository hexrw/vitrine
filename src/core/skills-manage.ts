// Copying, moving and deleting Claude Code skills, and Vitrine's skills trash. These change folders
// that steer every Claude session, so each step is confined (docs/skills.md, "Managing skills"):
//
//   - Paths come from the server only: a skill by its id, a destination from skillDestinations
//     (Personal, or a checkout of a project Vitrine knows), a trash entry by its id.
//   - The source and the destination, as they really are on disk, are inside a known skills
//     root: <claude dir>/skills and commands, each checkout's .claude/skills and .claude/commands.
//     A link is moved or deleted as a link: what it points to is never written or removed.
//   - A move is a rename; across volumes it is a copy, a check that the copy is whole, then the
//     removal of the source, so a failure half way leaves the source as it was. Delete is a move
//     into <data>/skills-trash/<entry>/ with a note of where it came from; nothing is removed for
//     good except a trash entry (after a confirm, or by the hourly sweep past skillsTrashDays).
//   - Refused: a skill Vitrine installs (its deploy puts it back), a plugin's skill (move and
//     delete; a copy out of it is allowed), a managed or claude.ai skill (move and delete), a
//     destination that already holds a folder or a skill of that name.
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type {
  SkillActions,
  SkillDestination,
  SkillMoveResponse,
  SkillPlanResponse,
  SkillRefusal,
  SkillRestoreResponse,
  SkillTrashEntry,
} from '../shared/types.ts';
import { homeDir } from './paths.ts';
import {
  type Found,
  idOf,
  isLink,
  realOrNull,
  repositoryOf,
  type SkillIndex,
  type SkillPlaces,
  within,
} from './skills.ts';

const DAY = 86_400_000;
const ENTRY_ID = /^\d{13}-[0-9a-f]{8}$/;

export class SkillActionError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409,
    readonly refusal: SkillRefusal | null = null,
  ) {
    super(message);
  }
}

export const skillsTrashDir = () => join(homeDir(), 'skills-trash');

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Something at the path, a link that leads nowhere included. */
const taken = (path: string) => existsSync(path) || isLink(path);

// ------------------------------------------------------------------ roots

interface Root {
  /** The folder as Claude Code reaches it. */
  path: string;
  /** personal, or project:<id>. */
  key: string;
}

/** Every folder skills may be written to: Claude's own, and each checkout's .claude. */
function skillRoots(places: SkillPlaces): Root[] {
  const roots: Root[] = [
    { path: join(places.claude, 'skills'), key: 'personal' },
    { path: join(places.claude, 'commands'), key: 'personal' },
  ];
  for (const checkout of checkoutsByProject(places)) {
    for (const root of checkout.roots) {
      roots.push({ path: join(root, '.claude', 'skills'), key: checkout.key });
      roots.push({ path: join(root, '.claude', 'commands'), key: checkout.key });
    }
  }
  return roots;
}

/** Each project's checkouts that hold skills of their own (not Claude's own folder). */
function checkoutsByProject(places: SkillPlaces): { key: string; name: string; roots: string[] }[] {
  const claudeReal = realOrNull(places.claude);
  return places.projects.map((p) => ({
    key: `project:${p.id}`,
    name: p.name,
    roots: p.roots.filter(
      (r) => isDir(r) && (claudeReal === null || realOrNull(join(r, '.claude')) !== claudeReal),
    ),
  }));
}

/** The root a path is inside, as it really is on disk; null when none. */
function rootOf(path: string, roots: readonly Root[]): Root | null {
  const parent = realOrNull(dirname(path));
  if (!parent) return null;
  for (const root of roots) {
    const real = realOrNull(root.path);
    if (real && within(real, parent)) return root;
  }
  return null;
}

/** Whether a skill sits in a skills root: its folder's parent, and (not a link) its real folder. */
function confined(s: Found, roots: readonly Root[]): boolean {
  const root = rootOf(s.path, roots);
  if (!root) return false;
  const real = realOrNull(root.path);
  if (!real || realOrNull(s.path) === real) return false;
  if (isLink(s.path)) return true;
  const self = realOrNull(s.path);
  return self !== null && within(real, self) && self !== real;
}

/** Where a skill can go: Personal, then every project Vitrine knows, with its checkouts. */
export function skillDestinations(places: SkillPlaces): SkillDestination[] {
  return [
    { key: 'personal', kind: 'personal' as const, name: null, checkouts: [places.claude] },
    ...checkoutsByProject(places).map((p) => ({
      key: p.key,
      kind: 'project' as const,
      name: p.name,
      checkouts: p.roots,
    })),
  ].filter((d) => d.checkouts.length > 0);
}

/** The skills folder of a destination; null when it is not one of the server's. */
function destinationDir(
  places: SkillPlaces,
  to: string,
  checkout: number,
): { dir: string; key: string } | null {
  if (to === 'personal') return { dir: join(places.claude, 'skills'), key: 'personal' };
  const project = checkoutsByProject(places).find((p) => p.key === to);
  const root = project?.roots[checkout];
  return project && root ? { dir: join(root, '.claude', 'skills'), key: project.key } : null;
}

// ---------------------------------------------------------------- refusals

/** Which of copy, move and delete a skill allows. */
export function skillActions(s: Found, places: SkillPlaces): SkillActions {
  const link = isLink(s.path) ? (realOrNull(s.path) ?? s.broken) : null;
  const repository = repositoryOf(dirname(s.path));
  if (s.vitrine) {
    return { copy: 'vitrine', move: 'vitrine', delete: 'vitrine', link, repository };
  }
  let copy: SkillRefusal | null = null;
  let move: SkillRefusal | null = null;
  let remove: SkillRefusal | null = null;
  const kind = s.source.kind;
  if (kind === 'plugin' || kind === 'managed' || kind === 'synced') {
    move = kind;
    remove = kind;
  }
  // A plugin whose root is its one skill: a copy would take the whole plugin.
  if (kind === 'plugin' && resolve(s.path) === resolve(s.source.path)) copy = 'plugin';
  if (s.broken !== null) {
    copy ??= 'broken';
    move ??= 'broken';
  }
  if (s.format === 'command') {
    copy ??= 'command';
    move ??= 'command';
  }
  if ((kind === 'personal' || kind === 'project') && !confined(s, skillRoots(places))) {
    move ??= 'outside';
    remove ??= 'outside';
  }
  return { copy, move, delete: remove, link, repository };
}

const findOrFail = (index: SkillIndex, id: string): Found => {
  const s = index.found.find((f) => f.id === id);
  if (!s) throw new SkillActionError('no such skill', 404);
  return s;
};

const REFUSED: Record<SkillRefusal, string> = {
  vitrine: 'Vitrine installs this skill; its next deploy would put it back',
  plugin: 'a plugin’s skill goes with its plugin',
  managed: 'managed settings put this skill here',
  synced: 'claude.ai keeps this skill in step with the account',
  command: 'an older command file is moved by hand',
  broken: 'the link leads nowhere: there is nothing to copy',
  outside: 'the skill is not inside a skills folder Vitrine knows',
  sameSource: 'the skill is already there',
  exists: 'the destination already holds a folder of that name',
  sameName: 'the destination already has a skill of that name',
  unknownDestination: 'not one of the places a skill can go',
  gone: 'the place it came from is no longer a skills folder Vitrine knows',
};

const refuse = (refusal: SkillRefusal) => new SkillActionError(REFUSED[refusal], 409, refusal);

// -------------------------------------------------------------- copy, move

/** What a copy or a move would do, and whether it is refused; nothing changes. */
export function planMove(
  index: SkillIndex,
  places: SkillPlaces,
  id: string,
  action: 'copy' | 'move',
  to: string,
  checkout = 0,
): SkillPlanResponse {
  const s = findOrFail(index, id);
  const link = isLink(s.path) ? (realOrNull(s.path) ?? s.broken) : null;
  const dest = destinationDir(places, to, checkout);
  const target = dest ? join(dest.dir, s.folder) : null;
  let refusal: SkillRefusal | null = skillActions(s, places)[action];
  if (!refusal && (!dest || !target)) refusal = 'unknownDestination';
  if (!refusal && dest?.key === s.source.key) refusal = 'sameSource';
  if (!refusal && target && taken(target)) refusal = 'exists';
  if (
    !refusal &&
    dest &&
    index.found.some((o) => o.source.key === dest.key && o.name === s.name && o.format === 'skill')
  )
    refusal = 'sameName';
  const repositories = [
    action === 'move' ? repositoryOf(dirname(s.path)) : null,
    dest ? repositoryOf(dest.dir) : null,
  ].filter((r): r is string => r !== null);
  return {
    action,
    from: s.path,
    to: target,
    refusal,
    link,
    repositories: [...new Set(repositories)],
    copies: s.copies,
  };
}

export interface TreeOps {
  rename: (from: string, to: string) => void;
  copy: (from: string, to: string) => void;
}

const REAL_OPS: TreeOps = {
  rename: renameSync,
  copy: (from, to) =>
    cpSync(from, to, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
      errorOnExist: true,
      force: false,
    }),
};

/** Every entry of a tree, by its path inside it: kind and size, or a link's target. */
function treeOf(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(root, full);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) out.set(rel, `link ${readlinkSync(full)}`);
      else if (st.isDirectory()) {
        out.set(rel, 'dir');
        walk(full);
      } else out.set(rel, `file ${st.size}`);
    }
  };
  const st = lstatSync(root);
  if (st.isDirectory() && !st.isSymbolicLink()) walk(root);
  else out.set('.', st.isSymbolicLink() ? `link ${readlinkSync(root)}` : `file ${st.size}`);
  return out;
}

const sameTree = (a: string, b: string) => {
  const x = treeOf(a);
  const y = treeOf(b);
  return x.size === y.size && [...x].every(([k, v]) => y.get(k) === v);
};

/** Removes a whole tree, only when it is inside one of the given real roots (and is not one). */
function removeInside(path: string, realRoots: readonly string[]): void {
  const parent = realOrNull(dirname(path));
  const at = parent ? join(parent, basename(path)) : null;
  if (!at || !realRoots.some((r) => within(r, at) && at !== r)) {
    throw new Error(`refused to remove ${path}: not inside a skills folder or the trash`);
  }
  rmSync(at, { recursive: true, force: true });
}

/**
 * Moves a folder or file: a rename, or across volumes a copy to a hidden name beside the
 * destination, a check that it is whole, a rename into place, then the source's removal. On any
 * failure before the source is removed, the partial copy goes and the source stays as it was.
 */
export function moveTree(
  from: string,
  to: string,
  sourceRoots: readonly string[],
  ops: TreeOps = REAL_OPS,
): void {
  try {
    ops.rename(from, to);
    return;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'EXDEV') throw error;
  }
  const partial = join(dirname(to), `.${basename(to)}.vitrine-partial-${process.pid}`);
  try {
    ops.copy(from, partial);
    if (!sameTree(from, partial)) throw new Error('the copy is not whole');
    if (taken(to)) throw new Error(`${to} appeared meanwhile`);
    renameSync(partial, to);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  removeInside(from, sourceRoots);
}

/** Copies a folder: to a hidden name beside the destination, checked whole, then into place. */
function copyTree(from: string, to: string, ops: TreeOps = REAL_OPS): void {
  const partial = join(dirname(to), `.${basename(to)}.vitrine-partial-${process.pid}`);
  try {
    ops.copy(from, partial);
    if (!sameTree(from, partial)) throw new Error('the copy is not whole');
    if (taken(to)) throw new Error(`${to} appeared meanwhile`);
    renameSync(partial, to);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}

/** Moves a link: a new link at the destination to the same absolute place, then the old one goes. */
function moveLink(from: string, to: string): void {
  const target = resolve(dirname(from), readlinkSync(from));
  symlinkSync(target, to);
  try {
    unlinkSync(from);
  } catch (error) {
    unlinkSync(to);
    throw error;
  }
}

const realRootsOf = (roots: readonly Root[]) =>
  roots.map((r) => realOrNull(r.path)).filter((r): r is string => r !== null);

/** Copies or moves a skill; refused as planMove says. A copy of a link copies what it holds. */
export function moveSkill(
  index: SkillIndex,
  places: SkillPlaces,
  id: string,
  action: 'copy' | 'move',
  to: string,
  checkout = 0,
  ops: TreeOps = REAL_OPS,
): SkillMoveResponse {
  const plan = planMove(index, places, id, action, to, checkout);
  if (plan.refusal) throw refuse(plan.refusal);
  const s = findOrFail(index, id);
  const dest = destinationDir(places, to, checkout);
  if (!dest || !plan.to) throw refuse('unknownDestination');
  mkdirSync(dest.dir, { recursive: true });
  const roots = skillRoots(places);
  const destReal = realOrNull(dest.dir);
  if (!destReal || !realRootsOf(roots).includes(destReal)) throw refuse('unknownDestination');
  const target = join(destReal, s.folder);
  if (taken(target)) throw refuse('exists');
  if (action === 'copy') {
    if (!s.root) throw refuse('broken');
    copyTree(s.root, target, ops);
  } else if (isLink(s.path)) {
    moveLink(s.path, target);
  } else {
    moveTree(s.path, target, realRootsOf(roots), ops);
  }
  return { id: idOf(dest.key, `skills/${s.folder}`), from: s.path, to: join(dest.dir, s.folder) };
}

// ------------------------------------------------------------------- trash

interface StoredEntry {
  id: string;
  skillId: string;
  name: string;
  format: 'skill' | 'command';
  from: string;
  source: string;
  sourceName: string | null;
  at: number;
  link: string | null;
}

const entryDir = (id: string) => join(skillsTrashDir(), id);

function readEntry(id: string): StoredEntry | null {
  if (!ENTRY_ID.test(id)) return null;
  try {
    const raw = JSON.parse(readFileSync(join(entryDir(id), 'entry.json'), 'utf8')) as StoredEntry;
    return raw && raw.id === id && typeof raw.from === 'string' ? raw : null;
  } catch {
    return null;
  }
}

const publicEntry = (e: StoredEntry, days: number): SkillTrashEntry => ({
  id: e.id,
  name: e.name,
  format: e.format,
  from: e.from,
  source: e.source,
  sourceName: e.sourceName,
  at: e.at,
  link: e.link,
  expiresAt: e.at + days * DAY,
});

/** What the trash holds, newest first. */
export function listSkillsTrash(days: number): SkillTrashEntry[] {
  let names: string[] = [];
  try {
    names = readdirSync(skillsTrashDir());
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const e = readEntry(name);
      return e ? [publicEntry(e, days)] : [];
    })
    .sort((a, b) => b.at - a.at);
}

/** Deletes a skill: moves its folder (a link: only the link) into the trash, noting where it was. */
export function deleteSkill(
  index: SkillIndex,
  places: SkillPlaces,
  id: string,
  days: number,
  now = Date.now(),
  ops: TreeOps = REAL_OPS,
): SkillTrashEntry {
  const s = findOrFail(index, id);
  const refusal = skillActions(s, places).delete;
  if (refusal) throw refuse(refusal);
  const link = isLink(s.path) ? resolve(dirname(s.path), readlinkSync(s.path)) : null;
  const entry: StoredEntry = {
    id: `${now}-${randomBytes(4).toString('hex')}`,
    skillId: s.id,
    name: s.name,
    format: s.format,
    from: s.path,
    source: s.source.key,
    sourceName: s.source.kind === 'project' ? s.source.name : null,
    at: now,
    link,
  };
  const dir = entryDir(entry.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'entry.json'), `${JSON.stringify(entry, null, 2)}\n`);
  try {
    if (link) unlinkSync(s.path);
    else moveTree(s.path, join(dir, 'item'), realRootsOf(skillRoots(places)), ops);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return publicEntry(entry, days);
}

/** Puts a trash entry back where it was; refused when something of that name is there again. */
export function restoreSkill(places: SkillPlaces, entryId: string): SkillRestoreResponse {
  const e = readEntry(entryId);
  if (!e) throw new SkillActionError('no such entry in the trash', 404);
  if (taken(e.from)) throw refuse('exists');
  // Back only into a skills folder Vitrine knows now (the project may be gone).
  const roots = skillRoots(places).filter((r) => r.key === e.source);
  const root = roots.find((r) => within(r.path, dirname(e.from)) || r.path === dirname(e.from));
  if (!root) throw refuse('gone');
  mkdirSync(dirname(e.from), { recursive: true });
  const real = realOrNull(root.path);
  const parent = realOrNull(dirname(e.from));
  if (!real || !parent || !within(real, parent)) throw refuse('gone');
  const dir = entryDir(e.id);
  if (e.link) symlinkSync(e.link, e.from);
  else moveTree(join(dir, 'item'), e.from, [realOrNull(skillsTrashDir()) ?? skillsTrashDir()]);
  rmSync(dir, { recursive: true, force: true });
  return { id: e.skillId, path: e.from };
}

/** Removes one trash entry for good. */
export function emptySkillsTrashEntry(entryId: string): void {
  if (!readEntry(entryId)) throw new SkillActionError('no such entry in the trash', 404);
  const trash = realOrNull(skillsTrashDir());
  if (!trash) throw new SkillActionError('no such entry in the trash', 404);
  removeInside(join(trash, entryId), [trash]);
}

/** The hourly sweep: entries older than `days` go for good. Returns how many went. */
export function sweepSkillsTrash(days: number, now = Date.now()): number {
  const trash = realOrNull(skillsTrashDir());
  if (!trash) return 0;
  let gone = 0;
  for (const name of readdirSync(trash)) {
    const e = readEntry(name);
    if (!e || e.at + days * DAY > now) continue;
    removeInside(join(trash, name), [trash]);
    gone++;
  }
  return gone;
}

/** How many entries the trash holds. */
export const skillsTrashCount = () => listSkillsTrash(1).length;
