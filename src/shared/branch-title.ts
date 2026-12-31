// What a branch is called until it is named: "Chat view fixes (branch)", and the branch of that one
// "Chat view fixes (branch 2)"; a session started fresh from another's handoff likewise, "(fresh)".
// One rule for the routes, the command and the dialog, which fills its name field with it.

function counted(title: string, word: 'branch' | 'fresh', bare: string): string {
  const own = title.trim();
  const ends = new RegExp(`^(.*?)\\s*\\(${word}(?: (\\d{1,4}))?\\)$`, 's').exec(own);
  if (!ends) return own ? `${own} (${word})` : bare;
  const next = `${word} ${Number(ends[2] ?? 1) + 1}`;
  return ends[1] ? `${ends[1]} (${next})` : `(${next})`;
}

/** The name a branch of a session with this title gets. */
export const branchTitle = (title: string): string => counted(title, 'branch', 'Branch');

/** The name a session that starts fresh from this one's handoff gets. */
export const freshTitle = (title: string): string => counted(title, 'fresh', 'Fresh start');
