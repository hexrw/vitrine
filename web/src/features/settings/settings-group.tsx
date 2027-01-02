import { RotateCcw } from 'lucide-react';
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SETTINGS } from '@/lib/glossary-settings';
import {
  CHANGED_ENTRY,
  markWords,
  matchesText,
  namesGroup,
  sectionAnchor,
} from '@/lib/settings-page';
import { cn } from '@/lib/utils';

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

/** A setting's way back to its default: a button beside its control while it differs. */
export interface RowReset {
  /** The setting's name, for the button's label. */
  setting: string;
  /** The default, in words. */
  to: string;
  /** The setting is a list: its default is several items. */
  list?: boolean;
  onReset: () => void;
}

/** The page shows the settings that differ from their defaults alone (the index's Changed). */
export const OnlyChanged = createContext(false);

/**
 * What a setting does: one line in grey under its name (two on a phone), cut where it does not
 * fit, with More for the rest. Whole while the search marks words in it.
 */
function Help({ setting, text, query }: { setting: string; text: string; query?: string }) {
  const line = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  const whole = open || !!query;
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || whole) return;
    const measure = () =>
      setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [whole]);
  return (
    <div className={cn('text-muted-foreground text-xs', !whole && 'flex items-end gap-1.5')}>
      <p
        ref={line}
        className={whole ? 'inline' : 'min-w-0 truncate phone:line-clamp-2 phone:whitespace-normal'}
      >
        <Marked text={text} query={query} />
      </p>
      {(cut || open) && !query && (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? SETTINGS.lessAbout(setting) : SETTINGS.moreAbout(setting)}
          onClick={() => setOpen(!open)}
          className={cn(
            // In the words' own ink: it unfolds them, and ten in a column would outshine the names.
            'shrink-0 rounded-sm font-medium outline-none hover:text-link hover:underline focus-visible:text-link focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:relative pointer-coarse:before:absolute pointer-coarse:before:-inset-3',
            open && 'ml-1.5',
          )}
        >
          {open ? SETTINGS.less : SETTINGS.more}
        </button>
      )}
    </div>
  );
}

/**
 * One setting, a row of its group's card, 44 px at least: its name and what it does at the left, its
 * control at the right. On a phone the name and the control share the first line and what it does goes
 * under both, as wide as the row; a control that is wide has the row's width under the words. While it
 * differs from its default a bar in ink stands before its name and the way back beside the control.
 * The words a search found are marked; the group's other rows are left out (Group), as are the
 * unchanged ones under Changed.
 */
export function Row({
  title,
  settings,
  description,
  htmlFor,
  reset,
  changed = !!reset,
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
  /** It is not at its default; as `reset` says where nothing else is known. */
  changed?: boolean;
  /** The search found this row. */
  match?: boolean;
  /** The search's words, marked in the title and description. */
  query?: string;
  /** The control takes the row's whole width, under the words. */
  wide?: boolean;
  children: ReactNode;
}) {
  const only = useContext(OnlyChanged);
  const marked = match ? query : undefined;
  return (
    <div
      data-match={match || (only && changed) || undefined}
      data-setting={settings}
      data-changed={changed || undefined}
      className="grouped-row flex min-h-(--group-row-h) flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-1.5 phone:gap-x-3 phone:gap-y-1 phone:py-2.5"
    >
      <div className="min-w-0 flex-[1_1_18rem] phone:contents">
        <div className="relative min-w-0 phone:flex-[1_1_8rem]">
          {changed && (
            <span
              role="img"
              aria-label={SETTINGS.isChanged}
              title={SETTINGS.isChanged}
              data-changed-mark=""
              className="absolute top-[0.1875rem] -left-2 h-3.5 w-0.5 rounded-full bg-foreground"
            />
          )}
          {htmlFor ? (
            // One piece of text: the label lays its children out with gaps.
            <Label htmlFor={htmlFor} className="font-normal text-sm leading-5">
              <span>
                <Marked text={title} query={marked} />
              </span>
            </Label>
          ) : (
            <p className="text-sm">
              <Marked text={title} query={marked} />
            </p>
          )}
        </div>
        {/* On a phone after the control on screen, but for a wide one, which has the last place. */}
        <div className={cn('min-w-0 phone:basis-full', !wide && 'phone:order-1')}>
          {typeof description === 'string' ? (
            <Help setting={title} text={description} query={marked} />
          ) : (
            // Words with a link, a button or a note in them are never cut.
            <div className="text-muted-foreground text-xs">{description}</div>
          )}
        </div>
      </div>
      <div
        className={cn(
          // At the right on a phone, also on a line of its own: the way back must not push it along.
          'flex items-center gap-1 phone:ml-auto',
          wide ? 'min-w-0 basis-full' : 'max-w-full shrink-0',
        )}
      >
        {reset && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={reset.onReset}
            aria-label={SETTINGS.resetLabel(reset.setting, reset.to)}
            title={
              reset.list ? `${SETTINGS.resetToDefaults}: ${reset.to}` : SETTINGS.resetTo(reset.to)
            }
            className={cn('shrink-0 text-muted-foreground', wide && 'order-last self-start')}
          >
            <RotateCcw aria-hidden="true" />
          </Button>
        )}
        {wide ? <div className="min-w-0 flex-1">{children}</div> : children}
      </div>
    </div>
  );
}

/** A long group's section as the page draws it; a null title: rows no section names. */
export interface GroupSection {
  title: string | null;
  rows: ReactNode;
}

/** A long group's settings: a heading and a card per section; the page's index lists them by name. */
export function GroupSections({
  group,
  sections,
}: {
  /** The group's id. */
  group: string;
  sections: readonly GroupSection[];
}): ReactNode {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {sections.map(({ title, rows }) => (
        <div
          key={title ?? ''}
          id={title === null ? undefined : sectionAnchor(group, title)}
          data-group-section={title ?? ''}
          className="grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-1.5 xl:scroll-mt-14"
        >
          {title !== null && (
            <h3
              tabIndex={-1}
              className="grouped-head w-fit font-semibold text-muted-foreground text-xs outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              {title}
            </h3>
          )}
          <div data-group-card="" className="grouped empty:hidden">
            {rows}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A group of settings: its name and what it is about (with `aside` beside them: a preview, a way
 * to reset the group; under them on a narrow screen), then its card of settings, or a heading and a
 * card per section (`sections`, a GroupSections) before what is left. Names stand over the words of
 * the rows, not over the card's edge.
 *
 * While the page is searched it shows the rows found alone under its name (`data-group-partial`;
 * app.css leaves the others out), with a button for the whole group. A search that is the group's
 * own name shows it whole. Under Changed it shows its changed rows alone, the same way.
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
  const onlyChanged = useContext(OnlyChanged);
  const asked = onlyChanged ? CHANGED_ENTRY : query;
  const partial = asked !== '' && wholeFor !== asked && !(query && namesGroup(title, query));
  // The search's own finding: the group by its name and description rather than by a row.
  const words = typeof description === 'string' ? description : '';
  const described = !partial || (query !== '' && matchesText(`${title} ${words}`, query));
  return (
    <section
      id={anchor}
      aria-labelledby={id}
      hidden={hidden}
      data-group={anchor}
      data-group-partial={partial || undefined}
      className="grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-2 xl:scroll-mt-14"
    >
      <div className="grouped-head flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 max-w-[70ch] flex-[1_1_18rem] lg:flex-[1_1_12rem]">
          <h2
            id={id}
            ref={heading}
            tabIndex={-1}
            className="w-fit scroll-mt-24 type-section outline-none xl:scroll-mt-14 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          >
            {title}
          </h2>
          {description && described && (
            <p className="text-muted-foreground text-xs">{description}</p>
          )}
        </div>
        {aside && !partial && <div className="grid gap-3 empty:hidden">{aside}</div>}
      </div>
      {sections}
      {/* With sections it holds only what follows them, often nothing. */}
      <div data-group-card="" className={cn('grouped empty:hidden', !!sections && 'mt-4')}>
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
            setWholeFor(asked);
          }}
          className="w-fit"
        >
          {SETTINGS.wholeGroup}
        </Button>
      )}
    </section>
  );
}
