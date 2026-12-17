// The Settings page's group index: every group of the page, in its order, beside the settings on
// a wide screen and as a chooser at the top of a narrow one. It follows the scroll, jumps to a
// group (its heading takes the focus) and comes first in the tab order; ] and [ step through the
// groups (the page's keys, listed in the ? overlay and offered in the palette).
import { type ReactNode, useRef } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SETTINGS } from '@/lib/glossary-settings';
import type { PageGroup } from '@/lib/settings-page';
import { cn } from '@/lib/utils';

/** A group's id on the page, for the index to jump to. */
export const anchorOf = (id: string): string => `settings-${id}`;

/**
 * Scrolls a group to the top and gives its heading the focus, so the next Tab goes on inside it.
 * A near group glides there; a far one is there at once, as a long glide takes seconds.
 */
export function jumpToGroup(id: string): void {
  const section = document.getElementById(anchorOf(id));
  if (!section) return;
  // Reduce motion: "on" always, "off" never, else as the system asks.
  const motion = document.documentElement.dataset.motion;
  const still =
    motion === 'on' ||
    (motion !== 'off' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const near = Math.abs(section.getBoundingClientRect().top) < window.innerHeight * 1.5;
  section.scrollIntoView({ block: 'start', behavior: near && !still ? 'smooth' : 'auto' });
  section.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
}

export function GroupIndex({
  groups,
  current,
  onJump,
}: {
  /** The groups the search leaves on the page. */
  groups: readonly PageGroup[];
  current: string | null;
  onJump: (id: string) => void;
}): ReactNode {
  // A choice from the narrow chooser jumps once the chooser has closed, and the focus goes to the
  // group rather than back to the chooser. Picking the group it already shows changes no value,
  // and still jumps to that group's heading: only Escape or a press outside closes it in place.
  const chosen = useRef<string | null>(null);
  const dismissed = useRef(false);
  if (groups.length === 0) return null;
  const at = current && groups.some((g) => g.id === current) ? current : (groups[0]?.id ?? '');
  return (
    <>
      <nav aria-label={SETTINGS.groupsLabel} className="sticky top-20 hidden self-start xl:block">
        <p className="px-3 pb-2 font-medium text-muted-foreground text-xs">{SETTINGS.groups}</p>
        <ul className="grid gap-0.5">
          {groups.map((g) => (
            <li key={g.id}>
              <a
                href={`#${anchorOf(g.id)}`}
                aria-current={g.id === at ? 'location' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  onJump(g.id);
                }}
                // The current group as the sidebar marks its chosen row: the blue tint, a blue
                // label and weight; a hovered one the grey fill (docs/web.md, design system).
                className={cn(
                  'block rounded-lg px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  g.id === at
                    ? 'bg-tint font-medium text-tint-ink'
                    : 'text-muted-foreground hover:bg-fill hover:text-foreground',
                )}
              >
                {g.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sticky top-16 z-20 -mx-1 py-2 xl:hidden">
        <Select
          value={at}
          onValueChange={(id) => {
            chosen.current = id;
          }}
          onOpenChange={(open) => {
            if (!open) return;
            chosen.current = null;
            dismissed.current = false;
          }}
        >
          <SelectTrigger aria-label={SETTINGS.groupsLabel} className="glass w-full sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            onEscapeKeyDown={() => {
              dismissed.current = true;
            }}
            onPointerDownOutside={() => {
              dismissed.current = true;
            }}
            onCloseAutoFocus={(event) => {
              const id = dismissed.current ? null : (chosen.current ?? at);
              chosen.current = null;
              if (!id) return;
              event.preventDefault();
              onJump(id);
            }}
          >
            {groups.map((g) => (
              <SelectItem key={g.id} value={g.id}>
                {g.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}
