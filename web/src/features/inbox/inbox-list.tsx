// The Inbox's list: its groups, each a heading and its lines (components/line.tsx), a group's quiet
// ones as one line at its end (lib/inbox.ts, foldQuiet). A line's mark, title, second line and time
// say what a glance needs; what it leads to is beside the list, or under its line in a narrow pane
// (inbox-detail.tsx). Text a session sent is shown as text only.
import type { InboxNotification } from '@shared/types';
import { ChevronDown, Undo2, X } from 'lucide-react';
import { type FocusEvent, type ReactNode, useId } from 'react';
import { Line, lineClass } from '@/components/line';
import { oneTabStop } from '@/components/one-tab-stop';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { SkipTarget } from '@/components/skip-links';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { formatDateTime } from '@/lib/format';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { type InboxLine, kindsOf, noticeMark, noticeSecond } from '@/lib/inbox';
import { settled } from '@/lib/inbox-acts';
import { canDismiss } from '@/lib/inbox-menu';
import { cn } from '@/lib/utils';

/** What a line can do; the page has the functions (inbox-page.tsx). */
export interface LineActions {
  /** Its text shows and it is read; a folded line opens. */
  pick: (id: string) => void;
  /** The arrows moved the focus to it. */
  look: (id: string) => void;
  dismiss: (n: InboxNotification) => void;
  /** Brings a dismissed one back. */
  restore: (n: InboxNotification) => void;
  dismissFold: (line: Extract<InboxLine, { fold: string }>) => void;
}

/** The lines are one Tab stop: ↑ ↓ move between them, → reaches a line's menu, Tab leaves. */
const LIST_KEYS = oneTabStop({
  items: '[data-inbox-row]',
  current: ['[data-inbox-row][aria-current="true"]', '[data-inbox-row]'],
  across: { row: '[data-notification], [data-inbox-fold]', right: '[data-row-more]' },
  keepTab: '[data-notification], [data-inbox-fold]',
});

/** On hover and focus the facts give their place to the line's buttons; a finger has the menu. */
const FACTS =
  'flex items-center gap-2 pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0 group-has-[[data-row-more][data-state=open]]/row:opacity-0';
const TOOLS =
  'absolute top-0.5 right-1 flex items-center opacity-0 focus-within:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:opacity-100';
/** One line of words, cut: on a phone too, where the whole title is on the notice's own page. */
const CUT = 'block overflow-hidden text-ellipsis whitespace-nowrap';

/** A key moved the focus here; a press on the line, which focuses it too, is `pick`'s. */
const looked = (event: FocusEvent<HTMLElement>) => event.currentTarget.matches(':focus-visible');

export interface ListView {
  /** The line whose detail shows; null on a phone until one was opened. */
  current: string | null;
  /** The detail of the current line, drawn under it in a narrow pane; null: closed, or beside. */
  under: ReactNode;
  /** Whether details open under their lines here. */
  inline: boolean;
  /** How a line writes its time: within a day the clock time alone. */
  when: (at: number) => string;
  actions: LineActions;
  menu: RowMenuControl<InboxNotification>;
  /** Dismissed ones stand among the others: each says so. */
  among: boolean;
}

function NoticeLine({ n, view }: { n: InboxNotification; view: ListView }) {
  const titleId = useId();
  const { actions, menu } = view;
  const unread = n.readAt === null;
  const current = view.current === n.id;
  const kind = kindLabel(n.kind);
  const mark = noticeMark(n);
  const word = mark === 'idle' ? null : INBOX.markWord[mark];
  // On a phone a swipe to the left dismisses it; the toast's Undo brings it back.
  const gone = !!n.dismissedAt;
  const main = gone
    ? { label: INBOX.bringBack, icon: Undo2, run: () => actions.restore(n) }
    : canDismiss(n.kind, isPairedDevice())
      ? { label: INBOX.dismiss, icon: X, run: () => actions.dismiss(n) }
      : null;
  const MainIcon = main?.icon;
  const swipe = useRowSwipe(
    // Where it stays in the list, a swipe shows its button instead of sweeping it away.
    main && { ...main, acts: !view.among },
    menu.triggers(n),
  );
  const under = current && view.inline ? view.under : null;
  return (
    <li
      data-notification={n.id}
      data-unread={unread ? '' : undefined}
      aria-labelledby={titleId}
      className="group/row relative"
      {...swipe.row}
    >
      {swipe.strip}
      <button
        type="button"
        data-inbox-row={n.id}
        data-row-focus=""
        aria-current={current || undefined}
        aria-expanded={view.inline ? under !== null : undefined}
        onClick={() => actions.pick(n.id)}
        onFocus={(event) => looked(event) && actions.look(n.id)}
        className={cn(lineClass({ open: current, two: true }), 'pointer-coarse:pr-12')}
      >
        <Line
          mark={<StateShape shape={mark} label={word ?? kind} />}
          unread={unread}
          second={
            <span data-inbox-second="" className={CUT}>
              {gone && view.among && `${INBOX.dismissedView} · `}
              {settled(n) && `${INBOX.settled} · `}
              {noticeSecond(n, kind)}
            </span>
          }
          facts={
            <span className={FACTS}>
              {n.count > 1 && (
                <span title={INBOX.times(n.count)}>
                  <span aria-hidden="true">{INBOX.timesShort(n.count)}</span>
                  <span className="sr-only">{INBOX.times(n.count)}</span>
                </span>
              )}
              <time
                dateTime={new Date(n.latestAt).toISOString()}
                title={formatDateTime(n.latestAt, { weekday: true })}
              >
                {view.when(n.latestAt)}
              </time>
            </span>
          }
        >
          <span id={titleId} title={n.title} className={CUT}>
            {unread && <span className="sr-only">{INBOX.unreadMark}: </span>}
            {word && <span className="sr-only">{word}: </span>}
            {n.title}
          </span>
        </Line>
      </button>
      <div className={TOOLS}>
        {main && MainIcon && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground pointer-coarse:hidden"
            aria-label={`${main.label}: ${n.title}`}
            title={main.label}
            tabIndex={-1}
            onClick={main.run}
          >
            <MainIcon aria-hidden="true" />
          </Button>
        )}
        <MoreButton
          name={n.title}
          expanded={menu.isOpenFor(n)}
          onOpen={(button) => menu.openAt(n, button, 'button')}
          className="size-6 pointer-coarse:size-11"
        />
      </div>
      {under}
    </li>
  );
}

/** A group's quiet notices as one line: how many and of which kinds; opened, each a line. */
function FoldLine({
  line,
  open,
  view,
}: {
  line: Extract<InboxLine, { fold: string }>;
  open: boolean;
  view: ListView;
}) {
  const listId = useId();
  const { actions } = view;
  const name = INBOX.quietMany(line.items.length);
  const current = view.current === line.fold;
  return (
    <li>
      <div data-inbox-fold={line.fold} className="group/row relative">
        <button
          type="button"
          data-inbox-row={line.fold}
          data-row-focus=""
          aria-current={current || undefined}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => actions.pick(line.fold)}
          onFocus={(event) => looked(event) && actions.look(line.fold)}
          className={cn(lineClass({ open: current }), 'text-muted-foreground')}
        >
          <Line
            facts={
              <span className={FACTS}>
                <ChevronDown
                  aria-hidden="true"
                  className={cn('size-[0.875rem]', open && 'rotate-180')}
                />
              </span>
            }
          >
            {name}
            <span className="ml-2 text-xs">
              {kindsOf(line.items)
                .map((k) => kindLabel(k.kind))
                .join(', ')}
            </span>
          </Line>
        </button>
        <div className={cn(TOOLS, 'pointer-coarse:hidden')}>
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label={`${INBOX.dismiss}: ${name}`}
            title={INBOX.dismiss}
            tabIndex={-1}
            onClick={() => actions.dismissFold(line)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <ul id={listId} hidden={!open} className="pl-(--gutter-w)">
        {open && line.items.map((n) => <NoticeLine key={n.id} n={n} view={view} />)}
      </ul>
    </li>
  );
}

export interface ListGroup {
  key: string;
  title: string;
  /** Notices in it, folded ones too. */
  count: number;
  lines: InboxLine[];
  /** Dismisses every one of them, where the group is a session's. */
  onDismiss?: () => void;
}

export function InboxList({
  groups,
  open,
  view,
  children,
}: {
  groups: readonly ListGroup[];
  /** The folded lines that stand open. */
  open: ReadonlySet<string>;
  view: ListView;
  /** Under the last group. */
  children?: ReactNode;
}) {
  return (
    <div data-page-list='[data-inbox-row][aria-current="true"]' {...LIST_KEYS}>
      <SkipTarget />
      {groups.map((group) => {
        const id = `inbox-group-${group.key}`;
        return (
          <section
            key={group.key}
            aria-labelledby={id}
            data-inbox-group={group.key}
            className="relative mt-2"
          >
            <h2
              id={id}
              className={cn(
                'flex h-7 min-w-0 items-center gap-1.5 px-2 text-xs',
                group.onDismiss && 'pr-28',
              )}
            >
              <span className="truncate font-semibold">{group.title}</span>
              <span aria-hidden="true" className="fact">
                {group.count}
              </span>
            </h2>
            {group.onDismiss && (
              <Button
                variant="ghost"
                size="xs"
                className="absolute top-0.5 right-1 text-muted-foreground pointer-coarse:top-0"
                aria-label={`${INBOX.dismissThese}: ${group.title}`}
                onClick={group.onDismiss}
              >
                {INBOX.dismissThese}
              </Button>
            )}
            <ul>
              {group.lines.map((line) =>
                line.fold === null ? (
                  <NoticeLine key={line.item.id} n={line.item} view={view} />
                ) : (
                  <FoldLine key={line.fold} line={line} open={open.has(line.fold)} view={view} />
                ),
              )}
            </ul>
          </section>
        );
      })}
      {children}
    </div>
  );
}
