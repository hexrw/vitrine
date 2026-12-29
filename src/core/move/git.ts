// A session's git work as a move between two computers carries it (nothing is ever pushed: a push
// publishes, and a move does not). The commits no remote has, and the work that is not committed,
// travel in one git bundle: the index and the files as they are become two commits on a private
// ref, refs/vitrine/move/<id>, made through an index of their own, so the person's branch, index,
// stash and files are not touched. There they are put back as uncommitted work: `git status` says
// the same as here.
//
// The files go as their raw bytes (no filter, no line-end conversion on the way), so what arrives
// is what lay on the disk. Ignored files are left out and listed with their sizes, `.env` and its
// like apart; one of those goes only when it is named.
//
// Where the work goes there is worked out before anything is done (placeGit) and written down
// first: undoGit needs nothing else, however far the unpack got.
import { copyFileSync, mkdtempSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { gitAct, gitEnv, gitRead, gitReadEnv, gitTreeEnv, SUBMODULES_SHUT } from '../git.ts';
import { type Ran, runCommand } from '../run.ts';
import { envLike, isHomeFolder, type Sized, sizeOf } from './folder.ts';
import {
  checkPart,
  insidePath,
  MoveError,
  type Part,
  packTree,
  partOf,
  present,
  readTree,
  twinNames,
  unpackTree,
} from './parts.ts';

const READ_MS = 60_000;
/** A bundle, a checkout and a fetch of a large repository. */
const WORK_MS = 15 * 60_000;
/** Lists of files are read whole. */
const LIST_BYTES = 256 << 20;
/** How much of the command line the paths of one command may take. */
const ARGS_BYTES = 64_000;
/** Blobs are read into memory together up to this; a larger one goes straight to its file. */
const BLOBS_BYTES = 8 << 20;

const REFS = 'refs/vitrine/move';
/** Who the two commits are by: nobody's name goes into them. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Vitrine',
  GIT_AUTHOR_EMAIL: 'vitrine@localhost',
  GIT_COMMITTER_NAME: 'Vitrine',
  GIT_COMMITTER_EMAIL: 'vitrine@localhost',
};

// ------------------------------------------------------------------ running git

interface GitOptions {
  env?: Record<string, string>;
  stdin?: Uint8Array;
  timeoutMs?: number;
  /** The owner's own act there: the repository's hooks, filters and remotes take part. */
  act?: boolean;
}

/** Vitrine's own command: none of the repository's programs runs. */
const git = (cwd: string, args: readonly string[], options: GitOptions = {}): Promise<Ran> =>
  runCommand((options.act ? gitAct : gitRead)(args), {
    cwd,
    env: { ...(options.act ? gitEnv() : gitReadEnv()), ...options.env },
    timeoutMs: options.timeoutMs ?? READ_MS,
    maxBytes: LIST_BYTES,
    ...(options.stdin ? { stdin: options.stdin } : {}),
  });

const why = (ran: Ran): string =>
  ran.failed ??
  (ran.timedOut
    ? 'it took too long'
    : ran.err.trim().split('\n').slice(-3).join(' ').slice(0, 400));

/** Its output; `git-failed` with git's own words when it fails. */
async function must(cwd: string, args: readonly string[], options: GitOptions = {}) {
  const ran = await git(cwd, args, options);
  if (ran.code !== 0) {
    const name = args.find((arg) => /^[a-z][a-z-]*$/.test(arg));
    throw new MoveError('git-failed', `git ${name} failed in ${cwd}: ${why(ran)}`);
  }
  return ran.out;
}

/** Its output without the last line's end; null when it fails. */
async function ask(cwd: string, args: readonly string[], options: GitOptions = {}) {
  const ran = await git(cwd, args, options);
  return ran.code === 0 ? ran.out.replace(/\n$/, '') : null;
}

const parts = (text: string): string[] => text.split('\0').filter((p) => p !== '');
const nul = (paths: readonly string[]) => Buffer.from(paths.map((p) => `${p}\0`).join(''));

/** The paths in groups that fit a command line each. */
function* inGroups(paths: readonly string[]): Generator<string[]> {
  let group: string[] = [];
  let size = 0;
  for (const path of paths) {
    const bytes = Buffer.byteLength(path) + 1;
    if (group.length > 0 && size + bytes > ARGS_BYTES) {
      yield group;
      group = [];
      size = 0;
    }
    group.push(path);
    size += bytes;
  }
  if (group.length > 0) yield group;
}

// ------------------------------------------------------------------ what a folder holds

export interface StatusEntry {
  path: string;
  /** Two letters, the index and the files, as `git status --porcelain=v2` writes them; `??` untracked. */
  xy: string;
  /** Git sees a submodule here. */
  submodule: boolean;
}

/** `git status --porcelain=v2 -z --no-renames` read; an unmerged path is `UU` and the like. */
export function readStatus(text: string): StatusEntry[] {
  const out: StatusEntry[] = [];
  for (const line of parts(text)) {
    const kind = line[0];
    if (kind === '?') out.push({ path: line.slice(2), xy: '??', submodule: false });
    if (kind !== '1' && kind !== 'u') continue;
    // `1 XY sub mH mI mW hH hI path`; an unmerged one has three modes and hashes, then the path.
    const fields = line.split(' ');
    const path = fields.slice(kind === '1' ? 8 : 10).join(' ');
    const xy = fields[1] ?? '';
    out.push({ path, xy, submodule: (fields[2] ?? 'N')[0] === 'S' });
  }
  return out;
}

/** The status of a repository's files, a submodule not looked into. */
async function statusOf(top: string): Promise<string> {
  const env = await gitTreeEnv(top);
  if (!env) throw new MoveError('git-failed', `git’s settings in ${top} cannot be read`);
  return must(
    top,
    ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=all', SUBMODULES_SHUT],
    { env, timeoutMs: WORK_MS },
  );
}

/** Its lines in one order, a repository inside it left out: it does not travel. */
const statusLines = (text: string) =>
  parts(text)
    .filter((line) => !(line.startsWith('? ') && line.endsWith('/')))
    .sort();

export interface Blocked {
  code: 'under-way' | 'submodule' | 'no-commit' | 'lfs' | 'home-folder';
  why: string;
}

/** What a move has to know of a folder in a git repository; read only. */
export interface GitFacts {
  kind: 'git';
  /** The working tree's root, its links followed, and the session's folder inside it ('': the root). */
  top: string;
  sub: string;
  /** A linked worktree, not the repository's main checkout. */
  worktree: boolean;
  /** Null when no branch is checked out (a detached HEAD). */
  branch: string | null;
  head: string;
  /** The remote named origin, without a login in it; null when there is none. */
  origin: string | null;
  /** Commits no remote has. */
  unpushed: number;
  staged: number;
  changed: number;
  untracked: number;
  /** The size of the changed and untracked files. */
  bytes: number;
  /** Untracked files that go and look as if they held secrets. */
  secrets: string[];
  /** Left out: ignored files and folders with their sizes, `.env` and its like apart. */
  ignored: Sized[];
  env: Sized[];
  /** Repositories inside it that are not its own (another worktree, a clone): they stay. */
  nested: string[];
  /** Files git was told not to look at (assume-unchanged, skip-worktree): changes in them stay. */
  hidden: string[];
  /** Submodules: there they are to be fetched anew. */
  submodules: string[];
  stashes: number;
  /** Files of which one is changed or new and whose names a Mac's disk takes for one (twinNames). */
  twins: string[][];
  blocked: Blocked[];
}

/** What is under way in a repository, by the file git keeps of it. */
const UNDER_WAY: readonly [file: string, what: string][] = [
  ['rebase-merge', 'a rebase'],
  ['rebase-apply', 'a rebase'],
  ['MERGE_HEAD', 'a merge'],
  ['CHERRY_PICK_HEAD', 'a cherry-pick'],
  ['REVERT_HEAD', 'a revert'],
  ['BISECT_LOG', 'a bisect'],
];

const withoutLogin = (url: string) => url.replace(/^(\w+:\/\/)[^/@]*@/, '$1');

/** A folder's repository: its root and git's own folder of it; null when it lies in none. */
async function rootOf(
  folder: string,
): Promise<{ top: string; gitDir: string; linked: boolean } | null> {
  const top = await ask(folder, ['rev-parse', '--show-toplevel']);
  const gitDir = await ask(folder, ['rev-parse', '--absolute-git-dir']);
  const common = await ask(folder, ['rev-parse', '--git-common-dir']);
  if (!top || !gitDir || !common) return null;
  const linked = realpathSync(gitDir) !== realpathSync(resolve(folder, common));
  return { top: realpathSync(top), gitDir, linked };
}

/** The submodules of a repository, from its index. */
const submodulesOf = async (top: string): Promise<{ path: string; commit: string }[]> =>
  parts(await must(top, ['ls-files', '-s', '-z']))
    .filter((line) => line.startsWith('160000 '))
    .map((line) => ({
      commit: line.split(' ')[1] ?? '',
      path: line.slice(line.indexOf('\t') + 1),
    }));

/**
 * Why a submodule keeps the work here: it holds changes, another commit than the repository names,
 * or one no remote has. Each is asked in its own folder, where its own settings are shut out too.
 */
async function submoduleChanges(top: string, depth = 0): Promise<string[]> {
  if (depth > 5) return [];
  const found: string[] = [];
  for (const { path, commit } of await submodulesOf(top)) {
    const at = join(top, path);
    if (!present(join(at, '.git'))) continue;
    const head = await ask(at, ['rev-parse', 'HEAD']);
    const changes = statusLines(await statusOf(at)).length > 0;
    const own = await ask(at, ['rev-list', '--max-count=1', 'HEAD', '--not', '--remotes']);
    if (head !== commit || changes || own) found.push(path);
    else found.push(...(await submoduleChanges(at, depth + 1)).map((p) => `${path}/${p}`));
  }
  return found;
}

/** Files of commits no remote has that Git LFS keeps: a bundle holds their names only. */
async function lfsFiles(top: string): Promise<string[]> {
  const log = ['log', '--format=', '--name-only', '-z', 'HEAD', '--not', '--remotes'];
  const paths = [...new Set(parts(await must(top, log, { timeoutMs: WORK_MS })))];
  if (paths.length === 0) return [];
  const said = parts(
    await must(top, ['check-attr', '-z', '--stdin', 'filter'], { stdin: nul(paths) }),
  );
  const found: string[] = [];
  for (let i = 0; i + 2 < said.length; i += 3) if (said[i + 2] === 'lfs') found.push(said[i] ?? '');
  return found;
}

const some = (paths: readonly string[]): string =>
  paths.length > 3
    ? `${paths.slice(0, 3).join(', ')} and ${paths.length - 3} more`
    : paths.join(', ');

/**
 * Paths that left the index and are no file of their own: git names none of them as untracked. A
 * Mac's disk may still answer to one, by the new name of a file renamed in its case alone.
 */
function goneOf(status: readonly StatusEntry[]): Set<string> {
  const untracked = new Set(status.filter((e) => e.xy === '??').map((e) => e.path));
  return new Set(
    status.filter((e) => e.xy[0] === 'D' && !untracked.has(e.path)).map((e) => e.path),
  );
}

/** The twins of a working tree of which one goes as changed or new work, each a file of its own. */
async function twinsOf(top: string, work: readonly StatusEntry[]): Promise<string[][]> {
  const gone = goneOf(work);
  const going = new Set(work.map((e) => e.path).filter((path) => !gone.has(path)));
  const tracked = parts(await must(top, ['ls-files', '-z'], { timeoutMs: WORK_MS }));
  const found: string[][] = [];
  for (const names of twinNames([...tracked, ...going])) {
    if (!names.some((path) => going.has(path))) continue;
    const own = new Map<string, string>();
    for (const path of names) {
      const st = await lstat(join(top, path)).catch(() => null);
      if (st) own.set(fileKey(st), path);
    }
    if (own.size > 1) found.push([...own.values()]);
  }
  return found;
}

/** What a folder's git work is, and what stands in the way of moving it; null: no repository. */
export async function gitFacts(folder: string): Promise<GitFacts | null> {
  const root = await rootOf(folder);
  if (!root) return null;
  const { top, gitDir, linked } = root;
  const blocked: Blocked[] = [];
  if (isHomeFolder(top)) {
    blocked.push({ code: 'home-folder', why: `The repository is your home folder: ${top}` });
  }
  const head = await ask(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (!head) {
    blocked.push({
      code: 'no-commit',
      why: 'The repository has no commit yet: make the first one',
    });
  }
  const status = blocked.length > 0 ? [] : readStatus(await statusOf(top));
  const under = UNDER_WAY.find(([file]) => present(join(gitDir, file)))?.[1];
  if (under)
    blocked.push({ code: 'under-way', why: `${under} is under way: finish it or stop it` });
  else if (status.some((e) => /U|AA|DD/.test(e.xy))) {
    blocked.push({ code: 'under-way', why: 'Files with conflicts wait to be solved' });
  }
  const listed = head && blocked.length === 0;
  const changedSubmodules = listed ? await submoduleChanges(top) : [];
  if (changedSubmodules.length > 0) {
    const which = some(changedSubmodules);
    blocked.push({ code: 'submodule', why: `A submodule holds work of its own: ${which}` });
  }
  const lfs = listed ? await lfsFiles(top) : [];
  if (lfs.length > 0) {
    blocked.push({
      code: 'lfs',
      why: `Commits that are not pushed hold files Git LFS keeps on this computer: ${some(lfs)}`,
    });
  }
  const isNested = (e: StatusEntry) => e.xy === '??' && e.path.endsWith('/');
  const work = status.filter((e) => !isNested(e) && !e.submodule);
  let bytes = 0;
  for (const { path } of work) bytes += (await lstat(join(top, path)).catch(() => null))?.size ?? 0;
  const left = head
    ? parts(
        await must(
          top,
          ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
          { timeoutMs: WORK_MS },
        ),
      )
    : [];
  const sized: Sized[] = [];
  for (const path of left) sized.push({ path, ...(await sizeOf(join(top, path))) });
  sized.sort((a, b) => b.bytes - a.bytes);
  const flagged = head ? parts(await must(top, ['ls-files', '-v', '-z'])) : [];
  const untracked = work.filter((e) => e.xy === '??');
  const origin = await ask(top, ['config', '--get', 'remote.origin.url']);
  const unpushed = head
    ? await ask(top, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])
    : null;
  return {
    kind: 'git',
    top,
    sub: relative(top, realpathSync(folder)),
    worktree: linked,
    branch: await ask(top, ['symbolic-ref', '--short', '-q', 'HEAD']),
    head: head ?? '',
    origin: origin ? withoutLogin(origin) : null,
    unpushed: Number(unpushed ?? 0),
    staged: work.filter((e) => e.xy !== '??' && e.xy[0] !== '.').length,
    changed: work.filter((e) => e.xy !== '??' && e.xy[1] !== '.').length,
    untracked: untracked.length,
    bytes,
    secrets: untracked.filter((e) => envLike(e.path)).map((e) => e.path),
    ignored: sized.filter((f) => !envLike(f.path)),
    env: sized.filter((f) => envLike(f.path)),
    nested: status.filter(isNested).map((e) => e.path),
    // `H` is a file git looks at; a small letter or an S one it was told not to.
    hidden: flagged
      .filter((line) => /^[a-zS] /.test(line) && present(join(top, line.slice(2))))
      .map((line) => line.slice(2)),
    submodules: head ? (await submodulesOf(top)).map((s) => s.path) : [],
    stashes: ((await ask(top, ['stash', 'list', '--format=%H'])) ?? '').split('\n').filter(Boolean)
      .length,
    twins: head ? await twinsOf(top, work) : [],
    blocked,
  };
}

// ------------------------------------------------------------------ the work as two commits

/** A working tree as it stands: its commit, its index and its files. */
export interface WorkState {
  branch: string | null;
  head: string;
  /** The commit whose tree is the index (its parent is `head`), and the one whose tree is the files. */
  index: string;
  files: string;
  indexTree: string;
  filesTree: string;
  /** Files only announced to the index (`git add -N`), which no tree can say. */
  intent: string[];
}

const ZERO = (like: string) => '0'.repeat(like.length);

/**
 * Each path's content stored as it is on the disk, a link as where it points; its mode and blob, or
 * null for one that is not there or is `gone` (goneOf).
 */
async function storeRaw(
  top: string,
  paths: readonly string[],
  gone: ReadonlySet<string>,
): Promise<Map<string, { mode: string; blob: string } | null>> {
  const found = new Map<string, { mode: string; blob: string } | null>();
  const files: { path: string; mode: string }[] = [];
  for (const path of paths) {
    const st = gone.has(path) ? null : await lstat(join(top, path)).catch(() => null);
    if (st?.isFile()) files.push({ path, mode: st.mode & 0o100 ? '100755' : '100644' });
    else if (st?.isSymbolicLink()) {
      const stdin = Buffer.from(readlinkSync(join(top, path)));
      const blob = (await must(top, ['hash-object', '-w', '--stdin'], { stdin })).trim();
      found.set(path, { mode: '120000', blob });
    } else found.set(path, null);
  }
  const modes = new Map(files.map((f) => [f.path, f.mode]));
  for (const group of inGroups(files.map((f) => f.path))) {
    const args = ['hash-object', '-w', '--no-filters', '--', ...group];
    const blobs = (await must(top, args, { timeoutMs: WORK_MS })).trim().split('\n');
    for (const [i, path] of group.entries()) {
      found.set(path, { mode: modes.get(path) ?? '100644', blob: blobs[i] ?? '' });
    }
  }
  return found;
}

/**
 * The state of a working tree as commits under `ref`, made through an index of their own: the
 * person's branch, index, stash and files stay as they are. `still-written` when the files change
 * meanwhile.
 */
async function keepState(top: string, ref: string): Promise<WorkState & { status: string }> {
  const head = await must(top, ['rev-parse', 'HEAD^{commit}']).then((s) => s.trim());
  const status = await statusOf(top);
  const entries = readStatus(status).filter((e) => !e.submodule && !e.path.endsWith('/'));
  const own = resolve(top, (await must(top, ['rev-parse', '--git-path', 'index'])).trim());
  const scratch = mkdtempSync(join(tmpdir(), 'vitrine-move-index-'));
  try {
    const env = { ...gitReadEnv(), ...IDENTITY, GIT_INDEX_FILE: join(scratch, 'index') };
    if (present(own)) copyFileSync(own, env.GIT_INDEX_FILE);
    const indexTree = (await must(top, ['write-tree'], { env })).trim();
    const raw = await storeRaw(
      top,
      entries.map((e) => e.path),
      goneOf(entries),
    );
    const info = [...raw].map(([path, at]) =>
      at ? `${at.mode} ${at.blob}\t${path}\0` : `0 ${ZERO(head)}\t${path}\0`,
    );
    await must(top, ['read-tree', indexTree], { env });
    await must(top, ['update-index', '-z', '--index-info'], {
      env,
      stdin: Buffer.from(info.join('')),
    });
    const filesTree = (await must(top, ['write-tree'], { env })).trim();
    const commit = async (tree: string, parent: string, message: string) =>
      (await must(top, ['commit-tree', tree, '-p', parent, '-m', message], { env })).trim();
    const index = await commit(indexTree, head, 'The index');
    const files = await commit(filesTree, index, 'The files');
    if ((await statusOf(top)) !== status) {
      throw new MoveError('still-written', `the files in ${top} change while they are packed`);
    }
    await must(top, ['-c', 'core.logAllRefUpdates=false', 'update-ref', ref, files]);
    return {
      branch: await ask(top, ['symbolic-ref', '--short', '-q', 'HEAD']),
      head,
      index,
      files,
      indexTree,
      filesTree,
      intent: entries.filter((e) => e.xy === '.A').map((e) => e.path),
      status,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const dropRef = (top: string, ref: string) => git(top, ['update-ref', '-d', ref]);

// ------------------------------------------------------------------ pack

export const BUNDLE_PART = 'work.bundle';
export const TAKEN_PART = 'work-taken.tar';

export interface GitPack {
  kind: 'git';
  moveId: string;
  bundle: Part;
  /** The ignored files that were named to go; null when none were. */
  taken: Part | null;
  /** The working tree's root here, and the session's folder inside it ('': the root). */
  top: string;
  sub: string;
  origin: string | null;
  /** The branch's own remote branch, such as origin/feature. */
  upstream: string | null;
  work: WorkState;
  /** `git status --porcelain=v2 -z` here. */
  status: string;
}

export const moveRef = (moveId: string) => `${REFS}/${moveId}`;

/**
 * Packs a folder's git work into `dir`: one bundle with the commits no remote has and the work
 * that is not committed. Refused as gitFacts says (`blocked`). `take`: the files of its `env` list
 * the person wants along. Leaves nothing in the repository but loose objects git clears by itself;
 * a private ref a crash left goes with dropMoveRefs.
 */
export async function packGit({
  folder,
  dir,
  moveId,
  take = [],
}: {
  folder: string;
  dir: string;
  moveId: string;
  take?: readonly string[];
}): Promise<GitPack> {
  const facts = await gitFacts(folder);
  if (!facts) throw new MoveError('git-failed', `${folder} is in no git repository`);
  const [first] = facts.blocked;
  if (first) throw new MoveError(first.code, first.why);
  const unknown = take.find((path) => !facts.env.some((f) => f.path === path));
  if (unknown) throw new MoveError('damaged', `not a file that was left out: ${unknown}`);
  const { top, branch } = facts;
  const ref = moveRef(moveId);
  try {
    const { status, ...work } = await keepState(top, ref);
    const bundle = join(dir, BUNDLE_PART);
    await must(top, ['bundle', 'create', '-q', bundle, ref, '--not', '--remotes'], {
      timeoutMs: WORK_MS,
    });
    await chmod(bundle, 0o600);
    const taken =
      take.length > 0
        ? await packTree(
            dir,
            TAKEN_PART,
            take.map((path) => ({ from: join(top, path), as: path })),
          )
        : null;
    return {
      kind: 'git',
      moveId,
      bundle: await partOf(dir, BUNDLE_PART),
      taken: taken?.part ?? null,
      top,
      sub: facts.sub,
      origin: facts.origin,
      upstream: branch
        ? await ask(top, [
            'rev-parse',
            '--abbrev-ref',
            '--symbolic-full-name',
            `${branch}@{upstream}`,
          ])
        : null,
      work,
      status,
    };
  } finally {
    await dropRef(top, ref);
  }
}

/** Takes away the private refs of a move from a repository; none there is no error. */
export async function dropMoveRefs(folder: string, moveId: string): Promise<void> {
  const root = await rootOf(folder);
  if (!root) return;
  await dropRef(root.top, moveRef(moveId));
  await dropRef(root.top, `${moveRef(moveId)}-before`);
}

// ------------------------------------------------------------------ where it goes there

/** Where git work goes there, written down before anything is done. */
export interface GitArrival {
  kind: 'git';
  moveId: string;
  /**
   * new: a worktree of `repo`; alone: a repository of its own, made from the bundle (it has no
   * remote and none is there); back: the folder it left, unchanged since.
   */
  how: 'new' | 'alone' | 'back';
  /** The working tree's folder there, and the session's inside it. */
  top: string;
  folder: string;
  /** A checkout of the repository there. */
  repo: string;
  /** The branch it gets; `name` null: a detached HEAD, as here. */
  branch: {
    name: string | null;
    /** The name it had here, when another had to be taken. */
    instead: string | null;
    /** The commit an existing branch there stood at; null: the branch is new. */
    was: string | null;
  };
  /** The state of the old folder before (`back`), kept under a private ref. */
  before: WorkState | null;
  /** The named ignored files that are not there yet: they are put, and taken out by an undo. */
  taken: string[];
}

/** What left a folder, kept with the move's record for a move back. */
export type GitLeft = Pick<WorkState, 'head' | 'indexTree' | 'filesTree'> & {
  branch: string | null;
};

/**
 * Whether a working tree is exactly as a session left it. Leaves nothing in the repository but loose
 * objects git clears by itself.
 */
export async function asLeft(top: string, left: GitLeft, key: string): Promise<boolean> {
  const root = await rootOf(top);
  if (!root || root.top !== realpathSync(top)) return false;
  const ref = `${moveRef(key)}-look`;
  try {
    const now = await keepState(root.top, ref);
    return (
      now.head === left.head && now.indexTree === left.indexTree && now.filesTree === left.filesTree
    );
  } finally {
    await dropRef(root.top, ref);
  }
}

const tipOf = (repo: string, branch: string) =>
  ask(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`]);

/** The branches checked out in a worktree of the repository, `except` this one. */
async function checkedOut(repo: string, except: string | null): Promise<Set<string>> {
  const found = new Set<string>();
  const list = await must(repo, ['worktree', 'list', '--porcelain']);
  for (const block of list.split('\n\n')) {
    // One whose folder is gone holds its branch no longer (unpackGit clears it away).
    if (/^prunable/m.test(block)) continue;
    const path = /^worktree (.*)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.*)$/m.exec(block)?.[1];
    if (branch && path !== except) found.add(branch);
  }
  return found;
}

/**
 * Refuses a bundle that is damaged, or that builds on a commit the repository lacks after a fetch
 * from its origin (`fetch`): `base-missing`.
 */
async function checkBundle(repo: string, bundle: string, fetch: boolean): Promise<void> {
  // Not `-q`: it leaves out the words for a commit that is missing.
  const verify = () => git(repo, ['bundle', 'verify', bundle], { timeoutMs: WORK_MS });
  let ran = await verify();
  const lacks = () =>
    /lacks these prerequisite commits|not connected to the repository/i.test(ran.err);
  if (ran.code !== 0 && lacks() && fetch) {
    await git(repo, ['fetch', '--quiet', '--no-tags', 'origin'], { act: true, timeoutMs: WORK_MS });
    ran = await verify();
  }
  if (ran.code === 0) return;
  if (lacks()) {
    throw new MoveError(
      'base-missing',
      `The repository there lacks a commit this work builds on, and its origin does not have it: ${why(ran)}`,
    );
  }
  throw new MoveError('damaged', `git cannot read the work that arrived: ${why(ran)}`);
}

/**
 * Works out where packed git work goes there. `repo`: a checkout of the repository there, or null
 * for one that has no remote (the bundle then holds all of it). `top`: the folder to make, or with
 * `left` the folder it left, which is taken again only when it is exactly as it was (`diverged`
 * otherwise). Its objects are brought in, no branch or file is touched.
 */
export async function placeGit({
  dir,
  pack,
  repo,
  top,
  left = null,
  fetch = true,
}: {
  dir: string;
  pack: GitPack;
  repo: string | null;
  top: string;
  left?: GitLeft | null;
  /** Ask the repository's origin for a commit it lacks. */
  fetch?: boolean;
}): Promise<GitArrival> {
  const bundle = await checkPart(dir, pack.bundle);
  if (!isAbsolute(top)) throw new MoveError('damaged', `not a whole path: ${top}`);
  if (pack.sub && !insidePath(pack.sub)) throw new MoveError('damaged', 'a folder outside its own');
  const { moveId, work } = pack;
  const folder = pack.sub ? join(top, pack.sub) : top;
  const taken = (pack.taken ? readTree(await checkPart(dir, pack.taken)) : [])
    .filter((e) => e.kind === 'file' && !present(join(top, e.path)))
    .map((e) => e.path);
  const base = { kind: 'git' as const, moveId, before: null, taken };
  const name = work.branch;
  if (name && (await git(tmpdir(), ['check-ref-format', '--branch', name])).code !== 0) {
    throw new MoveError('damaged', `not a branch’s name: ${name}`);
  }
  if (left) {
    const root = present(top) ? await rootOf(top) : null;
    const changed = (what: string) =>
      new MoveError('diverged', `The folder ${top} ${what} since the session left it`);
    if (!root || root.top !== realpathSync(top)) throw changed('has gone or is another repository');
    const { status: _, ...before } = await keepState(root.top, `${moveRef(moveId)}-before`);
    if (
      before.head !== left.head ||
      before.indexTree !== left.indexTree ||
      before.filesTree !== left.filesTree
    ) {
      await dropRef(root.top, `${moveRef(moveId)}-before`);
      throw changed('has changed');
    }
    await checkBundle(root.top, bundle, fetch);
    const branch = await branchFor(root.top, name, work.head, bundle, { top: root.top, before });
    return { ...base, how: 'back', top: root.top, folder, repo: root.top, branch, before };
  }
  if (present(top) && (await readdir(top).catch(() => ['a file'])).length > 0) {
    throw new MoveError('exists', `A folder is at ${top} already`);
  }
  if (!repo) {
    return {
      ...base,
      how: 'alone',
      top,
      folder,
      repo: top,
      branch: { name, instead: null, was: null },
    };
  }
  await checkBundle(repo, bundle, fetch);
  const branch = await branchFor(repo, name, work.head, bundle, null);
  return { ...base, how: 'new', top, folder, repo, branch };
}

/**
 * The branch the work gets there: its own name when that is free, or stands where the work goes on
 * from; else the name with `-moved`, so that no branch of the person's is ever turned back or
 * checked out twice.
 */
async function branchFor(
  repo: string,
  name: string | null,
  head: string,
  bundle: string,
  own: { top: string; before: WorkState } | null,
): Promise<GitArrival['branch']> {
  // The commits, so that git can say what is an ancestor of what. No ref names them yet.
  await must(repo, ['bundle', 'unbundle', bundle], { timeoutMs: WORK_MS });
  if (name === null) return { name: null, instead: null, was: null };
  const taken = await checkedOut(repo, own?.top ?? null);
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : `${name}-moved${n === 1 ? '' : `-${n}`}`;
    const instead = n === 0 ? null : name;
    const tip = await tipOf(repo, candidate);
    if (!tip) return { name: candidate, instead, was: null };
    if (n > 0 || taken.has(candidate)) continue;
    const goesOn = (await git(repo, ['merge-base', '--is-ancestor', tip, head])).code === 0;
    // What left this folder comes back to it, however its commits were made anew there.
    const leftHere = own?.before.branch === candidate && own.before.head === tip;
    if (goesOn || leftHere) return { name: candidate, instead, was: tip };
  }
}

// ------------------------------------------------------------------ unpack

interface TreeChange {
  path: string;
  mode: string;
  blob: string;
}

/** What `to` holds where it differs from `from`; a path it lacks has the mode 000000. */
async function changesTo(top: string, from: string, to: string): Promise<TreeChange[]> {
  const fields = parts(
    await must(top, ['diff-tree', '-r', '-z', '--no-renames', '--raw', from, to]),
  );
  const out: TreeChange[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode = '', , blob = ''] = (fields[i] ?? '').split(' ');
    out.push({ mode, blob, path: fields[i + 1] ?? '' });
  }
  return out;
}

/** Removes a path and the folders it leaves empty, never the working tree itself. */
async function removePath(top: string, path: string): Promise<void> {
  const st = await lstat(join(top, path)).catch(() => null);
  if (!st || st.isDirectory()) return;
  await unlink(join(top, path));
  for (let up = dirname(path); up !== '.'; up = dirname(up)) {
    try {
      await rmdir(join(top, up));
    } catch {
      return;
    }
  }
}

const fileKey = (st: { dev: number; ino: number }) => `${st.dev}:${st.ino}`;

/**
 * Makes room for a file; refused when it would lie outside the working tree by a link, or when this
 * disk takes its name for that of one just written with something else in it (`written`: by file,
 * what it holds).
 */
async function folderFor(
  top: string,
  { path, blob }: TreeChange,
  written: ReadonlyMap<string, TreeChange>,
): Promise<string> {
  const at = join(top, path);
  await mkdir(dirname(at), { recursive: true });
  const real = realpathSync(dirname(at));
  if (real !== top && !real.startsWith(`${top}/`)) {
    throw new MoveError('damaged', `${path} would be written outside ${top}`);
  }
  const st = await lstat(at).catch(() => null);
  const twin = st && written.get(fileKey(st));
  if (twin && twin.blob !== blob) {
    throw new MoveError('exists', `This disk takes ${twin.path} and ${path} for one file`);
  }
  if (st?.isDirectory()) await rmdir(at);
  else if (st) await unlink(at);
  return at;
}

/** Writes blobs to their paths as they are, small ones many at a time. */
async function writeBlobs(top: string, changes: readonly TreeChange[]): Promise<void> {
  const sizes = parts(
    (
      await must(top, ['cat-file', '--batch-check=%(objectsize)'], {
        stdin: Buffer.from(changes.map((c) => `${c.blob}\n`).join('')),
      })
    ).replaceAll('\n', '\0'),
  ).map(Number);
  const written = new Map<string, TreeChange>();
  const put = async (change: TreeChange, bytes: Uint8Array | null) => {
    const at = await folderFor(top, change, written);
    await putAt(at, change, bytes);
    written.set(fileKey(await lstat(at)), change);
  };
  const putAt = async (at: string, change: TreeChange, bytes: Uint8Array | null) => {
    if (change.mode === '120000') {
      await symlink(Buffer.from(bytes ?? new Uint8Array()).toString('utf8'), at);
      return;
    }
    if (bytes) await writeFile(at, bytes, { flag: 'wx' });
    else {
      // Straight from git into the file, never through memory.
      const ran = await runCommand(
        ['sh', '-c', 'exec git cat-file blob "$1" > "$2"', 'sh', change.blob, at],
        { cwd: top, env: gitReadEnv(), timeoutMs: WORK_MS },
      );
      if (ran.code !== 0) throw new MoveError('git-failed', `${change.path}: ${why(ran)}`);
    }
    if (change.mode === '100755') await chmod(at, (await lstat(at)).mode | 0o111);
  };
  let group: TreeChange[] = [];
  let room = BLOBS_BYTES;
  const flush = async () => {
    if (group.length === 0) return;
    const ran = await git(top, ['cat-file', '--batch'], {
      stdin: Buffer.from(group.map((c) => `${c.blob}\n`).join('')),
    });
    let at = 0;
    for (const change of group) {
      const end = ran.stdout.indexOf(10, at);
      const size = Number(ran.stdout.subarray(at, end).toString().split(' ')[2]);
      if (ran.code !== 0 || end < 0 || !Number.isInteger(size)) {
        throw new MoveError('git-failed', `${change.path} cannot be read back`);
      }
      await put(change, ran.stdout.subarray(end + 1, end + 1 + size));
      at = end + 1 + size + 1;
    }
    group = [];
    room = BLOBS_BYTES;
  };
  for (const [i, change] of changes.entries()) {
    const size = sizes[i] ?? 0;
    if (size > BLOBS_BYTES && change.mode !== '120000') {
      await put(change, null);
      continue;
    }
    if (size > room) await flush();
    group.push(change);
    room -= size;
  }
  await flush();
}

/** Puts a state's index and files into a working tree that has its commit checked out clean. */
async function restoreState(top: string, state: WorkState): Promise<void> {
  const changes = new Map<string, TreeChange>();
  for (const from of [state.head, state.index]) {
    for (const change of await changesTo(top, from, state.files)) {
      // A submodule's commit is the index's alone; its files are fetched there anew.
      if (change.mode !== '160000') changes.set(change.path, change);
    }
  }
  const all = [...changes.values()];
  // What goes, first: a file may stand where a folder is to be.
  for (const change of all) if (change.mode === '000000') await removePath(top, change.path);
  await writeBlobs(
    top,
    all.filter((change) => change.mode !== '000000'),
  );
  const env = { ...((await gitTreeEnv(top)) ?? gitReadEnv()) };
  await must(top, ['read-tree', state.index], { env });
  for (const group of inGroups(state.intent)) {
    await must(top, ['add', '--intent-to-add', '--force', '--', ...group], { env });
  }
  // Its exit status says that files differ from the index, which they do.
  await git(top, ['update-index', '-q', '--refresh'], { env, timeoutMs: WORK_MS });
}

/** Turns a working tree from one state into another; ignored files stay as they are. */
async function changeState(
  top: string,
  from: WorkState,
  to: WorkState,
  branch: string | null,
): Promise<void> {
  // The untracked files of the state that goes: a checkout leaves them.
  for (const { path, mode } of await changesTo(top, from.files, from.index)) {
    if (mode === '000000') await removePath(top, path);
  }
  await must(top, ['checkout', '--quiet', '--force', '--detach', to.head], {
    act: true,
    timeoutMs: WORK_MS,
  });
  if (branch !== null) {
    await must(top, ['update-ref', `refs/heads/${branch}`, to.head]);
    await must(top, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
  }
  await restoreState(top, to);
}

/** What `git status` says there and did not say here, or the other way round; empty: the same. */
export interface GitUnpacked {
  differs: string[];
}

/** Puts packed git work where `arrival` says. Nothing outside its folder and its branch changes. */
export async function unpackGit(
  dir: string,
  pack: GitPack,
  arrival: GitArrival,
): Promise<GitUnpacked> {
  const { work, moveId } = pack;
  const { top, repo, branch, how } = arrival;
  const bundle = await checkPart(dir, pack.bundle);
  const act = { act: true, timeoutMs: WORK_MS };
  if (how === 'alone') {
    await mkdir(top, { recursive: true });
    const format = work.head.length === 64 ? ['--object-format=sha256'] : [];
    await must(top, ['init', '--quiet', ...format]);
    await checkBundle(top, bundle, false);
    await must(top, ['bundle', 'unbundle', bundle], { timeoutMs: WORK_MS });
  }
  await checkWork(repo, work);
  // The commits have a name from here on, so git keeps them.
  await must(repo, [
    '-c',
    'core.logAllRefUpdates=false',
    'update-ref',
    moveRef(moveId),
    work.files,
  ]);
  if (how === 'back' && arrival.before) {
    await changeState(top, arrival.before, work, branch.name);
  } else if (how === 'alone') {
    if (branch.name) await must(top, ['symbolic-ref', 'HEAD', `refs/heads/${branch.name}`]);
    if (branch.name) await must(top, ['update-ref', `refs/heads/${branch.name}`, work.head]);
    const at = branch.name ? ['reset', '--quiet', '--hard'] : ['checkout', '--quiet', '--detach'];
    await must(top, [...at, work.head], act);
    await restoreState(realpathSync(top), work);
  } else {
    if (branch.name && branch.was) {
      await must(repo, ['update-ref', `refs/heads/${branch.name}`, work.head, branch.was]);
    }
    const as = !branch.name
      ? ['--detach', '--', top, work.head]
      : branch.was
        ? ['--', top, branch.name]
        : ['--no-track', '-b', branch.name, '--', top, work.head];
    await git(repo, ['worktree', 'prune']);
    await must(repo, ['worktree', 'add', ...as], act);
    await restoreState(realpathSync(top), work);
  }
  if (branch.name && pack.upstream && branch.instead === null) {
    // Its remote branch, when there is one there; a repository without it is no error.
    await git(top, ['branch', `--set-upstream-to=${pack.upstream}`, '--', branch.name]);
  }
  if (pack.taken) {
    // One that is there already stays as it is.
    const archive = await checkPart(dir, pack.taken);
    await unpackTree(archive, top, (path) => (arrival.taken.includes(path) ? path : null));
  }
  await dropRef(repo, moveRef(moveId));
  const [here, there] = [statusLines(pack.status), statusLines(await statusOf(top))];
  const differs = [
    ...here.filter((line) => !there.includes(line)),
    ...there.filter((line) => !here.includes(line)),
  ];
  return { differs };
}

/** The two commits are what the pack says they are. */
async function checkWork(repo: string, work: WorkState): Promise<void> {
  const names = [work.head, `${work.index}^`, `${work.index}^{tree}`, `${work.files}^`];
  const said = await ask(repo, ['rev-parse', ...names, `${work.files}^{tree}`]);
  const wanted = [work.head, work.head, work.indexTree, work.index, work.filesTree];
  if (![...wanted, work.files].every((id) => /^[0-9a-f]{40,64}$/.test(id))) {
    throw new MoveError('damaged', 'the work that arrived names no commits');
  }
  if (said !== wanted.join('\n')) {
    throw new MoveError('damaged', 'the work that arrived is not what its list says');
  }
}

/**
 * Takes arrived git work out again, however far the unpack got; done twice it does nothing more.
 * A new folder whose work has changed since it arrived is left where it is, and named in the
 * answer; so is the ref that keeps such work when it was the old folder.
 */
export async function undoGit(
  pack: GitPack,
  arrival: GitArrival,
): Promise<{ kept: string | null }> {
  const { top, repo, how, branch, before } = arrival;
  const { work, moveId } = pack;
  const ref = moveRef(moveId);
  const root = present(top) ? await rootOf(top) : null;
  const ours = root !== null && root.top === realpathSync(top);
  /** What the folder holds is what arrived, or a part of it: nobody has worked in it since. */
  const untouched = async () => {
    const now = await keepState(top, `${ref}-now`).catch(() => null);
    await dropRef(top, `${ref}-now`);
    return now !== null && now.head === work.head && now.filesTree === work.filesTree;
  };
  if (how === 'back') {
    if (!before || !ours) return { kept: null };
    const saved = await ask(top, ['rev-parse', '--verify', '-q', `${ref}-before`]);
    // Undone before, or never begun.
    if (!saved) return { kept: null };
    const now = await keepState(top, `${ref}-kept`);
    const known = [work.filesTree, before.filesTree].includes(now.filesTree);
    if (known) await dropRef(top, `${ref}-kept`);
    for (const path of arrival.taken) await removePath(top, path);
    await changeState(top, now, before, before.branch);
    if (branch.name && branch.name !== before.branch) {
      await putBranchBack(top, branch, work.head);
    }
    await dropMoveRefs(top, moveId);
    return { kept: known ? null : `${ref}-kept` };
  }
  if (how === 'alone') {
    if (!present(top)) return { kept: null };
    if (ours && !(await untouched()) && (await hasCommit(top))) return { kept: top };
    await rm(top, { recursive: true, force: true });
    return { kept: null };
  }
  if (ours && present(join(top, '.git'))) {
    if (!(await untouched()) && !(await cutShort(top, work))) return { kept: top };
    await must(repo, ['worktree', 'remove', '--force', '--force', '--', top], {
      timeoutMs: WORK_MS,
    });
  }
  await git(repo, ['worktree', 'prune']);
  await putBranchBack(repo, branch, work.head);
  await dropMoveRefs(repo, moveId);
  return { kept: null };
}

const hasCommit = async (top: string) =>
  (await ask(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])) !== null;

/** An unpack that did not come to its end: the move's private ref is still there. */
const cutShort = async (top: string, work: WorkState) =>
  ((await ask(top, ['for-each-ref', '--format=%(objectname)', REFS])) ?? '')
    .split('\n')
    .includes(work.files);

/** The branch as it was: gone when the move made it, at its old commit when it moved it. */
async function putBranchBack(
  repo: string,
  branch: GitArrival['branch'],
  head: string,
): Promise<void> {
  if (!branch.name || (await tipOf(repo, branch.name)) !== head) return;
  const ref = `refs/heads/${branch.name}`;
  if (branch.was) await must(repo, ['update-ref', ref, branch.was, head]);
  else await git(repo, ['branch', '--quiet', '-D', '--', branch.name]);
}
