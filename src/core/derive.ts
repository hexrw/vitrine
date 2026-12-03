// What a session's folder and name say about its project and ticket, as text.
// Kept apart from the store so the project resolver can use it too.
import { basename } from 'node:path';

/**
 * The folder that stands for the project a working directory belongs to:
 * the directory itself, or the checkout a worktree under `.claude/worktrees/`,
 * `worktrees/` or `.worktrees/` was made from.
 */
export function projectFolder(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  let path = cwd.replace(/\/+$/, '');
  path = /^(.*?)\/\.claude\/worktrees\/[^/]+/.exec(path)?.[1] ?? path;
  path = /^(.*?)\/(?:worktrees|\.worktrees)\/[^/]+$/.exec(path)?.[1] ?? path;
  return path || null;
}

export function deriveProject(cwd: string | null | undefined): string | null {
  const folder = projectFolder(cwd);
  return folder ? basename(folder) || folder : null;
}

export function deriveTicket(
  name: string | null | undefined,
  cwd: string | null | undefined,
): string | null {
  const fromName = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(name ?? '');
  if (fromName?.[1]) return fromName[1];
  const fromCwd = /\/worktrees\/([A-Za-z]{2,10}-\d+)/.exec(cwd ?? '');
  return fromCwd?.[1] ? fromCwd[1].toUpperCase() : null;
}
