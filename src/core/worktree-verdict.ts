// The one word on a worktree and its reason (docs/worktrees.md): a pure function of what was read of
// it, wrong towards caution. Only a worktree with nothing on it that is not elsewhere, and nobody in
// it, is safe to remove; whatever could not be read is not.
import type { Worktree, WorktreeLoss, WorktreeVerdict } from '../shared/types.ts';

/** What the word is made from. */
export type WorktreeFacts = Pick<
  Worktree,
  | 'main'
  | 'branch'
  | 'changed'
  | 'files'
  | 'ignored'
  | 'ahead'
  | 'merged'
  | 'pull'
  | 'sessions'
  | 'sessionCount'
> & {
  /** What the project's main branch is called; null when none is known. */
  base: string | null;
  /** Why git locked it (an empty text when it gave no reason); null when it did not. */
  locked: string | null;
  /** A dev server or another heavy command of a session runs in it. */
  heavy: string | null;
  /** What git was in the middle of: a rebase, a merge. */
  underWay: string | null;
  /** No session is known in it, and git did something there in the last minutes. */
  fresh: boolean;
  /** Holds submodules, which are not looked into and which git does not remove. */
  submodules: boolean;
  /** Why it could not be read. */
  problem: string | null;
  /** Why nobody could say whether it was merged. */
  mergedNote: string | null;
};

export interface Verdict {
  verdict: WorktreeVerdict | null;
  why: string;
  held: string | null;
  losses: WorktreeLoss[];
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const listed = (names: readonly string[], total = names.length): string => {
  const shown = names.slice(0, 2);
  const rest = total - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(' and ');
};

const named = (title: string | null) => (title ? `“${title}”` : 'a session without a name');

/** A session holds a worktree while it runs in it or sleeps with it as its folder. */
export const holds = (state: Worktree['sessions'][number]['state']): boolean =>
  state === 'running' || state === 'resting';

/** Why it is in use, or null. */
function useOf(f: WorktreeFacts): string | null {
  const living = f.sessions.filter((s) => holds(s.state));
  const first = living.find((s) => s.state === 'running') ?? living[0];
  if (first) {
    const more = living.length - 1;
    const verb = first.state === 'running' ? 'works' : 'sleeps';
    return more > 0
      ? `${named(first.title)} and ${count(more, 'other session')} live here`
      : `${named(first.title)} ${verb} here`;
  }
  if (f.heavy) return `${f.heavy} runs here`;
  if (f.fresh)
    return 'something worked here in the last minutes, and no session of Vitrine’s is known';
  if (f.locked !== null)
    return f.locked ? `git keeps it locked: ${f.locked}` : 'git keeps it locked';
  return null;
}

/** What is on it and nowhere else, in words. */
function workOf(f: WorktreeFacts): { losses: WorktreeLoss[]; words: string[] } {
  const losses: WorktreeLoss[] = [];
  const words: string[] = [];
  const ahead = f.ahead ?? 0;
  if (ahead > 0 && f.merged !== 'yes') {
    losses.push('commits');
    words.push(`${count(ahead, 'commit')} not on ${f.base ?? 'the main branch'}`);
  }
  if ((f.changed ?? 0) > 0) {
    losses.push('files');
    const names = f.files.map((x) => x.path);
    words.push(`${count(f.changed ?? 0, 'changed file')}: ${listed(names, f.changed ?? 0)}`);
  }
  if (f.ignored.length > 0) {
    losses.push('ignored');
    words.push(`ignored files that are only here: ${listed(f.ignored)}`);
  }
  return { losses, words };
}

export function verdictOf(f: WorktreeFacts): Verdict {
  if (f.main) {
    return {
      verdict: null,
      why: 'The project’s own checkout',
      held: 'This is the project’s own checkout, which Vitrine never removes.',
      losses: [],
    };
  }
  const { losses, words } = workOf(f);
  const use = useOf(f);
  if (use) return { verdict: 'in-use', why: use, held: `It is in use: ${use}.`, losses };

  const unread =
    f.problem ??
    (f.changed === null
      ? 'git did not say what changed in it'
      : f.ahead === null
        ? 'its commits could not be compared with a main branch'
        : null);
  if (unread) {
    return {
      verdict: 'unknown',
      why: `Could not be read: ${unread}`,
      held: `Vitrine could not read it (${unread}), so it does not remove it.`,
      losses,
    };
  }
  if (f.submodules) {
    return {
      verdict: words.length > 0 ? 'work' : 'unknown',
      why: [...words, 'it holds submodules, which are not looked into'].join('; '),
      held: 'It holds submodules, which Vitrine does not look into: remove it with git yourself.',
      losses,
    };
  }
  if (f.underWay) {
    return {
      verdict: 'work',
      why: [`${f.underWay} is under way`, ...words].join('; '),
      held: `${f.underWay} is under way in it: finish or abort it first.`,
      losses,
    };
  }
  if (words.length > 0) {
    // Commits alone, and nobody could say whether they were merged: not work for certain.
    const unsure = losses.length === 1 && losses[0] === 'commits' && f.merged === 'unknown';
    const note = f.merged === 'unknown' && losses.includes('commits') ? f.mergedNote : null;
    return {
      verdict: unsure ? 'unknown' : 'work',
      why: unsure
        ? `Merged or not is unknown: ${words[0]}${note ? ` (${note})` : ''}`
        : words.join('; '),
      held: null,
      losses,
    };
  }
  return {
    verdict: 'safe',
    why: f.pull ? `Merged with #${f.pull.number}` : `All its commits are on ${f.base ?? 'main'}`,
    held: null,
    losses: [],
  };
}
