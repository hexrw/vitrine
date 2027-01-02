// After a session edits a file: one line, once for each file, when another session's worktree of
// the project changes the same file (docs/worktrees.md). It reads the small file the server keeps
// and asks git nothing; without a server, or with an old file, it says nothing.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { quotedWords } from '../core/fence.ts';
import { type Changing, readKeptChanging } from '../core/worktree-overlaps.ts';
import { claim } from './state.ts';

/** Older than this, nobody keeps it any more: the server reads it anew every few minutes. */
export const KEPT_MS = 20 * 60_000;
const EDITS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** The file a tool call edited; null for another tool. */
export function editedFile(data: Record<string, unknown>): string | null {
  if (typeof data.tool_name !== 'string' || !EDITS.has(data.tool_name)) return null;
  const input = data.tool_input;
  if (!input || typeof input !== 'object') return null;
  const { file_path: file, notebook_path: notebook } = input as Record<string, unknown>;
  const path = typeof file === 'string' ? file : notebook;
  return typeof path === 'string' && path.startsWith('/') ? path : null;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 80);

/** Who else changes this file, in one line; null when nobody does. */
export function overlapLine(changing: Changing, sid: string, path: string): string | null {
  for (const { trees } of changing.checkouts) {
    const tree = trees
      .filter((x) => path.startsWith(`${x.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (!tree) continue;
    const file = path.slice(tree.path.length + 1);
    const others = trees.filter((x) => x !== tree && x.files.includes(file));
    const sessions = others.flatMap((x) =>
      x.sessions.filter((s) => s.id !== sid).map((s) => ({ ...s, tree: x.name })),
    );
    const first = sessions[0];
    if (!first) return null;
    const more = sessions.length > 1 ? ` and in ${sessions.length - 1} more` : '';
    const title = first.title ? quotedWords(oneLine(first.title)) : first.id.slice(0, 8);
    return (
      `Vitrine: ${oneLine(file)} is also being changed in the session ${title} (worktree ` +
      `${oneLine(first.tree)})${more}. Keep your change to it small, and expect to merge it; ` +
      '`vitrine worktrees --conflicts` lists every such file.'
    );
  }
  return null;
}

export function overlapNote(
  sid: string,
  data: Record<string, unknown>,
  now = Date.now(),
): string | null {
  const edited = editedFile(data);
  if (!edited) return null;
  const changing = readKeptChanging();
  if (!changing || now - changing.at > KEPT_MS) return null;
  let path = edited;
  try {
    path = realpathSync(edited);
  } catch {
    // removed since: as it was named
  }
  const line = overlapLine(changing, sid, path);
  if (!line) return null;
  const name = createHash('sha256').update(path).digest('hex').slice(0, 16);
  return claim(sid, `overlap-${name}`) ? line : null;
}
