// What the Skills page offers for a skill's row, as plain data: its context menu and its "more"
// button. Copy to, Move to and Delete stay on the skill's own page, where their dialogs are.
import type { SkillSummary } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { SKILLS } from './glossary-skills';
import type { MenuEntry } from './row-menu';

export type SkillAction = 'open' | 'openTab' | 'switch' | 'copyName' | 'copyPath';

export interface SkillMenuContext {
  /** The plugin it comes with, when turning it off turns the plugin off. */
  plugin: string | null;
  /** Whether this page may turn skills off and on (the quick switch shows). */
  switchable: boolean;
}

export function skillMenu(skill: SkillSummary, ctx: SkillMenuContext): MenuEntry<SkillAction>[] {
  const on = skill.off !== true;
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
        }
      : null,
    { id: 'copyName', label: ROW_MENU.copyName, group: 'copy' },
    { id: 'copyPath', label: SKILLS.copyPath, group: 'copy' },
  ];
  return entries.filter((e): e is MenuEntry<SkillAction> => e !== null);
}
