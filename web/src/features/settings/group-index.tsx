// The Settings page's group index: every group of the page, in its order, beside the one group
// shown on a wide screen (with the sections of a long one under its name), as a chooser at the top
// of a narrow one, and on a phone as a page of its own (GroupList). Choosing a group shows it, its
// heading taking the focus; while a search shows several, it follows the scroll and jumps to one.
// It comes first in the tab order; ] and [ step through the groups (the page's keys, listed in the
// ? overlay and offered in the palette).
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SETTINGS } from '@/lib/glossary-settings';
import { anchorOf, groupHref, type PageGroup, sectionAnchor } from '@/lib/settings-page';
import { cn } from '@/lib/utils';

/**
 * Scrolls a group to the top and gives its heading the focus, so the next Tab goes on inside it.
 * A near group glides there; a far one is there at once, as a long glide takes seconds.
 */
export const jumpToGroup = (id: string): void => jumpTo(anchorOf(id), 'h2');

/** The same for a section of a long group, by its id in the page (lib/settings-page.ts). */
export const jumpToSection = (anchor: string): void => jumpTo(anchor, 'h3');

function jumpTo(anchor: string, heading: 'h2' | 'h3'): void {
  const section = document.getElementById(anchor);
  if (!section) return;
  // Reduce motion: "on" always, "off" never, else as the system asks.
  const motion = document.documentElement.dataset.motion;
  const still =
    motion === 'on' ||
    (motion !== 'off' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const near = Math.abs(section.getBoundingClientRect().top) < window.innerHeight * 1.5;
  section.scrollIntoView({ block: 'start', behavior: near && !still ? 'smooth' : 'auto' });
  section.querySelector<HTMLElement>(heading)?.focus({ preventScroll: true });
}

/** A group just shown: its heading takes the focus and is in view. */
export function focusGroup(id: string): void {
  const heading = document.getElementById(anchorOf(id))?.querySelector<HTMLElement>('h2');
  heading?.scrollIntoView({ block: 'nearest' });
  heading?.focus({ preventScroll: true });
}

/**
 * A link to one setting (`?q=<its name>`) shows its whole group: the setting's row comes into
 * view, the one of that name before one that only mentions it.
 */
export function showMatch(words: string): void {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-group] [data-match]')].filter(
    (row) => row.offsetParent !== null,
  );
  const name = words.toLowerCase();
  const row = rows.find((r) => r.textContent?.trim().toLowerCase().startsWith(name)) ?? rows[0];
  if (!row) return;
  const box = row.getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight) row.scrollIntoView({ block: 'center' });
}

/** A phone's Settings with no group chosen: the groups, one row each. */
export function GroupList({
  groups,
  onJump,
}: {
  groups: readonly PageGroup[];
  onJump: (id: string) => void;
}): ReactNode {
  return (
    <nav aria-label={SETTINGS.groupsLabel}>
      <ul className="card divide-y overflow-hidden">
        {groups.map((g) => (
          <li key={g.id}>
            <a
              href={groupHref(g.id)}
              data-group-link={g.id}
              onClick={(event) => {
                event.preventDefault();
                onJump(g.id);
              }}
              className="flex min-h-12 items-center gap-3 px-4 py-2.5 text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-fill"
            >
              <span className="min-w-0 flex-1">{g.label}</span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The sections of the group shown, under its name in the index: each jumps to its heading. */
function SectionEntries({
  group,
  sections,
}: {
  group: PageGroup;
  sections: readonly string[];
}): ReactNode {
  return (
    <ul
      aria-label={SETTINGS.sectionsLabel(group.label)}
      data-section-links=""
      className="mt-0.5 mb-1 ml-3 grid gap-0.5 border-l pl-2"
    >
      {sections.map((title) => {
        const anchor = sectionAnchor(group.id, title);
        return (
          <li key={anchor}>
            <a
              href={`${groupHref(group.id)}#${anchor}`}
              onClick={(event) => {
                // A new tab or window opens the group; a plain press jumps here.
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                jumpToSection(anchor);
              }}
              className="block rounded-lg px-2 py-1 text-muted-foreground text-xs outline-none transition-colors hover:bg-fill hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {title}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function GroupIndex({
  groups,
  current,
  sections = [],
  onJump,
}: {
  /** The page's groups, or those the search leaves on it. */
  groups: readonly PageGroup[];
  current: string | null;
  /** The names of the current group's sections, when it has them. */
  sections?: readonly string[];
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
      <nav
        aria-label={SETTINGS.groupsLabel}
        // Its own height at the page's top, where it starts lower than it sticks: it ends in the window.
        className="-mx-1 sticky top-20 hidden max-h-[calc(100dvh-10rem)] self-start overflow-y-auto px-1 pb-1 xl:block"
      >
        <p className="px-3 pb-2 font-medium text-muted-foreground text-xs">{SETTINGS.groups}</p>
        <ul className="grid gap-0.5">
          {groups.map((g) => (
            <li key={g.id}>
              <a
                href={groupHref(g.id)}
                aria-current={g.id === at ? 'location' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  onJump(g.id);
                }}
                // The current group as the sidebar marks its chosen row: the blue tint, a blue
                // label and weight; a hovered one the grey fill (docs/web.md, design system).
                className={cn(
                  'block rounded-lg px-3 py-[0.3125rem] text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  g.id === at
                    ? 'bg-tint font-medium text-tint-ink'
                    : 'text-muted-foreground hover:bg-fill hover:text-foreground',
                )}
              >
                {g.label}
              </a>
              {g.id === at && sections.length > 0 && (
                <SectionEntries group={g} sections={sections} />
              )}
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
