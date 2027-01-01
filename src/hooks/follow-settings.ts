// What a switch of a setting changes outside the store, at once. The vault (docs/vault.md), the
// mailboxes (docs/mail.md) and Composio: each one's allow rules in Claude Code's settings.json
// (ruleEdit, only where Vitrine's hooks are). What sessions are told follows every setting by itself,
// since a hook composes it when a session starts (src/hooks/instructions-note.ts). Only where a block
// of it still stands in Claude Code's global instructions (an older install's, or the one of
// `vitrine instructions --as-block`) is that block written again, or taken out when the text is
// switched off. Run by the settings' routes (src/server/settings-routes.ts) and
// `vitrine settings set|reset`; the heavy slot's switch (`vitrine slot on|off`, the slot's config
// route) runs followSlot.
import { join } from 'node:path';
import type { TextSettings } from '../core/instructions/compose.ts';
import { claudeDir } from '../core/paths.ts';
import { readConfig } from '../core/slot-config.ts';
import { blockBody, keptAsBlock, refreshBlock, writeBlock } from './instructions-move.ts';
import { COMPOSIO_RULE, editSettingsFile, MAIL_RULE, ruleEdit, VAULT_RULES } from './settings.ts';

export interface FollowPlaces {
  /** Claude Code's folder: settings.json and CLAUDE.md (tests: a temporary one). */
  claude?: string;
  /** The checkout or release whose texts the block is written from; this program's when not given. */
  root?: string;
  /** Whether the heavy slot is on; read from its config when not given. */
  slot?: boolean;
}

/** The settings that change something here when they are switched. */
export type FollowedSettings = TextSettings;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Writes a block that is there again when its text changed, and the one the owner keeps there or
 * not; its line, or none.
 */
function followBlock(
  was: [FollowedSettings, boolean],
  now: [FollowedSettings, boolean],
  { claude = claudeDir(), root }: FollowPlaces,
): string[] {
  const memory = join(claude, 'CLAUDE.md');
  try {
    const body = blockBody(...now, root);
    if (body === blockBody(...was, root)) return [];
    const did = keptAsBlock() ? writeBlock(memory, body) : refreshBlock(memory, body);
    return did ? [did] : [];
  } catch (error) {
    return [`${memory} left as it is: ${message(error)}`];
  }
}

/** What the switch changed, one line each; nothing when no setting the block follows changed. */
export function followSettings(
  before: FollowedSettings,
  after: FollowedSettings,
  places: FollowPlaces = {},
): string[] {
  const { claude = claudeDir(), slot = readConfig().enabled } = places;
  const lines: string[] = [];
  // Each allow rule follows its own setting: the vault's `vault`, the mailboxes' `mailboxes`, the
  // relayed reading tools' `composio`.
  const switches: [readonly string[], boolean | undefined, boolean | undefined][] = [
    [VAULT_RULES, before.vault, after.vault],
    [[MAIL_RULE], before.mailboxes, after.mailboxes],
    [[COMPOSIO_RULE], before.composio, after.composio],
  ];
  for (const [rules, from, to] of switches) {
    const on = to === true;
    if ((from === true) === on) continue;
    const settings = join(claude, 'settings.json');
    try {
      if (editSettingsFile(settings, ruleEdit(rules, on)).changed) {
        const named = `the allow rule${rules.length === 1 ? '' : 's'} ${rules.join(', ')}`;
        lines.push(`${on ? 'added' : 'removed'} ${named} in ${settings}`);
      }
    } catch (error) {
      lines.push(`${settings} left as it is: ${message(error)}`);
    }
  }
  return [...lines, ...followBlock([before, slot], [after, slot], places)];
}

/** The heavy slot switched `on` or off: a block's line about it follows. */
export const followSlot = (
  on: boolean,
  settings: FollowedSettings,
  places: FollowPlaces = {},
): string[] => followBlock([settings, !on], [settings, on], places);
