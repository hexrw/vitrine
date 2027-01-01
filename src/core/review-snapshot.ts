// What a session's changes looked like when the owner reviewed them, and what changed since
// (docs/reviews.md). Of each repository the state is one git tree: the commit the session stands on
// with its uncommitted files put in. It is made with an index of its own and written to an object
// folder of Vitrine's (reviews/<session>/objects in the data folder), which borrows the
// repository's objects, so the repository gains no commit, ref, stash, object or index, and a
// running session notices nothing. `reviews.ts` says when one is taken and what it is for.
//
// What a page only looks at goes to a scratch folder, gone once the answer is ready: a read keeps
// nothing. Files over FILE_MAX are left out and counted.
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { DiffFile, ReviewSince } from '../shared/types.ts';
import { diffFiles, type GitResult, git, type Plan } from './diff.ts';
import { homeDir } from './paths.ts';

/** One repository as it was looked at. */
export interface ReviewSnapshot {
  /** Its folder. */
  top: string;
  tree: string;
  /** The session's files in it then. */
  paths: string[];
  /** Files too large to keep, not readable, refused by git, or past as many new ones as are listed. */
  leftOut: number;
}

const FILE_MAX = 5 << 20;
/** How often the files are given to git when it refuses one, and its exit then. */
const TRIES = 40;
const REFUSED = 128;
const SCRATCH = '.now-';
const SCRATCH_MS = 3_600_000;
const SESSION_ID = /^[\w-][\w.-]{0,99}$/;
/** Lines this near to a comment's count as next to it: as many as git shows around a change. */
const BESIDE = 3;

const reviewsDir = () => join(homeDir(), 'reviews');

const privateDir = (path: string): string => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
};

/** Where the objects of a session's reviews are; made when `make` says so. */
export function reviewObjects(sessionId: string, make = false): string {
  if (!SESSION_ID.test(sessionId)) throw new Error('not a session id');
  const dir = join(reviewsDir(), sessionId, 'objects');
  return make ? privateDir(dir) : dir;
}

/** Runs `fn` with a folder for objects nobody keeps. */
export async function withScratch<T>(fn: (objects: string) => Promise<T>): Promise<T> {
  const root = privateDir(reviewsDir());
  // One left by a process that stopped half-way.
  for (const name of readdirSync(root)) {
    if (!name.startsWith(SCRATCH)) continue;
    const path = join(root, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > SCRATCH_MS) rmSync(path, { recursive: true });
    } catch {
      // Gone already.
    }
  }
  const dir = mkdtempSync(join(root, SCRATCH));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Folders in one variable, as git reads them: one with a colon or a quote goes in quotes. */
const folders = (paths: readonly string[]) =>
  paths.map((p) => (/[":\n]/.test(p) ? JSON.stringify(p) : p)).join(':');

/** The environment that lets a reading command find what Vitrine kept; a restored store has none. */
export const keptObjects = (...objects: string[]): Record<string, string> => ({
  GIT_ALTERNATE_OBJECT_DIRECTORIES: folders(objects.filter((o) => existsSync(o))),
});

const onDisk = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/** Whether the file can go in: there, readable and not too large. A missing one is a removal. */
function fits(path: string): boolean {
  try {
    const st = lstatSync(path);
    if (!st.isFile()) return true;
    if (st.size > FILE_MAX) return false;
    accessSync(path, constants.R_OK);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/**
 * The tree of the session's files in one repository as they stand now, written to `objects`; null
 * when git cannot say. The index is a file beside those objects, and never split: a split one
 * writes its shared half into the repository.
 */
export async function takeSnapshot(plan: Plan, objects: string): Promise<ReviewSnapshot | null> {
  const { top } = plan;
  if (plan.state !== 'ready' || !top) return null;
  const at = plan.checkout ?? top;
  const tip = plan.checkout ? 'HEAD' : (plan.headSha ?? 'HEAD');
  const where = await git(at, ['rev-parse', '--git-path', 'objects']);
  if (where.code !== 0) return null;
  const own = resolve(at, where.out.toString('utf8').replace(/\n$/, ''));
  const index = join(mkdtempSync(join(objects, 'index-')), 'index');
  const env = {
    GIT_OBJECT_DIRECTORY: objects,
    GIT_INDEX_FILE: index,
    ...keptObjects(own),
  };
  const run = (args: string[], input?: string): Promise<GitResult> => git(at, args, { env, input });
  const paths = new Set<string>();
  for (const f of [...plan.files, ...plan.uncommitted]) {
    paths.add(f.path);
    if (f.oldPath && f.status === 'renamed') paths.add(f.oldPath);
  }
  try {
    const read = await run(['-c', 'core.splitIndex=false', 'read-tree', tip]);
    if (read.code !== 0) return null;
    let leftOut = plan.unlisted;
    const gone: string[] = [];
    const changed: string[] = [];
    for (const f of plan.uncommitted) {
      // A repository inside this one is listed as a folder, and its files are not this one's.
      if (f.path.endsWith('/')) continue;
      if (f.oldPath && f.status === 'renamed') gone.push(f.oldPath);
      if (f.status === 'deleted') gone.push(f.path);
      else if (!fits(join(at, f.path))) leftOut += 1;
      else changed.push(f.path);
    }
    const names = (paths: readonly string[]) => paths.map((p) => `${p}\0`).join('');
    // By name alone, before the rest: where a link took a folder's place, git refuses to look.
    if (gone.length > 0) {
      const removed = await run(['update-index', '-z', '--force-remove', '--stdin'], names(gone));
      if (removed.code !== 0) return null;
    }
    // One file git refuses leaves that one out, and not all: it is found by halves.
    let tries = TRIES;
    const put = async (paths: readonly string[]): Promise<boolean> => {
      if (paths.length === 0) return true;
      if (tries-- <= 0) return false;
      const added = await run(
        [
          '-c',
          'core.safecrlf=false',
          'update-index',
          '-z',
          '--add',
          '--remove',
          '--replace',
          '--stdin',
        ],
        names(paths),
      );
      if (added.code === 0) return true;
      if (added.code !== REFUSED) return false;
      if (paths.length === 1) {
        leftOut += 1;
        return true;
      }
      const half = paths.length >> 1;
      return (await put(paths.slice(0, half))) && put(paths.slice(half));
    };
    if (!(await put(changed))) return null;
    const wrote = await run(['write-tree', '--missing-ok']);
    const tree = wrote.out.toString('utf8').trim();
    if (wrote.code !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return null;
    return { top, tree, paths: [...paths].sort(), leftOut };
  } finally {
    rmSync(resolve(index, '..'), { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------- compared

/**
 * The session's files (then or now) that differ between two snapshots; null when git cannot say.
 * `checkout`: the folder the second one was made from, when its files stand there.
 */
export async function filesSince(
  then: ReviewSnapshot,
  now: ReviewSnapshot,
  env: Record<string, string>,
  checkout: string | null,
): Promise<DiffFile[] | null> {
  const files = await diffFiles(now.top, [then.tree, now.tree], env);
  const ours = new Set([...then.paths, ...now.paths]);
  return (
    files?.filter(
      (f) =>
        (ours.has(f.path) || (f.oldPath && ours.has(f.oldPath))) &&
        // One that was left out now is there still.
        !(f.status === 'deleted' && checkout && onDisk(join(checkout, f.path))),
    ) ?? null
  );
}

/** git's ids of files in trees or commits (`<tree>:<path>`), in order; null for one that is not there. */
export async function blobsOf(
  top: string,
  specs: readonly string[],
  env: Record<string, string>,
): Promise<(string | null)[]> {
  // One name a line: a path with a line break in it is not asked for.
  const asked = specs.map((s) => (s.includes('\n') ? '-' : s));
  if (asked.length === 0) return [];
  const r = await git(top, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    env,
    input: `${asked.join('\n')}\n`,
  });
  if (r.code !== 0) return specs.map(() => null);
  const lines = r.out.toString('utf8').split('\n');
  return specs.map((_, i) => /^([0-9a-f]{40,64}) blob$/.exec(lines[i] ?? '')?.[1] ?? null);
}

export interface Hunk {
  from: number;
  lines: number;
  to: number;
  come: number;
}

/** The places of a diff without context (`-U0`). */
export function hunksOf(diff: string): Hunk[] {
  const out: Hunk[] = [];
  for (const line of diff.split('\n')) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m) {
      out.push({
        from: Number(m[1]),
        lines: Number(m[2] ?? 1),
        to: Number(m[3]),
        come: Number(m[4] ?? 1),
      });
    }
  }
  return out;
}

/**
 * What became of the lines `from` to `to` through those changes: `changed` when one of them went or
 * a line came between them, `beside` when only something next to them did, and the first one's
 * place now when they stand.
 */
export function linesSince(
  hunks: readonly Hunk[],
  from: number,
  to: number,
): { since: 'changed' | 'beside' | 'same'; line: number | null } {
  let moved = 0;
  let beside = false;
  for (const h of hunks) {
    // Nothing went: what came stands after line `from`.
    const first = h.lines === 0 ? h.from + 1 : h.from;
    const end = h.lines === 0 ? h.from : h.from + h.lines - 1;
    const inside = h.lines === 0 ? first > from && first <= to : first <= to && end >= from;
    if (inside) return { since: 'changed', line: null };
    if (first <= from) {
      moved += h.come - h.lines;
      beside ||= from - end <= BESIDE;
    } else beside ||= first - to <= BESIDE;
  }
  return { since: beside ? 'beside' : 'same', line: from + moved };
}

export interface Placed {
  path: string;
  side: 'new' | 'old';
  from: number | null;
  to: number | null;
  blob: string | null;
}

/**
 * For each comment, what became of its lines up to `tree`, and where they stand now. `checkout`: the
 * folder that tree was made from, when its files stand there.
 */
export async function commentsSince(
  top: string,
  tree: string,
  comments: readonly Placed[],
  env: Record<string, string>,
  checkout: string | null,
): Promise<{ since: ReviewSince; line: number | null }[]> {
  const now = await blobsOf(
    top,
    comments.map((c) => `${tree}:${c.path}`),
    env,
  );
  const diffs = new Map<string, Promise<Hunk[] | null>>();
  const between = (a: string, b: string) => {
    const key = `${a} ${b}`;
    const known = diffs.get(key);
    if (known) return known;
    const fresh = git(top, ['diff', '-U0', '--no-ext-diff', '--no-textconv', '--no-color', a, b], {
      env,
    }).then((r) => (r.code === 0 && !r.truncated ? hunksOf(r.out.toString('utf8')) : null));
    diffs.set(key, fresh);
    return fresh;
  };
  const out: { since: ReviewSince; line: number | null }[] = [];
  for (const [i, c] of comments.entries()) {
    const blob = now[i] ?? null;
    const old = c.side === 'old';
    if (!c.blob) {
      // Lines looked for and not found; or a file that was not there, or was left out, and is so now.
      const still = c.from === null && !blob;
      const there = checkout !== null && onDisk(join(checkout, c.path));
      out.push({ since: !still ? 'changed' : there ? 'unknown' : 'same', line: null });
    } else if (!blob) out.push({ since: old ? 'same' : 'gone', line: null });
    else if (c.from === null || c.to === null)
      out.push({ since: c.blob === blob ? 'same' : 'changed', line: null });
    else {
      const hunks = c.blob === blob ? [] : await between(c.blob, blob);
      if (!hunks) {
        out.push({ since: 'unknown', line: null });
        continue;
      }
      const found = linesSince(hunks, c.from, c.to);
      // Lines that were removed: what matters is whether they came back.
      if (old) out.push({ since: found.line === null ? 'same' : 'changed', line: null });
      else out.push(found);
    }
  }
  return out;
}
