// The Settings page's group index: what is changed, then every group of the page under five
// headings, in the page's order, beside the one group shown on a wide screen (with the sections of a long one under its name), as a chooser at the top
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
import {
  anchorOf,
  CHANGED_ENTRY,
  groupHref,
  type PageGroup,
  sectionAnchor,
  underHeadings,
} from '@/lib/settings-page';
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

/** The index's first entry: how many settings differ from their defaults, and the way to them. */
function ChangedEntry({
  count,
  current,
  onJump,
  className,
}: {
  count: number;
  current: boolean;
  onJump: (id: string) => void;
  className: string;
}): ReactNode {
  return (
    <a
      href={groupHref(CHANGED_ENTRY)}
      data-index-changed={count}
      data-group-link={CHANGED_ENTRY}
      aria-label={SETTINGS.changedLabel(count)}
      aria-current={current ? 'location' : undefined}
      onClick={(event) => {
        event.preventDefault();
        onJump(CHANGED_ENTRY);
      }}
      className={className}
    >
      <span className="min-w-0 flex-1 truncate">{SETTINGS.changed}</span>
      <span className="fact shrink-0">{count}</span>
    </a>
  );
}

/** A phone's Settings with no group chosen: a card of groups under each heading, a row each. */
export function GroupList({
  groups,
  changed,
  onJump,
}: {
  groups: readonly PageGroup[];
  /** How many settings differ from their defaults. */
  changed: number;
  onJump: (id: string) => void;
}): ReactNode {
  const line =
    'flex min-h-(--group-row-h) items-center gap-3 px-3 text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-fill';
  return (
    <nav aria-label={SETTINGS.groupsLabel} className="grid gap-5">
      {changed > 0 && (
        <div className="grouped">
          <ChangedEntry count={changed} current={false} onJump={onJump} className={line} />
        </div>
      )}
      {underHeadings(groups).map((h) => (
        <div key={h.heading}>
          <p className="grouped-head pb-1.5 font-semibold text-muted-foreground text-xs">
            {SETTINGS.headings[h.heading]}
          </p>
          <ul aria-label={SETTINGS.headings[h.heading]} className="grouped">
            {h.groups.map((g) => (
              <li key={g.id} className="grouped-row">
                <a
                  href={groupHref(g.id)}
                  data-group-link={g.id}
                  onClick={(event) => {
                    event.preventDefault();
                    onJump(g.id);
                  }}
                  className={line}
                >
                  <span className="min-w-0 flex-1">{g.label}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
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
      className="mb-1 ml-3 grid grid-cols-[minmax(0,1fr)] border-l pl-1"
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
              className="block truncate rounded-sm px-2 py-1 text-muted-foreground text-xs no-underline outline-none hover:bg-fill hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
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
  changed = 0,
  current,
  sections = [],
  onJump,
}: {
  /** The page's groups, or those the search leaves on it. */
  groups: readonly PageGroup[];
  /** How many settings differ from their defaults; 0 while a search shows several groups. */
  changed?: number;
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
  const onChanged = current === CHANGED_ENTRY;
  const at =
    onChanged || (current && groups.some((g) => g.id === current))
      ? (current ?? '')
      : (groups[0]?.id ?? '');
  const line = (chosen: boolean) =>
    cn(
      'flex h-7 items-center gap-2 rounded-md px-2 text-sm no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
      // A sidebar's chosen row; a hovered one keeps its softer ink, so the two are told apart.
      chosen
        ? 'bg-fill-strong font-semibold text-foreground'
        : 'text-muted-foreground hover:bg-fill',
    );
  return (
    <>
      <nav
        aria-label={SETTINGS.groupsLabel}
        className="hidden min-h-0 overflow-y-auto pb-1 xl:grid xl:grid-cols-[minmax(0,1fr)] xl:content-start xl:gap-3"
      >
        {changed > 0 && (
          <ChangedEntry
            count={changed}
            current={onChanged}
            onJump={onJump}
            className={line(onChanged)}
          />
        )}
        {underHeadings(groups).map((h) => (
          <div key={h.heading}>
            <p className="px-2 pb-1 font-semibold text-muted-foreground text-xs">
              {SETTINGS.headings[h.heading]}
            </p>
            <ul aria-label={SETTINGS.headings[h.heading]}>
              {h.groups.map((g) => (
                <li key={g.id}>
                  <a
                    href={groupHref(g.id)}
                    data-index-group={g.id}
                    aria-current={g.id === at ? 'location' : undefined}
                    onClick={(event) => {
                      event.preventDefault();
                      onJump(g.id);
                    }}
                    className={line(g.id === at)}
                  >
                    <span className="min-w-0 truncate">{g.label}</span>
                  </a>
                  {g.id === at && sections.length > 0 && (
                    <SectionEntries group={g} sections={sections} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="sticky top-(--bar-h) z-20 -mx-1 bg-(--glass) px-1 py-2 xl:hidden">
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
          <SelectTrigger
            size="sm"
            aria-label={SETTINGS.groupsLabel}
            className="w-full bg-card sm:w-72 dark:bg-card"
          >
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
            {changed > 0 && (
              <SelectItem value={CHANGED_ENTRY}>{SETTINGS.changedLabel(changed)}</SelectItem>
            )}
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
