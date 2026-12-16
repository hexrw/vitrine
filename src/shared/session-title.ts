// A session's title: the one rule every page, notification and the helper name a session by
// (docs/web.md, "One title"), the Sessions list's: the title the owner or its creator gave it
// (Rename, New session's title), else Claude Code's own title for it, else its folder. For the
// server and the web app alike; plain data in and out.

/** The last part of a folder's path. */
export const folderOf = (cwd: string | null | undefined): string =>
  cwd?.replace(/\/+$/, '').split('/').pop() ?? '';

/** A title as Rename stores it: spaces folded, at most 200 characters; nothing left is none. */
export const cleanTitle = (title: string | null | undefined): string | null =>
  title?.replace(/\s+/g, ' ').trim().slice(0, 200) || null;

/**
 * The title given to a session Vitrine runs, when it has one: its record's title, unless that is
 * only its folder's name (what a session started without one gets), or a title brought over from
 * herdr, which cuts its pane titles, that Claude's own title carries on.
 */
export function givenTitle(
  hosted: { title: string | null; cwd: string; origin?: string | null },
  claudeTitle: string | null | undefined,
): string | null {
  const own = hosted.title?.trim();
  if (!own || own === folderOf(hosted.cwd)) return null;
  const claude = claudeTitle?.trim();
  if (hosted.origin === 'herdr' && claude && claude.length > own.length && claude.startsWith(own)) {
    return null;
  }
  return own;
}

/**
 * The title given to a session: its record's when Vitrine runs it under one (givenTitle), else the
 * name the owner gave it with Rename (`named`, kept on the board's row for the session, which no
 * title of Claude Code's replaces). Null when neither: the automatic title then.
 */
export function titleGiven(
  hosted: { title: string | null; cwd: string; origin?: string | null } | null | undefined,
  named: string | null | undefined,
  claudeTitle: string | null | undefined,
): string | null {
  return (hosted ? givenTitle(hosted, claudeTitle) : null) ?? (named?.trim() || null);
}

/** A session's title: given, else Claude Code's, else its folder, else the start of its id. */
export function sessionTitle(s: {
  id: string;
  givenTitle?: string | null;
  name: string | null;
  cwd: string | null;
}): string {
  return s.givenTitle?.trim() || s.name?.trim() || folderOf(s.cwd) || s.id.slice(0, 8);
}
