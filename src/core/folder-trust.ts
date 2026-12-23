// Whether Claude Code has been told to trust a folder, from its own record in .claude.json
// (projects["<path>"].hasTrustDialogAccepted), read only: Vitrine never writes that file. In a
// terminal Claude Code asks this itself; through the Agent SDK it never does, and runs the
// folder's hooks and MCP servers at once, so the first start there must not be one of those
// (docs/sessions.md, "Sessions through the Agent SDK").
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { claudeJsonPath } from '../hooks/question-tool.ts';

/** The folder and every folder above it, nearest first. */
function upwards(folder: string): string[] {
  const out = [folder];
  for (let at = folder; dirname(at) !== at; at = dirname(at)) out.push(dirname(at));
  return out;
}

/**
 * True when Claude Code trusts the folder, or one above it (which it takes for the folders inside
 * too). False when it does not, or its record cannot be read: a terminal asks then.
 */
export function folderTrusted(cwd: string, file = claudeJsonPath()): boolean {
  let projects: unknown;
  try {
    projects = (JSON.parse(readFileSync(file, 'utf8')) as { projects?: unknown } | null)?.projects;
  } catch {
    return false;
  }
  if (!projects || typeof projects !== 'object') return false;
  const known = projects as Record<string, { hasTrustDialogAccepted?: unknown } | null | undefined>;
  const folder = resolve(cwd);
  const folders = upwards(folder);
  // Claude Code names a folder by its real path.
  if (existsSync(folder)) folders.push(...upwards(realpathSync(folder)));
  return folders.some(
    (path) => Object.hasOwn(known, path) && known[path]?.hasTrustDialogAccepted === true,
  );
}
