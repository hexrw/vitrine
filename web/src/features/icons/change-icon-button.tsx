// A page's own mark as a button: a session's page and a project's page show it beside their
// title, and a click or Enter opens Change icon… (the same dialog as the menus and the palette).
import type { IconChoice } from '@shared/types';
import { IconMark } from '@/components/icon-mark';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ROW_MENU } from '@/lib/glossary-menus';
import { openIconPicker, type PickerTarget } from './picker-host';

export function ChangeIconButton({
  target,
}: {
  target: Omit<PickerTarget, 'icon'> & { icon?: IconChoice | null };
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-change-icon=""
          aria-label={ROW_MENU.changeIconFor(target.label)}
          onClick={() => openIconPicker({ ...target, icon: target.icon ?? null })}
          className="press relative shrink-0 rounded-[28%] pointer-coarse:after:absolute pointer-coarse:after:-inset-2 pointer-coarse:after:content-[''] outline-none transition-transform hover:scale-[1.04] focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <IconMark icon={target.icon} label={target.label} seed={target.seed} size="md" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{ROW_MENU.changeIcon}</TooltipContent>
    </Tooltip>
  );
}
