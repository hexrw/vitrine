// What the Skills page offers for a skill's row, as plain data: its context menu and its "more"
// button. Copy to, Move to and Delete open the dialogs of the skill's own page, and are disabled
// with the page's reason where it refuses them.
import type { SkillActions, SkillRefusal, SkillSummary } from '@shared/types';
import { ONLY_ON_MAC } from './glossary';
import { ROW_MENU } from './glossary-menus';
import { REFUSAL, SKILLS } from './glossary-skills';
import type { MenuEntry } from './row-menu';

export type SkillAction =
  | 'open'
  | 'openTab'
  | 'switch'
  | 'copyTo'
  | 'moveTo'
  | 'copyName'
  | 'copyPath'
  | 'delete';

export interface SkillMenuContext {
  /** The plugin it comes with, when turning it off turns the plugin off. */
  plugin: string | null;
  /** Whether this page may turn skills off and on (the quick switch shows). */
  switchable: boolean;
  /**
   * What the skill's page allows (its detail's `actions`): Copy to, Move to and Delete show when
   * given, null while it is read. Left out, so are they.
   */
  actions?: SkillActions | null;
  /** Why what it allows could not be read. */
  actionsError?: string | null;
  /** A paired device: skills change only on the Mac (src/server/mac-only.ts). */
  away?: boolean;
}

export function skillMenu(skill: SkillSummary, ctx: SkillMenuContext): MenuEntry<SkillAction>[] {
  const on = skill.off !== true;
  const manage = ctx.actions !== undefined;
  const why = (refusal: SkillRefusal | null | undefined): string | null =>
    ctx.away
      ? ONLY_ON_MAC
      : ctx.actionsError ||
        (ctx.actions ? (refusal ? REFUSAL[refusal] : null) : SKILLS.checkingActions);
  const entries: (MenuEntry<SkillAction> | null)[] = [
    { id: 'open', label: ROW_MENU.open, group: 'open', keys: ['Enter'] },
    { id: 'openTab', label: ROW_MENU.openTab, group: 'open' },
    ctx.switchable && skill.switchable
      ? {
          id: 'switch',
          label: ctx.plugin
            ? on
              ? SKILLS.turnPluginOff(ctx.plugin)
              : SKILLS.turnPluginOn(ctx.plugin)
            : on
              ? SKILLS.turnOff(skill.name)
              : SKILLS.turnOn(skill.name),
          group: 'state',
          disabled: ctx.away ? ONLY_ON_MAC : null,
        }
      : null,
    manage
      ? { id: 'copyTo', label: SKILLS.copyTo, group: 'organise', disabled: why(ctx.actions?.copy) }
      : null,
    manage
      ? { id: 'moveTo', label: SKILLS.moveTo, group: 'organise', disabled: why(ctx.actions?.move) }
      : null,
    { id: 'copyName', label: ROW_MENU.copyName, group: 'copy' },
    { id: 'copyPath', label: SKILLS.copyPath, group: 'copy' },
    manage
      ? {
          id: 'delete',
          label: SKILLS.deleteSkill,
          group: 'danger',
          disabled: why(ctx.actions?.delete),
        }
      : null,
  ];
  return entries.filter((e): e is MenuEntry<SkillAction> => e !== null);
}
