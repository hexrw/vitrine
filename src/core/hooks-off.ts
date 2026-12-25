// Whether the owner turned Claude Code's hooks off for a folder (`disableAllHooks`), read from the
// settings files Claude Code reads there. It is one switch for all of them: a process started with
// `--settings` that turns hooks on for its own runs every other one too, and without that its own
// does not run. So what leans on a hook (Ask's guard, src/server/ask.ts) is refused instead.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeDir } from './paths.ts';
import { locate } from './projects.ts';

/** What a settings file says; null: nothing, no file, or one Claude Code cannot read either. */
function said(file: string): boolean | null {
  try {
    const set: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!set || typeof set !== 'object') return null;
    const { disableAllHooks } = set as Record<string, unknown>;
    return typeof disableAllHooks === 'boolean' ? disableAllHooks : null;
  } catch {
    return null;
  }
}

/**
 * The settings file that turns every hook off for a session in the folder, or null while they run.
 * Claude Code's order: the project's settings.local.json, its settings.json, then the user's; the
 * first that says decides. A project's files sit in the folder itself, its checkout or, for a
 * worktree, the main one: each is looked at, the nearest first. Managed settings are not read here
 * (guardRefusal, src/hooks/ask-guard.ts).
 */
export function hooksOffIn(cwd: string, user = join(claudeDir(), 'settings.json')): string | null {
  const { worktreeRoot, mainRoot } = locate(cwd);
  const folders = [...new Set([cwd, worktreeRoot, mainRoot])].flatMap((f) =>
    f === null ? [] : [f],
  );
  const files = [
    ...folders.map((folder) => join(folder, '.claude', 'settings.local.json')),
    ...folders.map((folder) => join(folder, '.claude', 'settings.json')),
    user,
  ];
  for (const file of files) {
    const off = said(file);
    if (off !== null) return off ? file : null;
  }
  return null;
}
