// The sessions in Vitrine's terminals as the list shows them: under their group's heading (a
// project, a state, or none), each row with its state mark, ticket and title, its pull request
// (quiet: a failed check is a cross, never a red dot), how long since it last did something, a
// mark when something happened since the owner last looked, and a menu (rename, stop or wake, Keep
// awake, Done or Bring back, the session page, remove). Cmd or Ctrl click chooses a row, Shift
// click the rows from the last one chosen, for Done on several at once. A row is one line unless
// it has something to tell it from its neighbours (or what it waits on, or what to do first): that
// goes on a second line. Running rows are in full ink, the others quiet. In the owner's own order
// (By hand) a row drags to a new place within its group (Space on the handle, then the arrows,
// from the keyboard). On a touch screen every control is 44px tall.
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { HostedSession, PullRequestRef } from '@shared/types';
import { Link } from '@tanstack/react-router';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  GripVertical,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Doing } from '@/api/now';
import { BrowserBadge } from '@/components/browser-badge';
import { CacheMark } from '@/components/cache-mark';
import { HeavyMark } from '@/components/heavy-mark';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AnswersMark } from '@/features/answers/waiting-answers';
import { SessionInboxMark } from '@/features/inbox/inbox-mark';
import { stamp } from '@/lib/format';
import { LIFECYCLE, TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, hostedTitle, rowTitle } from '@/lib/hosted';
import { isArchived, type LifecycleLimits } from '@/lib/lifecycle';
import type { NewSessionSeed } from '@/lib/new-session';
import { moveId } from '@/lib/reorder';
import type { SlotRole } from '@/lib/slot';
import {
  activeAtOf,
  oneLine,
  reorderRun,
  rowDetail,
  shortAgo,
  stateOf,
  type TerminalGroup,
} from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { elsewhereNote } from '@/lib/where-running';
import { pullRequestChips, pullRequestLabel, pullRequestSentence } from '@/lib/work-status';
import { RenameField } from './rename-field';
import { SlotRowMark } from './slot-indicator';
import { StateMark } from './state-mark';
import { StateMarks } from './state-marks';
import { TOUCH_ITEM } from './touch';

/** A row's link, by session id. */
export const rowLink = (id: string) =>
  document.querySelector<HTMLElement>(`[data-session-link][href$="/${globalThis.CSS.escape(id)}"]`);

export interface SessionListActions {
  open(session: HostedSession): void;
  /** Cmd or Ctrl click: the row in or out of the choice; Shift click: the run from the last one. */
  choose(session: HostedSession, how: 'toggle' | 'range'): void;
  /** Done: the dialog, then archive. */
  done(session: HostedSession): void;
  /** Out of the archive, still asleep. */
  bringBack(session: HostedSession): void;
  keepAwake(session: HostedSession, on: boolean): void;
  rename(session: HostedSession, title: string | null): void;
  stop(session: HostedSession): void;
  wake(session: HostedSession): void;
  remove(session: HostedSession): void;
  reorder(ids: string[]): void;
  /**
   * Opens the new session dialog with what is known: a project, a folder. `from` takes the focus
   * back when it closes without a session (else what has the focus now).
   */
  newSession(seed: NewSessionSeed, from?: HTMLElement | null): void;
}

export interface SessionListProps {
  groups: readonly TerminalGroup[];
  /** Every session's id in the owner's order: what a drag rewrites. */
  allIds: readonly string[];
  selected: string | null;
  actions: SessionListActions;
  /** Without the daemon, nothing can be stopped or woken. */
  daemon: boolean;
  /** The session whose title is being edited in place. */
  renaming: string | null;
  onRenaming: (id: string | null) => void;
  /** Rows drag only in the owner's own order; otherwise this says why not. */
  dragOff: string | null;
  /** Grouped by project: the row names its folder rather than its project. */
  byProject: boolean;
  now: number;
  isUnseen: (session: HostedSession) => boolean;
  onToggleGroup: (key: string) => void;
  /** Whether a session holds the heavy slot or waits for it. */
  slotRoleOf?: (session: HostedSession) => SlotRole;
  /** What a running session does now and whether it uses a browser (api/now.ts). */
  doingOf?: (session: HostedSession) => Doing | null;
  /** The rows chosen for Done on several at once. */
  chosen?: readonly string[];
  /** The owner's life-cycle limits, for the words that name them. */
  limits?: LifecycleLimits;
}

export function SessionList({ groups, ...props }: SessionListProps) {
  return (
    <div className="grid gap-1">
      {groups.map((group) =>
        group.key === 'all' ? (
          <GroupRows key={group.key} group={group} label={TERMINAL.list} {...props} />
        ) : (
          <section key={group.key} aria-label={group.label} data-group={group.key}>
            <GroupHeading
              group={group}
              holdsSelected={group.sessions.some((s) => s.id === props.selected)}
              onToggle={() => props.onToggleGroup(group.key)}
              onNew={
                props.byProject ? (from) => props.actions.newSession(groupSeed(group), from) : null
              }
            />
            {!group.collapsed && <GroupRows group={group} label={group.label} {...props} />}
          </section>
        ),
      )}
    </div>
  );
}

/** A project group's new session: in its project, or in the folder of a group without one. */
function groupSeed(group: TerminalGroup): NewSessionSeed {
  if (group.key.startsWith('p:')) return { project: group.key.slice(2) };
  return { folder: group.sessions[0]?.cwd ?? null };
}

/**
 * A group's heading: folds it; says how many it holds and how many of them need the owner. By
 * project, a + at its end starts a session in that project.
 */
function GroupHeading({
  group,
  holdsSelected,
  onToggle,
  onNew,
}: {
  group: TerminalGroup;
  holdsSelected: boolean;
  onToggle: () => void;
  onNew: ((from: HTMLElement) => void) | null;
}) {
  return (
    <h2 className="group/heading sticky top-0 z-[2] flex items-center gap-0.5 bg-card pt-0.5">
      <button
        type="button"
        aria-expanded={!group.collapsed}
        data-group-heading={group.key}
        onClick={onToggle}
        className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-left outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft',
            !group.collapsed && 'rotate-90',
          )}
        />
        <span className="min-w-0 truncate font-semibold text-[0.8125rem]">{group.label}</span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          <span className="sr-only">, </span>
          {group.sessions.length}
          <span className="sr-only"> {group.sessions.length === 1 ? 'session' : 'sessions'}</span>
        </span>
        {holdsSelected && group.collapsed && (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
        )}
        {group.needs > 0 && (
          <span className="ml-auto inline-flex h-5 shrink-0 items-center rounded-full bg-waiting-wash px-1.5 font-semibold text-[0.6875rem] text-waiting-ink tabular-nums">
            <span className="sr-only">, </span>
            {TERMINAL.needCount(group.needs)}
          </span>
        )}
      </button>
      {onNew && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={TERMINAL.newIn(group.label)}
          title={TERMINAL.newIn(group.label)}
          data-group-new={group.key}
          onClick={(event) => onNew(event.currentTarget)}
          // Always there, quietly; full strength on hover or focus. 44 px to a finger.
          className="size-6 shrink-0 rounded-lg text-muted-foreground/55 hover:text-foreground focus-visible:text-foreground group-hover/heading:text-muted-foreground pointer-coarse:size-11 pointer-coarse:text-muted-foreground"
        >
          <Plus aria-hidden="true" />
        </Button>
      )}
    </h2>
  );
}

/**
 * A dragged row stays in its group's list and moves up and down only: dropped past the group's
 * end, it goes to that end of its group.
 */
const withinGroup: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) => {
  if (!draggingNodeRect || !containerNodeRect) return { ...transform, x: 0 };
  const top = containerNodeRect.top - draggingNodeRect.top;
  const bottom = containerNodeRect.bottom - draggingNodeRect.bottom;
  return { ...transform, x: 0, y: Math.min(Math.max(transform.y, top), bottom) };
};

/** A group's rows, which drag among themselves only. */
function GroupRows({
  group,
  label,
  allIds,
  selected,
  actions,
  daemon,
  renaming,
  onRenaming,
  dragOff,
  byProject,
  now,
  isUnseen,
  slotRoleOf,
  doingOf,
  chosen,
  limits,
}: Omit<SessionListProps, 'groups' | 'onToggleGroup'> & { group: TerminalGroup; label: string }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = group.sessions.map((s) => s.id);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    actions.reorder(reorderRun(allIds, moveId(ids, String(active.id), String(over.id))));
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[withinGroup]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label={label} className="grid">
          {group.sessions.map((s) => (
            <Row
              key={s.id}
              session={s}
              active={s.id === selected}
              renaming={renaming === s.id}
              setRenaming={(on) => onRenaming(on ? s.id : null)}
              actions={actions}
              daemon={daemon}
              dragOff={dragOff}
              byProject={byProject}
              now={now}
              unseen={s.id !== selected && isUnseen(s)}
              slot={slotRoleOf?.(s) ?? null}
              doing={doingOf?.(s) ?? null}
              chosen={chosen?.includes(s.id) ?? false}
              limits={limits}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function Row({
  session,
  active,
  renaming,
  setRenaming,
  actions,
  daemon,
  dragOff,
  byProject,
  now,
  unseen,
  slot,
  doing,
  chosen,
  limits,
}: {
  session: HostedSession;
  active: boolean;
  renaming: boolean;
  setRenaming: (on: boolean) => void;
  actions: SessionListActions;
  daemon: boolean;
  dragOff: string | null;
  byProject: boolean;
  now: number;
  unseen: boolean;
  slot: SlotRole;
  doing: Doing | null;
  chosen: boolean;
  limits?: LifecycleLimits;
}) {
  const sortable = useSortable({ id: session.id, disabled: dragOff !== null });
  // Saved or put back from the keyboard: the keys come back to this row once it shows again.
  const link = useRef<HTMLAnchorElement>(null);
  const refocus = useRef(false);
  // New session here: the dialog has the focus, so the menu closing does not take it back.
  const toDialog = useRef(false);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    refocus.current = false;
    link.current?.focus();
  }, [renaming]);
  const look = hostedLook(session);
  const state = stateOf(session);
  const title = hostedTitle(session);
  const { ticket, name } = rowTitle(session);
  const running = session.state === 'running';
  const activeAt = activeAtOf(session);
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  };
  const place = rowDetail(session, byProject, now, limits);
  const archived = isArchived(session);
  // While it works, the second line says what it does now, before where it runs.
  const busy = look.needsYou ? null : doing;
  const detail = busy?.words
    ? { ...place, text: [busy.words, place.text].filter(Boolean).join(' · ') }
    : place;
  const single = oneLine(detail) && !busy?.browser;
  // The second line leaves these to the mark: a screen reader hears them with the title.
  const unsaid = state === 'working' || state === 'idle' || state === 'sleeping';
  // Its pull request and when it was last active: at the end of its one line, else of its second.
  const facts = (
    <>
      <SlotRowMark role={slot} />
      <StateMarks sessionId={running ? session.claudeSessionId : null} />
      {session.pullRequest && <QuietPullRequest pr={session.pullRequest} />}
      <AnswersMark count={session.answersWaiting} />
      <CacheMark cache={session.cache} />
      <HeavyMark heavy={session.heavy} />
      <SessionInboxMark sessionId={session.claudeSessionId} />
      <time
        dateTime={new Date(activeAt).toISOString()}
        title={TERMINAL.activeAgo(stamp(activeAt, now))}
        className="shrink-0 text-muted-foreground text-xs tabular-nums"
      >
        {shortAgo(activeAt, now)}
      </time>
    </>
  );

  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      className={cn('relative', sortable.isDragging && 'z-10 opacity-90')}
    >
      <div
        data-active={active}
        data-needs={look.needsYou}
        data-chosen={chosen}
        data-lines={single ? 1 : 2}
        className={cn(
          'group/row relative flex items-center rounded-xl transition-colors',
          'hover:bg-fill/60 data-[active=true]:bg-fill',
          look.needsYou && !active && 'bg-waiting-wash/55 hover:bg-waiting-wash',
          chosen && 'bg-primary/10 ring-1 ring-primary/40 ring-inset hover:bg-primary/15',
          sortable.isDragging && 'bg-card shadow-md',
        )}
      >
        {dragOff === null ? (
          <button
            type="button"
            ref={sortable.setActivatorNodeRef}
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={`${TERMINAL.reorder}: ${title}`}
            title={TERMINAL.reorder}
            className="absolute top-1/2 left-0 grid h-7 w-4 -translate-y-1/2 cursor-grab place-items-center rounded text-muted-foreground opacity-0 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 group-hover/row:opacity-100 active:cursor-grabbing max-md:hidden"
          >
            <GripVertical aria-hidden="true" className="size-3.5" />
          </button>
        ) : (
          // In another order the handle stays where the hand looks for it and says why it rests.
          <span
            aria-hidden="true"
            title={dragOff}
            className="absolute top-1/2 left-0 grid h-7 w-4 -translate-y-1/2 cursor-not-allowed place-items-center text-muted-foreground/50 opacity-0 group-hover/row:opacity-100 max-md:hidden"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
        {renaming ? (
          <RenameField
            className="flex-1 py-1 pr-1.5 pl-3"
            title={session.title ?? ''}
            placeholder={hostedTitle({ ...session, title: null })}
            onDone={(next, how) => {
              refocus.current = how !== 'blur';
              setRenaming(false);
              if (next !== null) actions.rename(session, next.trim() || null);
            }}
          />
        ) : (
          <Link
            ref={link}
            to="/sessions/{-$id}"
            params={{ id: session.id }}
            data-session-link=""
            data-active={active}
            aria-current={active ? 'page' : undefined}
            onClick={(event) => {
              // Cmd or Ctrl click and Shift click choose rows instead of opening one.
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                event.preventDefault();
                actions.choose(session, event.shiftKey ? 'range' : 'toggle');
                return;
              }
              actions.open(session);
            }}
            className={cn(
              // The right end is kept for the row's menu, so every row's facts end on one edge.
              'flex min-w-0 flex-1 items-start gap-2.5 rounded-xl pr-8 pl-4 no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:pr-12',
              single ? 'py-0.5 pointer-coarse:py-3' : 'py-0.5 pointer-coarse:py-1.5',
              running || active ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {chosen ? (
              <Check
                aria-hidden="true"
                strokeWidth={3}
                className="mt-[3px] size-[13px] shrink-0 text-primary"
              />
            ) : (
              <StateMark state={state} label={look.label} className="mt-[5.5px]" />
            )}
            <span className="grid min-w-0 flex-1">
              <span className="flex min-w-0 items-baseline gap-1.5 text-[0.875rem] leading-5">
                {ticket && (
                  <span className="shrink-0 font-semibold tabular-nums tracking-[-0.01em]">
                    {ticket}
                  </span>
                )}
                {/* Relative: the state said to a screen reader sits after the whole title, and is
                    clipped with it here instead of widening the list past its edge. */}
                <span
                  className={cn(
                    'relative min-w-0 flex-1 truncate',
                    running && 'font-medium',
                    unseen && 'font-semibold',
                  )}
                >
                  {name}
                  {unsaid && <span className="sr-only">, {look.label}</span>}
                  {chosen && <span className="sr-only">, {LIFECYCLE.chosen}</span>}
                </span>
                {unseen && (
                  <span className="size-2 shrink-0 self-center rounded-full bg-primary">
                    <span className="sr-only">{TERMINAL.unseen}</span>
                  </span>
                )}
                {single && (
                  // As tall as the title's line, whatever the pull request's icon: rows stay even.
                  <span className="flex h-5 shrink-0 items-center gap-2 self-start">{facts}</span>
                )}
              </span>
              {!single && (
                <span className="flex min-w-0 items-center gap-2 text-xs leading-4">
                  {busy?.browser && <BrowserBadge compact={detail.text !== ''} />}
                  <span
                    title={
                      detail.tone === 'elsewhere'
                        ? elsewhereNote(session, session.liveWhere, now)
                        : undefined
                    }
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      detail.tone === 'needs' && 'font-medium text-waiting-ink',
                      detail.tone === 'elsewhere' && 'font-medium text-foreground',
                      detail.tone === 'plain' && 'text-muted-foreground',
                    )}
                  >
                    {detail.text}
                  </span>
                  {facts}
                </span>
              )}
            </span>
          </Link>
        )}
        {!renaming && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${title}: more`}
                className="absolute top-0 right-1 size-6 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 group-data-[active=true]/row:opacity-100 max-md:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:opacity-100"
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            {/* Rename takes the menu away with the row's other controls: the field has the focus
                at once, and the menu has no button left to give it back to. */}
            <DropdownMenuContent
              align="end"
              className="min-w-48"
              onCloseAutoFocus={(event) => {
                if (!toDialog.current) return;
                toDialog.current = false;
                event.preventDefault();
              }}
            >
              <DropdownMenuItem className={TOUCH_ITEM} onSelect={() => setRenaming(true)}>
                <Pencil aria-hidden="true" /> {TERMINAL.rename}
              </DropdownMenuItem>
              <DropdownMenuItem
                className={TOUCH_ITEM}
                onSelect={() => {
                  toDialog.current = true;
                  actions.newSession(
                    { project: session.project?.id ?? null, folder: session.cwd },
                    link.current,
                  );
                }}
              >
                <Plus aria-hidden="true" /> {TERMINAL.newHere}
              </DropdownMenuItem>
              {running ? (
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  disabled={!daemon}
                  onSelect={() => actions.stop(session)}
                >
                  <Square aria-hidden="true" /> {TERMINAL.stop}
                </DropdownMenuItem>
              ) : archived ? null : (
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  disabled={!daemon}
                  onSelect={() => actions.wake(session)}
                >
                  <Play aria-hidden="true" /> {TERMINAL.wake}
                </DropdownMenuItem>
              )}
              <DropdownMenuCheckboxItem
                className={TOUCH_ITEM}
                checked={session.keepAwake === true}
                onCheckedChange={(on) => actions.keepAwake(session, on === true)}
              >
                {LIFECYCLE.keepAwake}
              </DropdownMenuCheckboxItem>
              {session.claudeSessionId && (
                <DropdownMenuItem asChild className={cn('text-popover-foreground', TOUCH_ITEM)}>
                  <Link to="/s/$id" params={{ id: session.claudeSessionId }}>
                    <ExternalLink aria-hidden="true" /> {TERMINAL.openSessionPage}
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {archived ? (
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={() => actions.bringBack(session)}
                >
                  <ArchiveRestore aria-hidden="true" /> {LIFECYCLE.bringBack}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={() => {
                    toDialog.current = true;
                    actions.done(session);
                  }}
                >
                  <Archive aria-hidden="true" /> {LIFECYCLE.done}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className={TOUCH_ITEM}
                onSelect={() => actions.choose(session, 'toggle')}
              >
                <Check aria-hidden="true" />{' '}
                {chosen ? LIFECYCLE.unchooseRow : LIFECYCLE.chooseRowShort}
              </DropdownMenuItem>
              <DropdownMenuItem
                className={TOUCH_ITEM}
                variant="destructive"
                onSelect={() => actions.remove(session)}
              >
                <Trash2 aria-hidden="true" /> {TERMINAL.remove}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}

const PR_ICON = {
  open: GitPullRequest,
  draft: GitPullRequestDraft,
  merged: GitMerge,
  closed: GitPullRequestClosed,
} as const;

/**
 * A row's pull request, quiet: its state's icon and its number in the row's grey, and a cross
 * after them when its checks failed. Passing checks and the review say nothing here; the title
 * says it all in words, as does the screen reader's sentence.
 */
function QuietPullRequest({ pr }: { pr: PullRequestRef }) {
  const failed = pullRequestChips(pr).some((c) => c.key === 'ci' && c.tone === 'bad');
  const Icon = pr.state ? PR_ICON[pr.state] : GitPullRequest;
  const sentence = pullRequestSentence(pr);
  return (
    <span
      data-pull-request=""
      data-failed={failed}
      className="inline-flex shrink-0 items-center gap-0.5 text-[0.6875rem] text-muted-foreground tabular-nums"
      title={pr.title ? `${sentence}. ${pr.title}` : sentence}
    >
      <Icon aria-hidden="true" className="size-3" />
      <span aria-hidden="true">{pullRequestLabel(pr)}</span>
      {failed && <X aria-hidden="true" strokeWidth={3} className="size-3 text-foreground/75" />}
      <span className="sr-only">{sentence}</span>
    </span>
  );
}
