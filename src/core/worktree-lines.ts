// What `vitrine worktrees` prints (docs/worktrees.md): the worktrees of each project with their
// word, and the files that more than one of them changes.
import type { WorktreeCheckout } from '../shared/types.ts';
import { WORKTREE_WORD } from '../shared/worktree-words.ts';
import type { Changing } from './worktree-overlaps.ts';

/** A title or a path somebody chose, on one line and with nothing a terminal would obey. */
const plain = (text: string) =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
    .trim();

export function worktreeLines(checkouts: readonly WorktreeCheckout[]): string[] {
  if (checkouts.length === 0) return ['no project has a worktree beside its main checkout'];
  const out: string[] = [];
  for (const c of checkouts) {
    if (out.length > 0) out.push('');
    const against = c.base ? `, compared with ${plain(c.base)}` : '';
    out.push(`${plain(c.project.name)}  ${plain(c.path)}${against}`);
    if (c.problem) {
      out.push(`  could not be read: ${plain(c.problem)}`);
      continue;
    }
    for (const tree of c.trees) {
      if (tree.main) continue;
      const word = tree.verdict ? WORKTREE_WORD[tree.verdict] : '';
      const branch = tree.branch ? plain(tree.branch) : 'no branch';
      out.push(`  ${word.padEnd(15)} ${plain(tree.name)} (${branch}): ${plain(tree.why)}`);
      if (tree.stashes > 0) {
        out.push(
          `${' '.repeat(18)}${tree.stashes === 1 ? 'a stash' : `${tree.stashes} stashes`} made on its branch, kept by the repository`,
        );
      }
    }
    if (c.more > 0) out.push(`  and ${c.more} more, which were not read`);
  }
  if (checkouts.some((c) => c.trees.some((tree) => tree.verdict === 'safe'))) {
    out.push('', 'The owner removes one on the project’s page in Vitrine, under Worktrees.');
  }
  return out;
}

export function conflictLines(changing: Pick<Changing, 'checkouts'>): string[] {
  const out: string[] = [];
  for (const { path, trees } of changing.checkouts) {
    const by = new Map<string, string[]>();
    for (const tree of trees) {
      const who = tree.sessions.map((s) => `“${plain(s.title ?? s.id.slice(0, 8))}”`).join(', ');
      for (const file of tree.files) {
        by.set(file, [...(by.get(file) ?? []), `${plain(tree.name)} (${who})`]);
      }
    }
    const shared = [...by].filter(([, who]) => who.length > 1).sort(([a], [b]) => (a < b ? -1 : 1));
    if (shared.length === 0) continue;
    out.push(plain(path), ...shared.map(([file, who]) => `  ${plain(file)}: ${who.join(' and ')}`));
  }
  return out.length > 0
    ? out
    : ['no file is being changed in two worktrees that have a live session'];
}
