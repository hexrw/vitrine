// The Inbox's list: its groups, each a heading over a sheet of rows (components/group-list.tsx), a
// group's quiet ones as one row at its end (lib/inbox.ts, foldQuiet). A row's left says whose it is,
// its title, second line, state's mark and time say what a glance needs; what it leads to is beside
// the list, or under its row in a narrow pane (inbox-detail.tsx). Text a session sent is shown as
// text only.
import type { InboxNotification } from '@shared/types';
import { Bell, ChevronDown, Layers, Repeat, Undo2, X } from 'lucide-react';
import { type FocusEvent, type ReactNode, useId } from 'react';
import {
  GROUP_ROWS,
  GROUP_SECTION,
  KindSign,
  LIST_HEADING,
  MORE_ON_PAGE,
  PAST_MORE,
  ROW_WHOLE,
  rowTint,
} from '@/components/group-list';
import { oneTabStop } from '@/components/one-tab-stop';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { useRowSwipe } from '@/components/row-swipe';
import { SkipTarget } from '@/components/skip-links';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useMarks } from '@/hooks/use-marks';
import type { Marks } from '@/lib/card-mark';
import { formatDateTime } from '@/lib/format';
import { INBOX, kindLabel } from '@/lib/glossary-inbox';
import { type InboxLine, kindsOf, noticeMark, noticeOwner, noticeSecond } from '@/lib/inbox';
import { settled } from '@/lib/inbox-acts';
import { canDismiss } from '@/lib/inbox-menu';
import { springs } from '@/lib/spring-open';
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

/** On hover and focus the time gives its place to the row's buttons; a finger has the menu alone. */
const TOOLS =
  'absolute top-2 right-1.5 flex items-center opacity-0 focus-within:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:-translate-y-1/2 pointer-coarse:opacity-100';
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

function NoticeLine({ n, view, marks }: { n: InboxNotification; view: ListView; marks: Marks }) {
  const titleId = useId();
  const { actions, menu } = view;
  const unread = n.readAt === null;
  const current = view.current === n.id;
  const kind = kindLabel(n.kind);
  const owner = noticeOwner(n, marks);
  const mark = noticeMark(n);
  const word = mark === 'idle' ? null : INBOX.markWord[mark];
  // On a phone a swipe to the left dismisses it; the toast's Undo brings it back.
  const gone = !!n.dismissedAt;
  const main = gone
    ? { label: INBOX.bringBack, icon: Undo2, run: () => actions.restore(n) }
    : canDismiss(n.kind, isPairedDevice())
      ? { label: INBOX.dismiss, icon: X, run: () => actions.dismiss(n) }
      : null;
  const under = current && view.inline ? view.under : null;
  // Its detail right under the row has the button with its name: one cross for it, not two.
  const inDetail = under !== null;
  const MainIcon = main?.icon;
  const swipe = useRowSwipe(
    // Where it stays in the list, a swipe shows its button instead of sweeping it away.
    main && { ...main, acts: !view.among },
    menu.triggers(n),
  );
  return (
    <li
      data-notification={n.id}
      data-unread={unread ? '' : undefined}
      aria-labelledby={titleId}
      {...swipe.row}
    >
      {swipe.strip}
      <div
        data-active={current}
        {...(n.sessionId ? springs('row', n.sessionId) : {})}
        style={rowTint(owner)}
        className="group/row tinted-row"
      >
        <button
          type="button"
          data-inbox-row={n.id}
          data-row-focus=""
          aria-current={current || undefined}
          aria-expanded={view.inline ? under !== null : undefined}
          onClick={() => actions.pick(n.id)}
          onFocus={(event) => looked(event) && actions.look(n.id)}
          className={cn(cardLink(true), 'w-full', PAST_MORE, under !== null && ROW_WHOLE)}
        >
          <CardFace
            mark={owner}
            picked={
              owner === null && <KindSign icon={n.about?.type === 'routine' ? Repeat : Bell} />
            }
            state={<StateShape shape={mark} label={word ?? kind} />}
            unread={unread}
            second={
              <span data-inbox-second="" className={CUT}>
                {gone && view.among && `${INBOX.dismissedView} · `}
                {settled(n) && `${INBOX.settled} · `}
                {noticeSecond(n, kind, under !== null)}
              </span>
            }
            warning={
              n.count > 1 && (
                <span title={INBOX.times(n.count)}>
                  <span aria-hidden="true">{INBOX.timesShort(n.count)}</span>
                  <span className="sr-only">{INBOX.times(n.count)}</span>
                </span>
              )
            }
            // As wide as a clock time, so the marks before it stand in one column.
            age={
              <time
                dateTime={new Date(n.latestAt).toISOString()}
                title={formatDateTime(n.latestAt, { weekday: true })}
                className="inline-block min-w-13"
              >
                {view.when(n.latestAt)}
              </time>
            }
          >
            <span id={titleId} title={n.title} className={under === null ? CUT : undefined}>
              {unread && <span className="sr-only">{INBOX.unreadMark}: </span>}
              {word && <span className="sr-only">{word}: </span>}
              {n.title}
            </span>
          </CardFace>
        </button>
        <div className={TOOLS}>
          {main && MainIcon && !inDetail && (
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
            className={cn('size-6 pointer-coarse:size-11', MORE_ON_PAGE)}
          />
        </div>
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
  marks,
}: {
  line: Extract<InboxLine, { fold: string }>;
  open: boolean;
  view: ListView;
  marks: Marks;
}) {
  const listId = useId();
  const { actions } = view;
  const name = INBOX.quietMany(line.items.length);
  const current = view.current === line.fold;
  return (
    <li>
      <div data-inbox-fold={line.fold} data-active={current} className="group/row tinted-row">
        <button
          type="button"
          data-inbox-row={line.fold}
          data-row-focus=""
          aria-current={current || undefined}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => actions.pick(line.fold)}
          onFocus={(event) => looked(event) && actions.look(line.fold)}
          className={cn(cardLink(false), 'w-full')}
        >
          <CardFace
            mark={null}
            picked={<KindSign icon={Layers} />}
            state={null}
            age={
              <ChevronDown
                aria-hidden="true"
                className={cn('ml-auto size-[0.875rem]', open && 'rotate-180')}
              />
            }
          >
            <span className="font-normal text-muted-foreground">
              {name}
              <span className="ml-2 text-xs">
                {kindsOf(line.items)
                  .map((k) => kindLabel(k.kind))
                  .join(', ')}
              </span>
            </span>
          </CardFace>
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
      {/* Its notices are rows of the same sheet, each with a hairline over it. */}
      <ul id={listId} hidden={!open} className="grouped-rows" data-lines="all">
        {open && line.items.map((n) => <NoticeLine key={n.id} n={n} view={view} marks={marks} />)}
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
  const marks = useMarks();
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
            className={cn('relative', GROUP_SECTION)}
          >
            <h2 id={id} className={cn(LIST_HEADING, group.onDismiss && 'pr-28')}>
              <span className="truncate">{group.title}</span>
              <span aria-hidden="true" className="font-normal tabular-nums">
                {group.count}
              </span>
            </h2>
            {group.onDismiss && (
              <Button
                variant="ghost"
                size="xs"
                className="absolute top-2.5 right-1 text-muted-foreground pointer-coarse:top-2"
                aria-label={`${INBOX.dismissThese}: ${group.title}`}
                onClick={group.onDismiss}
              >
                {INBOX.dismissThese}
              </Button>
            )}
            <ul className={GROUP_ROWS}>
              {group.lines.map((line) =>
                line.fold === null ? (
                  <NoticeLine key={line.item.id} n={line.item} view={view} marks={marks} />
                ) : (
                  <FoldLine
                    key={line.fold}
                    line={line}
                    open={open.has(line.fold)}
                    view={view}
                    marks={marks}
                  />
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
