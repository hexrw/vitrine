// What a switch of a setting changes outside the store, at once. The vault (docs/vault.md): its
// allow rule in Claude Code's settings.json (vaultRuleEdit, only where Vitrine's hooks are). The
// Vitrine block of the global instructions (refreshBlock, only where the block is) holds the parts
// marked for the vault, the heavy slot, improvements and the question tool only while each is on,
// as install.sh writes it, so a switch of any of them writes the block again. Run by the settings'
// routes (src/server/settings-routes.ts) and `vitrine settings set|reset`; the heavy slot's switch
// (`vitrine slot on|off`, the slot's config route) runs followSlot.
import { join } from 'node:path';
import { claudeDir, rootDir } from '../core/paths.ts';
import { readConfig } from '../core/slot-config.ts';
import type { AppSettings } from '../shared/types.ts';
import { type BlockFlags, refreshBlock } from './instructions.ts';
import { editSettingsFile, VAULT_RULE, vaultRuleEdit } from './settings.ts';

export interface FollowPlaces {
  /** Claude Code's folder: settings.json and CLAUDE.md (tests: a temporary one). */
  claude?: string;
  /** The checkout whose instructions.md the block is written from. */
  root?: string;
  /** Whether the heavy slot is on; read from its config when not given. */
  slot?: boolean;
}

/** The settings the block's marked parts follow. */
export type BlockSettings = Pick<AppSettings, 'vault' | 'improvements' | 'questionTool'>;

/** The block's features from the settings (each at its default when unset) and the slot's switch. */
export const blockFlags = (settings: BlockSettings, slot: boolean): BlockFlags => ({
  vault: settings.vault === true,
  slot,
  improvements: settings.improvements !== false,
  questionTool: settings.questionTool !== false,
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Writes the block again with `flags`; its line, or none when the block is not there or the same. */
function rewriteBlock(flags: BlockFlags, claude: string, root: string, what: string): string[] {
  const memory = join(claude, 'CLAUDE.md');
  try {
    return refreshBlock(memory, join(root, 'instructions.md'), flags)
      ? [`the Vitrine block in ${memory} ${what}`]
      : [];
  } catch (error) {
    return [`${memory} left as it is: ${message(error)}`];
  }
}

/** What a feature's switch says of the block. */
const said = (on: boolean, feature: string) => `${on ? 'now names' : 'no longer names'} ${feature}`;

/** What the switch changed, one line each; nothing when no setting the block follows changed. */
export function followSettings(
  before: BlockSettings,
  after: BlockSettings,
  { claude = claudeDir(), root = rootDir(), slot }: FollowPlaces = {},
): string[] {
  const was = blockFlags(before, false);
  const now = blockFlags(after, false);
  const lines: string[] = [];
  if (was.vault !== now.vault) {
    const settings = join(claude, 'settings.json');
    try {
      if (editSettingsFile(settings, vaultRuleEdit(now.vault)).changed) {
        lines.push(
          `${now.vault ? 'added' : 'removed'} the allow rule ${VAULT_RULE} in ${settings}`,
        );
      }
    } catch (error) {
      lines.push(`${settings} left as it is: ${message(error)}`);
    }
  }
  const changed = [
    was.vault !== now.vault ? said(now.vault, 'the vault') : null,
    was.improvements !== now.improvements ? said(now.improvements, 'improvements') : null,
    was.questionTool !== now.questionTool ? said(now.questionTool, 'the ask_owner tool') : null,
  ].filter((part): part is string => part !== null);
  if (changed.length === 0) return lines;
  const flags = { ...now, slot: slot ?? readConfig().enabled };
  return [...lines, ...rewriteBlock(flags, claude, root, changed.join(', '))];
}

/** The heavy slot switched `on` or off: the block's line about it follows. */
export function followSlot(
  on: boolean,
  settings: BlockSettings,
  { claude = claudeDir(), root = rootDir() }: FollowPlaces = {},
): string[] {
  return rewriteBlock(blockFlags(settings, on), claude, root, said(on, 'the heavy slot'));
}
