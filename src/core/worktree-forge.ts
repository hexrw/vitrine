// Whether a branch's commits were merged by a squash or a rebase, which git alone cannot say: the
// forge's own command line tool is asked for the merged pull requests of the branch, and one counts
// only when it was merged with the very commit the worktree is on, or a later one
// (docs/worktrees.md). Asked when the owner opens the list and never by a clock; each answer is kept
// for some minutes.
import { GH, toolEnv } from './forge-cli.ts';
import { runCommand } from './run.ts';
import { type GitReader, inTurns } from './worktree-git.ts';

export interface MergedSaid {
  merged: 'yes' | 'no' | 'unknown';
  pull: { number: number; url: string } | null;
  /** Why it is not known. */
  note: string | null;
}

/** Of a repository's branches, each with the commit it is on: whether it was merged, by branch. */
export type MergedAsker = (
  repository: {
    path: string;
    forge: string | null;
    forgeHost: string | null;
    repoPath: string | null;
  },
  branches: readonly { branch: string; head: string }[],
  git: GitReader,
) => Promise<Map<string, MergedSaid>>;

export interface ForgeDeps {
  /** Where the tool is; null when this computer has none. */
  which(): string | null;
  run(argv: string[]): Promise<{ code: number | null; out: string; err: string }>;
  now(): number;
}

const ASK_MS = 10_000;
const KEPT_MS = 10 * 60_000;
const KEPT_MAX = 500;
/** Most branches asked for at once: a person waits for it. */
export const ASKED_MAX = 25;

const systemDeps: ForgeDeps = {
  which: () => Bun.which(GH.command),
  run: (argv) => runCommand(argv, { cwd: '/', env: toolEnv(), timeoutMs: ASK_MS }),
  now: Date.now,
};

interface Pull {
  number: number;
  url: string;
  head: string;
}

/** `gh pr list --json number,url,headRefOid` read; null when it is not that. */
export function readPulls(text: string): Pull[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  return data.flatMap((x: unknown): Pull[] => {
    if (!x || typeof x !== 'object') return [];
    const { number, url, headRefOid: head } = x as Record<string, unknown>;
    return typeof number === 'number' &&
      typeof url === 'string' &&
      url.startsWith('https://') &&
      typeof head === 'string' &&
      /^[0-9a-f]{40,64}$/.test(head)
      ? [{ number, url, head }]
      : [];
  });
}

const unknown = (note: string): MergedSaid => ({ merged: 'unknown', pull: null, note });

export function mergedByForge(deps: ForgeDeps = systemDeps): MergedAsker {
  const kept = new Map<string, { at: number; said: MergedSaid }>();
  return async (repository, branches, git) => {
    const out = new Map<string, MergedSaid>();
    const { forge, forgeHost, repoPath } = repository;
    const all = (note: string) => {
      for (const { branch } of branches) if (!out.has(branch)) out.set(branch, unknown(note));
      return out;
    };
    if (branches.length === 0 || !repoPath) return out;
    if (forge !== 'github') return all('only GitHub can be asked');
    const tool = deps.which();
    if (!tool) return all('GitHub’s command line tool, gh, is not on this computer');
    const repo = forgeHost && forgeHost !== 'github.com' ? `${forgeHost}/${repoPath}` : repoPath;

    /** The first failure ends the asking: the next branch would wait as long for the same. */
    let failed: string | null = null;
    const judge = async (pulls: readonly Pull[], head: string): Promise<MergedSaid> => {
      let unsure: Pull | null = null;
      for (const pull of pulls) {
        const { number, url } = pull;
        if (pull.head === head) return { merged: 'yes', pull: { number, url }, note: null };
        const within = await git(repository.path, ['merge-base', '--is-ancestor', head, pull.head]);
        if (within.code === 0) return { merged: 'yes', pull: { number, url }, note: null };
        if (within.code !== 1) unsure = pull;
      }
      return unsure
        ? unknown(`pull request #${unsure.number} was merged with another last commit`)
        : { merged: 'no', pull: null, note: null };
    };
    await inTurns(branches.slice(0, ASKED_MAX), 3, async ({ branch, head }) => {
      const key = `${repo}\n${branch}\n${head}`;
      const known = kept.get(key);
      if (known && deps.now() - known.at < KEPT_MS) {
        out.set(branch, known.said);
        return;
      }
      if (failed) return;
      const ran = await deps.run([
        tool,
        'pr',
        'list',
        `--repo=${repo}`,
        '--state=merged',
        `--head=${branch}`,
        '--limit=10',
        '--json=number,url,headRefOid',
      ]);
      const pulls = ran.code === 0 ? readPulls(ran.out) : null;
      if (!pulls) {
        failed ??= /auth|logged in/i.test(ran.err)
          ? 'GitHub’s command line tool, gh, is not logged in'
          : 'GitHub did not answer';
        return;
      }
      const said = await judge(pulls, head);
      if (kept.size >= KEPT_MAX) kept.clear();
      kept.set(key, { at: deps.now(), said });
      out.set(branch, said);
    });
    return all(failed ?? 'more branches than are asked for at once');
  };
}
