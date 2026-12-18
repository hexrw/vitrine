// What a switch of a setting changes outside the store, at once. The vault (docs/vault.md): its
// allow rule in Claude Code's settings.json (vaultRuleEdit, only where Vitrine's hooks are) and its
// sentences in the Vitrine block of the global instructions (refreshBlock, only where the block
// is) follow the `vault` setting, as `vitrine hooks install` and install.sh write them. Run by the
// settings' routes (src/server/settings-routes.ts) and `vitrine settings set|reset`.
import { join } from 'node:path';
import { claudeDir, rootDir } from '../core/paths.ts';
import type { AppSettings } from '../shared/types.ts';
import { refreshBlock } from './instructions.ts';
import { editSettingsFile, VAULT_RULE, vaultRuleEdit } from './settings.ts';

export interface FollowPlaces {
  /** Claude Code's folder: settings.json and CLAUDE.md (tests: a temporary one). */
  claude?: string;
  /** The checkout whose instructions.md the block is written from. */
  root?: string;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the switch changed, one line each; nothing when the vault setting stayed as it was. */
export function followSettings(
  before: Pick<AppSettings, 'vault'>,
  after: Pick<AppSettings, 'vault'>,
  { claude = claudeDir(), root = rootDir() }: FollowPlaces = {},
): string[] {
  const on = after.vault === true;
  if ((before.vault === true) === on) return [];
  const lines: string[] = [];
  const settings = join(claude, 'settings.json');
  try {
    if (editSettingsFile(settings, vaultRuleEdit(on)).changed) {
      lines.push(`${on ? 'added' : 'removed'} the allow rule ${VAULT_RULE} in ${settings}`);
    }
  } catch (error) {
    lines.push(`${settings} left as it is: ${message(error)}`);
  }
  const memory = join(claude, 'CLAUDE.md');
  try {
    if (refreshBlock(memory, join(root, 'instructions.md'), { vault: on })) {
      lines.push(
        `the Vitrine block in ${memory} ${on ? 'now names' : 'no longer names'} the vault`,
      );
    }
  } catch (error) {
    lines.push(`${memory} left as it is: ${message(error)}`);
  }
  return lines;
}
