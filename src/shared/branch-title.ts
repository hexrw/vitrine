// What a branch is called until it is named: "Chat view fixes (branch)", and the branch of that one
// "Chat view fixes (branch 2)". One rule for the route, the command and the dialog, which fills its
// name field with it.

const ENDS = /^(.*?)\s*\(branch(?: (\d{1,4}))?\)$/s;

/** The name a branch of a session with this title gets. */
export function branchTitle(title: string): string {
  const own = title.trim();
  const branched = ENDS.exec(own);
  if (!branched) return own ? `${own} (branch)` : 'Branch';
  const next = `branch ${Number(branched[2] ?? 1) + 1}`;
  return branched[1] ? `${branched[1]} (${next})` : `(${next})`;
}
