// Whether Claude Code has been told to trust a folder, from its own record in .claude.json
// (projects["<path>"].hasTrustDialogAccepted), read only: Vitrine never writes that file. In a
// terminal Claude Code asks this itself; through the Agent SDK it never does, and runs the
// folder's hooks and MCP servers at once, so the first start there must not be one of those
// (docs/sessions.md, "Sessions through the Agent SDK").
//
// It covers what Claude Code's own trust covers (its docs, "Project allow rules and workspace
// trust"): in a git repository the whole of it, by its root, a worktree by its main checkout's;
// elsewhere the folder and those inside it, but never a repository inside a trusted folder.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { claudeJsonPath } from '../hooks/question-tool.ts';
import { locate } from './projects.ts';

/** The folder and every folder above it, nearest first. */
function upwards(folder: string): string[] {
  const out = [folder];
  for (let at = folder; dirname(at) !== at; at = dirname(at)) out.push(dirname(at));
  return out;
}

/**
 * Whether the checkout itself lists the folder among its worktrees. The folder's own `.git` file
 * says so too, but anyone's download can hold one that names a trusted repository.
 */
function listsWorktree(checkout: string, worktree: string): boolean {
  const lists = join(checkout, '.git', 'worktrees');
  try {
    const own = realpathSync(join(worktree, '.git'));
    return readdirSync(lists).some((name) => {
      try {
        const said = readFileSync(join(lists, name, 'gitdir'), 'utf8').trim();
        return realpathSync(resolve(lists, name, said)) === own;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** The paths Claude Code could have recorded a trust under that covers the folder. */
function recordedAs(folder: string): string[] {
  const { mainRoot, worktreeRoot } = locate(folder);
  if (mainRoot === null) return upwards(folder);
  // A worktree's `.git` is a file; without one the folder is inside the checkout itself.
  const linked = worktreeRoot !== null && existsSync(join(worktreeRoot, '.git'));
  if (linked && !listsWorktree(mainRoot, worktreeRoot)) return [folder, worktreeRoot];
  return [folder, mainRoot];
}

/**
 * True when Claude Code trusts the folder. False when it does not, when the folder is not there,
 * or when the record cannot be read: a terminal asks then.
 */
export function folderTrusted(cwd: string, file = claudeJsonPath()): boolean {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8')) as { projects?: unknown } | null;
    const projects = record?.projects;
    if (!projects || typeof projects !== 'object') return false;
    const known = projects as Record<string, { hasTrustDialogAccepted?: unknown } | null>;
    // Claude Code names a folder by its real path: a link in a trusted folder may lead anywhere.
    return recordedAs(realpathSync(cwd)).some(
      (path) => Object.hasOwn(known, path) && known[path]?.hasTrustDialogAccepted === true,
    );
  } catch {
    return false;
  }
}
