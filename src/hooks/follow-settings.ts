// What a switch of a setting changes outside the store, at once. The vault (docs/vault.md) and the
// mailboxes (docs/mail.md): each one's allow rules in Claude Code's settings.json (ruleEdit, only
// where Vitrine's hooks are). The Vitrine block of the global instructions (refreshBlock, only
// where the block is) holds the parts marked for the vault, the mailboxes, the heavy slot,
// improvements, the question tool, Composio's apps and the master only while each is on, as
// install.sh writes it, so a switch of any of them writes the block again. The `instructions` setting is the block's
// form: a change of it writes the block in that form, there before or not, or takes it out
// (writeForm). Run by the settings'
// routes (src/server/settings-routes.ts) and `vitrine settings set|reset`; the heavy slot's switch
// (`vitrine slot on|off`, the slot's config route) runs followSlot.
import { join } from 'node:path';
import { claudeDir, rootDir } from '../core/paths.ts';
import { readConfig } from '../core/slot-config.ts';
import type { AppSettings } from '../shared/types.ts';
import { type BlockFlags, type BlockForm, refreshBlock, writeForm } from './instructions.ts';
import { COMPOSIO_RULE, editSettingsFile, MAIL_RULE, ruleEdit, VAULT_RULES } from './settings.ts';

export interface FollowPlaces {
  /** Claude Code's folder: settings.json and CLAUDE.md (tests: a temporary one). */
  claude?: string;
  /** The checkout whose instructions.md or instructions-short.md the block is written from. */
  root?: string;
  /** Whether the heavy slot is on; read from its config when not given. */
  slot?: boolean;
}

/** The settings the block follows: its form, and its marked parts' features. */
export type BlockSettings = Pick<
  AppSettings,
  | 'instructions'
  | 'vault'
  | 'mailboxes'
  | 'improvements'
  | 'questionTool'
  | 'composio'
  | 'master'
  | 'masterTalk'
>;

/** The block's form from the settings: full when unset. */
export const blockForm = (settings: BlockSettings): BlockForm => settings.instructions ?? 'full';

/** The block's features from the settings (each at its default when unset) and the slot's switch. */
export const blockFlags = (settings: BlockSettings, slot: boolean): BlockFlags => ({
  vault: settings.vault === true,
  // The mailboxes' sentence needs the vault on too: they live in it.
  mailboxes: settings.vault === true && settings.mailboxes === true,
  slot,
  improvements: settings.improvements !== false,
  questionTool: settings.questionTool !== false,
  composio: settings.composio === true,
  masterTalk: settings.master !== false && settings.masterTalk !== false,
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Writes the block again with `flags`; its line, or none when the block is not there or the same. */
function rewriteBlock(
  form: BlockForm,
  flags: BlockFlags,
  claude: string,
  root: string,
  what: string,
): string[] {
  const memory = join(claude, 'CLAUDE.md');
  try {
    return refreshBlock(memory, root, form, flags)
      ? [`the Vitrine block in ${memory} ${what}`]
      : [];
  } catch (error) {
    return [`${memory} left as it is: ${message(error)}`];
  }
}

/** Writes the block in the form just chosen, or takes it out; its line, or none when it was so. */
function changeForm(form: BlockForm, flags: BlockFlags, claude: string, root: string): string[] {
  const memory = join(claude, 'CLAUDE.md');
  try {
    if (writeForm(memory, root, form, flags) === null) return [];
    return [
      form === 'off'
        ? `the Vitrine block taken out of ${memory}`
        : `the Vitrine block in ${memory} written in its ${form} form`,
    ];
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
  const changed = [
    was.vault !== now.vault ? said(now.vault, 'the vault') : null,
    was.mailboxes !== now.mailboxes ? said(now.mailboxes, 'the mailboxes') : null,
    was.improvements !== now.improvements ? said(now.improvements, 'improvements') : null,
    was.questionTool !== now.questionTool ? said(now.questionTool, 'the ask_owner tool') : null,
    was.composio !== now.composio ? said(now.composio, 'the Composio apps') : null,
    was.masterTalk !== now.masterTalk ? said(now.masterTalk, 'writing to the master') : null,
  ].filter((part): part is string => part !== null);
  const form = blockForm(after);
  const reformed = form !== blockForm(before);
  if (!reformed && changed.length === 0) return lines;
  const flags = { ...now, slot: slot ?? readConfig().enabled };
  return [
    ...lines,
    ...(reformed
      ? changeForm(form, flags, claude, root)
      : rewriteBlock(form, flags, claude, root, changed.join(', '))),
  ];
}

/** The heavy slot switched `on` or off: the block's line about it follows. */
export function followSlot(
  on: boolean,
  settings: BlockSettings,
  { claude = claudeDir(), root = rootDir() }: FollowPlaces = {},
): string[] {
  return rewriteBlock(
    blockForm(settings),
    blockFlags(settings, on),
    claude,
    root,
    said(on, 'the heavy slot'),
  );
}
