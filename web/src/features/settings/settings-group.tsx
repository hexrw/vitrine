import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useId,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SETTINGS } from '@/lib/glossary-settings';
import { groupHref, markWords, matchesText, namesGroup, sectionAnchor } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { jumpToSection } from './group-index';

/** What the page is searched for ('' for nothing): a group then shows the rows it finds alone. */
export const SearchedFor = createContext('');

/** Text with the search's words marked in it. */
export function Marked({ text, query }: { text: string; query?: string }): ReactNode {
  if (!query) return text;
  // Each piece is keyed by where it starts in the text.
  const starts: { at: number; text: string; hit: boolean }[] = [];
  let at = 0;
  for (const part of markWords(text, query)) {
    starts.push({ ...part, at });
    at += part.text.length;
  }
  return starts.map((part) =>
    part.hit ? (
      <mark key={part.at} className="rounded-[0.1875rem] bg-tint px-px text-tint-ink">
        {part.text}
      </mark>
    ) : (
      <Fragment key={part.at}>{part.text}</Fragment>
    ),
  );
}

/** A setting's way back to its default: shown while it differs. */
export interface RowReset {
  /** The setting's name, for the button's label. */
  setting: string;
  /** The default, in words. */
  to: string;
  /** The setting is a list: the button says so in short, its items in the tooltip. */
  list?: boolean;
  onReset: () => void;
}

/**
 * One setting: what it is and does on the left, its control on the right (stacked on a phone),
 * and while it differs from its default a way back under the description. A row the search found
 * is tinted and its words marked; the others of its group are left out (Group).
 */
export function Row({
  title,
  settings,
  description,
  htmlFor,
  reset,
  match = false,
  query,
  wide,
  children,
}: {
  title: string;
  /** The settings it is the row of, by key with a space between: each stands on the page once. */
  settings?: string;
  description: ReactNode;
  htmlFor?: string;
  reset?: RowReset | null;
  /** The search found this row. */
  match?: boolean;
  /** The search's words, marked in the title and description. */
  query?: string;
  /** The control takes the row's whole width, under the words. */
  wide?: boolean;
  children: ReactNode;
}) {
  const marked = match ? query : undefined;
  return (
    <div
      data-match={match || undefined}
      data-setting={settings}
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4',
        match && 'bg-[var(--accent-wash)]',
      )}
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="font-semibold text-[0.9375rem]">
            {/* One piece of text: the label lays its children out with gaps. */}
            <span>
              <Marked text={title} query={marked} />
            </span>
          </Label>
        ) : (
          <p className="type-card-title">
            <Marked text={title} query={marked} />
          </p>
        )}
        <p className="mt-0.5 text-muted-foreground text-sm">
          {typeof description === 'string' ? (
            <Marked text={description} query={marked} />
          ) : (
            description
          )}
        </p>
        {reset && (
          <Button
            variant="link"
            size="sm"
            onClick={reset.onReset}
            aria-label={SETTINGS.resetLabel(reset.setting, reset.to)}
            title={reset.list ? SETTINGS.resetTo(reset.to) : undefined}
            className="mt-0.5 h-auto p-0 text-link text-sm"
          >
            {reset.list ? SETTINGS.resetToDefaults : SETTINGS.resetTo(reset.to)}
          </Button>
        )}
      </div>
      <div className={wide ? 'min-w-0 basis-full' : 'max-w-full shrink-0'}>{children}</div>
    </div>
  );
}

/** A long group's section as the page draws it; a null title: rows no section names. */
export interface GroupSection {
  title: string | null;
  rows: ReactNode;
}

/** A long group's sections in one line at its top, on a wide screen: each jumps to its heading. */
function SectionLinks({
  group,
  label,
  sections,
}: {
  group: string;
  label: string;
  sections: readonly GroupSection[];
}): ReactNode {
  return (
    <nav
      aria-label={SETTINGS.sectionsLabel(label)}
      data-section-links=""
      className="hidden flex-wrap gap-2 xl:flex"
    >
      {sections.map(({ title }) => {
        if (title === null) return null;
        const anchor = sectionAnchor(group, title);
        return (
          <Button key={anchor} asChild variant="outline" size="sm">
            <a
              href={`${groupHref(group)}#${anchor}`}
              onClick={(event) => {
                // A new tab or window opens the group; a plain press jumps here.
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                jumpToSection(anchor);
              }}
            >
              {title}
            </a>
          </Button>
        );
      })}
    </nav>
  );
}

/** A long group's settings: a titled card per section, their list over them unless `plain`. */
export function GroupSections({
  group,
  label,
  sections,
  plain = false,
}: {
  /** The group's id and its name. */
  group: string;
  label: string;
  sections: readonly GroupSection[];
  /** Without the list of sections: while a search shows several groups. */
  plain?: boolean;
}): ReactNode {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {!plain && <SectionLinks group={group} label={label} sections={sections} />}
      {sections.map(({ title, rows }) => (
        <div
          key={title ?? ''}
          id={title === null ? undefined : sectionAnchor(group, title)}
          data-group-section={title ?? ''}
          className="grid scroll-mt-32 grid-cols-[minmax(0,1fr)] gap-2 xl:scroll-mt-20"
        >
          {title !== null && (
            <h3
              tabIndex={-1}
              className="w-fit font-medium text-muted-foreground text-sm outline-none focus-visible:rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {title}
            </h3>
          )}
          <div data-group-card="" className="card min-w-0 divide-y overflow-hidden">
            {rows}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A group of settings: its name and what it is about (with `aside` beside them: a preview, a way
 * to reset the group; under them on a narrow screen), then the settings on a panel of the page's
 * whole width, or on a panel per section (`sections`, a GroupSections) before what is left.
 *
 * While the page is searched it shows the rows found alone under its name (`data-group-partial`;
 * app.css leaves the others out), with a button for the whole group. A search that is the group's
 * own name shows it whole.
 */
export function Group({
  title,
  description,
  aside,
  hidden,
  anchor,
  sections,
  children,
}: {
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  /** The settings of a long group, in its sections. */
  sections?: ReactNode;
  /** Left out by the search. */
  hidden?: boolean;
  /** Its id, for the page's group index to jump to (its heading takes the focus). */
  anchor?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const query = useContext(SearchedFor);
  const [wholeFor, setWholeFor] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const partial = query !== '' && wholeFor !== query && !namesGroup(title, query);
  // The search's own finding: the group by its name and description rather than by a row.
  const words = typeof description === 'string' ? description : '';
  const described = !partial || matchesText(`${title} ${words}`, query);
  return (
    <section
      id={anchor}
      aria-labelledby={id}
      hidden={hidden}
      data-group={anchor}
      data-group-partial={partial || undefined}
      className="grid scroll-mt-32 grid-cols-[minmax(0,1fr)] gap-3 xl:scroll-mt-20"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 max-w-[70ch] flex-[1_1_18rem] lg:flex-[1_1_12rem]">
          <h2
            id={id}
            ref={heading}
            tabIndex={-1}
            className="w-fit scroll-mt-32 type-section outline-none xl:scroll-mt-20 focus-visible:rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {title}
          </h2>
          {description && described && (
            <p className="mt-1 text-muted-foreground text-sm">{description}</p>
          )}
        </div>
        {aside && !partial && <div className="grid gap-3 empty:hidden">{aside}</div>}
      </div>
      {sections}
      {/* With sections it holds only what follows them, often nothing. */}
      <div
        data-group-card=""
        className={cn('card min-w-0 divide-y overflow-hidden', !!sections && 'mt-3 empty:hidden')}
      >
        {children}
      </div>
      {partial && (
        <Button
          variant="outline"
          size="sm"
          aria-label={SETTINGS.wholeGroupLabel(title)}
          onClick={() => {
            // This button goes with its press: the focus goes to the group it opened.
            heading.current?.focus();
            setWholeFor(query);
          }}
          className="w-fit"
        >
          {SETTINGS.wholeGroup}
        </Button>
      )}
    </section>
  );
}
