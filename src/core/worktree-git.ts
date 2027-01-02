// What the worktrees' readers ask of git and of the folders git keeps (docs/worktrees.md): each
// command only reads, starts nothing a repository names (src/core/git.ts) and has a time limit. The
// runner is handed in, so that the logic over it is tested without a repository.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gitRead, gitReadEnv, gitTreeEnv } from './git.ts';
import { runCommand } from './run.ts';

export interface GitAnswer {
  /** Null when it did not end by itself: the time limit, or it never started. */
  code: number | null;
  out: string;
  err: string;
}

/** Runs one git command that only reads. `tree`: it reads the files too, past the filters. */
export type GitReader = (
  cwd: string,
  args: readonly string[],
  options?: { tree?: boolean },
) => Promise<GitAnswer>;

const READ_MS = 10_000;
const MAX_BYTES = 8 << 20;

export const readWithGit: GitReader = async (cwd, args, { tree = false } = {}) => {
  const env = tree ? await gitTreeEnv(cwd) : gitReadEnv();
  if (!env) return { code: null, out: '', err: 'git’s settings there cannot be read' };
  const ran = await runCommand(gitRead(args), {
    cwd,
    env,
    timeoutMs: READ_MS,
    maxBytes: MAX_BYTES,
  });
  // An answer that was cut would read as fewer files than there are.
  if (ran.stdout.byteLength >= MAX_BYTES) return { code: null, out: '', err: 'too much to read' };
  return { code: ran.code, out: ran.out, err: ran.failed ?? ran.err };
};

/** Does `fn` for each, at most `at` of them at once; the answers in the list's order. */
export async function inTurns<T, R>(
  list: readonly T[],
  at: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  const work = async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await fn(list[i] as T);
  };
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, work));
  return out;
}

// ----------------------------------------------------------------------- git worktree list

export interface ListedTree {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  /** Its reason, maybe empty; null when it is not locked. */
  locked: string | null;
  /** Its folder is gone. */
  prunable: boolean;
}

const SHA = /^[0-9a-f]{40,64}$/;

/** `git worktree list --porcelain`: the main checkout first. */
export function readWorktreeList(text: string): ListedTree[] {
  const out: ListedTree[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const said = new Map(
      block
        .split('\n')
        .filter(Boolean)
        .map((line): [string, string] => {
          const cut = line.indexOf(' ');
          return cut < 0 ? [line, ''] : [line.slice(0, cut), line.slice(cut + 1)];
        }),
    );
    const path = said.get('worktree');
    if (!path) continue;
    const head = said.get('HEAD') ?? '';
    out.push({
      path,
      head: SHA.test(head) && !/^0+$/.test(head) ? head : null,
      branch: said.get('branch')?.replace(/^refs\/heads\//, '') ?? null,
      bare: said.has('bare'),
      locked: said.get('locked') ?? null,
      prunable: said.has('prunable'),
    });
  }
  return out;
}

// --------------------------------------------------------------------- what git keeps on disk

/** Whether a checkout has a worktree beside itself, told without starting git. */
export function hasWorktrees(checkout: string): boolean {
  try {
    return readdirSync(join(checkout, '.git', 'worktrees')).length > 0;
  } catch {
    return false;
  }
}

/** A checkout's own folder and its worktrees', as git's files name them. */
export function treesOnDisk(checkout: string): { path: string; git: string }[] {
  const at = join(checkout, '.git', 'worktrees');
  let names: string[];
  try {
    names = readdirSync(at).sort();
  } catch {
    return [];
  }
  const out = [{ path: checkout, git: join(checkout, '.git') }];
  for (const name of names) {
    try {
      const said = readFileSync(join(at, name, 'gitdir'), 'utf8').trim();
      if (said.startsWith('/')) out.push({ path: dirname(said), git: join(at, name) });
    } catch {
      // being made or removed now
    }
  }
  return out;
}

const UNDER_WAY: readonly [file: string, what: string][] = [
  ['rebase-merge', 'A rebase'],
  ['rebase-apply', 'A rebase'],
  ['MERGE_HEAD', 'A merge'],
  ['CHERRY_PICK_HEAD', 'A cherry-pick'],
  ['REVERT_HEAD', 'A revert'],
  ['BISECT_LOG', 'A bisect'],
];

export interface GitFolder {
  underWay: string | null;
  submodules: boolean;
  /** When git last did something there; null when not known. */
  touchedAt: number | null;
}

/** git's own folder of a linked worktree, as its .git file names it. */
export function gitFolderOf(tree: string): GitFolder | null {
  let dir: string;
  try {
    const said = /^gitdir: (.+)$/m.exec(readFileSync(join(tree, '.git'), 'utf8'))?.[1];
    if (!said) return null;
    dir = resolve(tree, said.trim());
  } catch {
    return null;
  }
  let touchedAt: number | null = null;
  for (const name of ['HEAD', 'index', join('logs', 'HEAD')]) {
    try {
      touchedAt = Math.max(touchedAt ?? 0, statSync(join(dir, name)).mtimeMs);
    } catch {
      // it has none
    }
  }
  return {
    underWay: UNDER_WAY.find(([file]) => existsSync(join(dir, file)))?.[1] ?? null,
    submodules: existsSync(join(dir, 'modules')),
    touchedAt,
  };
}

// --------------------------------------------------------------------- the project's main branch

export interface MainBranch {
  /** What it is called to a person: origin/main, else main. */
  name: string;
  /** The refs that count as it: origin's and the one here. */
  refs: string[];
}

/** The project's main branch: origin's default and the local one of its name; null when neither is. */
export async function mainBranchOf(
  git: GitReader,
  checkout: string,
  checkedOut: string | null,
): Promise<MainBranch | null> {
  const said = await git(checkout, [
    'for-each-ref',
    '--format=%(refname) %(symref)',
    'refs/heads',
    'refs/remotes/origin/HEAD',
    'refs/remotes/origin/main',
    'refs/remotes/origin/master',
  ]);
  if (said.code !== 0) return null;
  const refs = new Map(
    said.out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name = '', to = ''] = line.split(' ');
        return [name, to] as const;
      }),
  );
  const origin = 'refs/remotes/origin/';
  const remote =
    refs.get(`${origin}HEAD`) ||
    [`${origin}main`, `${origin}master`].find((name) => refs.has(name));
  if (remote) {
    const name = remote.slice(origin.length);
    const local = `refs/heads/${name}`;
    return { name: `origin/${name}`, refs: refs.has(local) ? [remote, local] : [remote] };
  }
  const local = ['main', 'master', ...(checkedOut ? [checkedOut] : [])].find((name) =>
    refs.has(`refs/heads/${name}`),
  );
  return local ? { name: local, refs: [`refs/heads/${local}`] } : null;
}
