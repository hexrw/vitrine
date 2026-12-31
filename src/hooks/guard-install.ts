// Whether Claude Code asks Vitrine before every Bash command, which the guard of long-living sessions
// needs (src/hooks/long-guard.ts), and having it do so once a session is made long-living. Apart from
// the guard itself, which must load nothing it does not need.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { claudeDir } from '../core/paths.ts';
import { editSettingsFile, guardEdit, preToolSees } from './settings.ts';

const settingsFile = () => join(claudeDir(), 'settings.json');

let seen: { stamp: string; on: boolean } | null = null;

/** Claude Code calls Vitrine before every Bash command, by its settings now. */
export function guardInstalled(path = settingsFile()): boolean {
  try {
    const st = statSync(path);
    const stamp = `${path}:${st.size}:${st.mtimeMs}`;
    if (seen?.stamp !== stamp) {
      seen = { stamp, on: preToolSees(readFileSync(path, 'utf8'), 'Bash') };
    }
    return seen.on;
  } catch {
    return false;
  }
}

/**
 * Has Claude Code ask before a Bash command, where Vitrine's hooks are installed. A file that cannot
 * be edited is left as it is: the session then waits, and its page says what to run.
 */
export function installGuard(path = settingsFile()): boolean {
  if (guardInstalled(path)) return true;
  try {
    editSettingsFile(path, guardEdit);
  } catch (error) {
    console.error('vitrine: the guard of long-living sessions:', error);
  }
  return guardInstalled(path);
}
