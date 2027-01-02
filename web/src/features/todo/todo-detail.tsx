// The current line's detail on To do: whose it is, its title, why, then what can be done with it,
// one row of buttons, each with its key. Beside the list; under its line in a narrow pane, where
// the line and the heading over it have said whose it is and its title; on a phone a page of its
// own, where Later and Drop are in its menu.
import type { SessionCard, TodoView } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Check, ExternalLink, RotateCcw, SquareTerminal, Undo2, X } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { MORE_ON_PAGE, UNDER_ROW } from '@/components/group-list';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { WaitingAnswers } from '@/features/answers/waiting-answers';
import { WaitingDialogBox } from '@/features/answers/waiting-dialog';
import { viewer } from '@/features/remote/caller';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { reminderActions } from '@/lib/agenda';
import { ago } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { HOME } from '@/lib/glossary-home';
import { REMINDERS } from '@/lib/glossary-reminders';
import {
  ANSWER,
  AUTOMATION,
  DROP,
  IMPROVE_TODO,
  LATER,
  MARK_ANSWERED,
  MARK_DONE,
  OPEN_CHECKS,
  OPEN_WHERE,
  REOPEN,
  SESSION_ENDED,
} from '@/lib/glossary-todo';
import { hostedTitle } from '@/lib/hosted';
import { displayTitle } from '@/lib/names';
import { checkStateWords } from '@/lib/owners-word';
import { systemDialog } from '@/lib/system-asks';
import { sessionEnded, settledText } from '@/lib/todo';
import { canPutOff } from '@/lib/todo-later';
import { itemKind, lineText, saidByCard, type TodoLine } from '@/lib/todo-lines';
import { opensHere, type TodoAction } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { BlockerStrip } from '../blocked/blocker-strip';
import { type ReminderActs, reminderFacts, SnoozeButton } from '../reminders/reminder-rows';
import { AutomationParts } from './automation-detail';
import { LaterButton } from './later-button';
import { hasMenu } from './todo-menu-box';
import { ACT_ROW, ActButton, KeyMark, OpenSessionButton, Source, TodoBody } from './todo-parts';

export interface DetailActs {
  item: (line: TodoLine & { kind: 'item' }, id: TodoAction, arg?: string) => void;
  reminders: ReminderActs;
  menu: RowMenuControl<TodoLine>;
}

const FACTS = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs';
/** On a phone it is in the "…" beside it; the page's key still presses it. */
const IN_MENU = 'phone:hidden';

/** "2 ran, 1 seen, 1 not checked": what a session's checks say, in a few words. */
function checkCounts(s: SessionCard): string {
  const c = s.checks;
  if (!c) return '';
  return [
    [c.ran, 'ran'],
    [c.seen, 'seen'],
    [c.read, 'read only'],
    [c.notChecked, 'not checked'],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, what]) => `${n} ${what}`)
    .join(', ');
}

function Parts({
  line,
  view,
  now,
  busy,
  history,
  onHistory,
  acts,
}: {
  line: TodoLine;
  view: TodoView;
  now: number;
  busy: boolean;
  history: boolean;
  onHistory: () => void;
  acts: DetailActs;
}): ReactNode {
  const [snoozing, setSnoozing] = useState(false);
  const more = hasMenu(line) && (
    <MoreButton
      name={lineText(line)}
      expanded={acts.menu.isOpenFor(line)}
      onOpen={(button) => acts.menu.openAt(line, button, 'button')}
      className={cn('pointer-coarse:size-11', MORE_ON_PAGE)}
    />
  );
  switch (line.kind) {
    case 'item': {
      const { item } = line;
      const r = item.record;
      const asks = r.kind === 'question';
      const ended = view === 'open' && sessionEnded(item.session);
      // A question's filled button is its answer's.
      const close = (
        <ActButton
          key="close"
          act="close"
          label={asks ? MARK_ANSWERED : MARK_DONE}
          shortcut="todo.close"
          icon={Check}
          main={!asks && !ended}
          disabled={busy}
          onClick={() => acts.item(line, 'close')}
        />
      );
      const drop = (
        <ActButton
          key="drop"
          act="drop"
          label={DROP}
          shortcut="todo.drop"
          icon={X}
          main={!asks && ended}
          disabled={busy}
          className={ended ? undefined : IN_MENU}
          onClick={() => acts.item(line, 'drop')}
        />
      );
      return (
        <TodoBody
          item={item}
          view={view}
          now={now}
          history={history}
          onHistory={onHistory}
          actions={
            view === 'open' ? (
              <>
                {ended ? [drop, close] : close}
                {r.kind === 'action' && opensHere(r.where, viewer()) && (
                  <ActButton
                    act="open"
                    label={OPEN_WHERE}
                    shortcut="todo.open"
                    icon={ExternalLink}
                    onClick={() => acts.item(line, 'link')}
                  />
                )}
                <OpenSessionButton id={item.session.id} hostedId={item.session.hostedId} />
                {canPutOff(item, now) && (
                  <LaterButton
                    disabled={busy}
                    className={IN_MENU}
                    onChoose={(arg) => acts.item(line, 'later', arg)}
                  />
                )}
                {item.laterUntil != null && (
                  <ActButton
                    act="back"
                    label={LATER.back}
                    icon={Undo2}
                    disabled={busy}
                    onClick={() => acts.item(line, 'back')}
                  />
                )}
                {!ended && drop}
                {more}
              </>
            ) : (
              <>
                <ActButton
                  act="reopen"
                  label={REOPEN}
                  icon={RotateCcw}
                  main
                  disabled={busy}
                  onClick={() => acts.item(line, 'reopen')}
                />
                <OpenSessionButton id={item.session.id} hostedId={item.session.hostedId} />
                {more}
              </>
            )
          }
        />
      );
    }
    case 'dialog':
      return (
        // The card is the chat's own: it floats, with the waiting mark in its gutter.
        <>
          <div className="max-w-3xl">
            <WaitingDialogBox dialog={line.ask.dialog} />
          </div>
          {/* Without a held request the box offers the way to the session itself. */}
          {line.ask.request && (
            <div className={ACT_ROW}>
              <OpenSessionButton id={line.ask.session.id} hostedId={line.ask.session.hostedId} />
            </div>
          )}
        </>
      );
    case 'screen':
      return (
        <div className={ACT_ROW}>
          <Button asChild size="sm" className="no-underline">
            <Link
              to="/sessions/{-$id}"
              params={{ id: line.hosted.id }}
              data-act="open"
              aria-label={HOME.actionOn(HOME.open, hostedTitle(line.hosted))}
            >
              <SquareTerminal aria-hidden="true" />
              {ANSWER.openSession}
            </Link>
          </Button>
        </div>
      );
    case 'blocker':
      return (
        <>
          <BlockerStrip
            blocker={line.entry.blocker}
            hostedId={line.entry.session.hostedId ?? null}
            className="max-w-3xl"
          />
          <div className={ACT_ROW}>
            <OpenSessionButton id={line.entry.session.id} hostedId={line.entry.session.hostedId} />
          </div>
        </>
      );
    case 'system':
      return (
        <>
          <SystemAskCard ask={line.ask} className="max-w-3xl" />
          <div className={ACT_ROW}>
            <OpenSessionButton id={line.ask.sessionId} hostedId={line.ask.session.hostedId} />
          </div>
        </>
      );
    case 'automation':
      return <AutomationParts entry={line.entry} now={now} />;
    case 'reminder': {
      const { entry } = line;
      const { hostedId, sessionId, url } = entry.links;
      return (
        <>
          {entry.notes && <p className="whitespace-pre-wrap break-words text-sm">{entry.notes}</p>}
          <div className={ACT_ROW}>
            <ActButton
              act="close"
              label={REMINDERS.actions.done}
              shortcut="todo.close"
              icon={Check}
              main
              disabled={acts.reminders.busy}
              onClick={() => acts.reminders.choose(entry, 'done')}
            />
            {reminderActions(entry).includes('snooze') && (
              <SnoozeButton
                entry={entry}
                acts={acts.reminders}
                open={snoozing}
                onOpenChange={setSnoozing}
                shortcut={<KeyMark shortcut="todo.later" />}
              />
            )}
            {(hostedId || sessionId || url) && (
              <ActButton
                act={url && !hostedId && !sessionId ? 'open' : 'session'}
                label={url && !hostedId && !sessionId ? OPEN_WHERE : ANSWER.openSession}
                shortcut={url && !hostedId && !sessionId ? 'todo.open' : 'todo.session'}
                onClick={() => acts.reminders.choose(entry, 'open')}
              />
            )}
            {more}
          </div>
        </>
      );
    }
    case 'check':
      return (
        <div className={ACT_ROW}>
          <Button asChild size="sm" className="no-underline">
            <Link to="/s/$id" params={{ id: line.card.id }} hash="verified" data-act="open">
              {OPEN_CHECKS}
            </Link>
          </Button>
        </div>
      );
    case 'improvement':
      return (
        <div className={ACT_ROW}>
          <Button asChild size="sm" className="no-underline">
            <Link
              to="/improvements"
              search={{ view: 'batches', batch: line.entry.runId }}
              data-act="open"
            >
              {IMPROVE_TODO.open}
            </Link>
          </Button>
        </div>
      );
    case 'answers': {
      const session = line.items[0]?.session;
      return (
        session && (
          <div className="max-w-3xl">
            <WaitingAnswers items={line.items} target={session} gone={line.gone} />
          </div>
        )
      );
    }
  }
}

/** The line over the title: whose it is and what it is. */
function Facts({ line, now }: { line: TodoLine; now: number }): ReactNode {
  switch (line.kind) {
    case 'item': {
      const { item } = line;
      const r = item.record;
      const settled = settledText(r);
      return (
        <>
          <Source session={item.session} />
          <span>{itemKind(item)}</span>
          {settled && r.closedAt !== null && (
            <span>
              {settled.label} {ago(r.closedAt, now)}
            </span>
          )}
          {r.state === 'open' && sessionEnded(item.session) && <span>{SESSION_ENDED}</span>}
          {item.laterUntil != null && <span>{LATER.until(whenLabel(item.laterUntil, now))}</span>}
          {item.backAt != null && <span>{LATER.since(whenLabel(item.backAt, now))}</span>}
        </>
      );
    }
    case 'dialog':
      return (
        <>
          <Source session={line.ask.session} />
          {line.ask.since !== null && <span>{ago(line.ask.since, now)}</span>}
        </>
      );
    case 'screen':
      return <span className="text-foreground">{hostedTitle(line.hosted)}</span>;
    case 'blocker':
      return (
        <>
          <Source session={line.entry.session} />
          <span>{ago(line.entry.blocker.since, now)}</span>
        </>
      );
    case 'system':
      return (
        <>
          <Source session={systemDialog(line.ask).session} />
          <span>{ago(line.ask.createdAt, now)}</span>
        </>
      );
    case 'automation':
      return (
        <>
          <span>{AUTOMATION.kinds[line.entry.kind].what}</span>
          <span>{ago(line.entry.at, now)}</span>
        </>
      );
    case 'reminder':
      return <span>{reminderFacts(line.entry, now)}</span>;
    case 'check': {
      const { card } = line;
      return (
        <>
          {card.checks && <span>{checkStateWords(card.checks)}</span>}
          <span>{checkCounts(card)}</span>
          {card.project && <span>{card.project}</span>}
          {card.checks && <span>{ago(card.checks.at, now)}</span>}
        </>
      );
    }
    case 'improvement':
      return (
        <span>
          {IMPROVE_TODO.started} {ago(line.entry.at, now)}
        </span>
      );
    case 'answers': {
      const session = line.items[0]?.session;
      return session && <Source session={session} />;
    }
  }
}

/** Under its line: only what neither the line nor the heading over it says. */
function FactsUnder({
  line,
  named,
  now,
}: {
  line: TodoLine;
  named: boolean;
  now: number;
}): ReactNode {
  const facts =
    line.kind === 'item'
      ? [(named || line.item.record.state !== 'open') && itemKind(line.item)]
      : line.kind === 'reminder'
        ? [
            reminderFacts(
              { ...line.entry, links: { ...line.entry.links, sessionTitle: null } },
              now,
            ),
          ]
        : line.kind === 'check'
          ? [displayTitle(line.card).ticket, checkCounts(line.card)]
          : [];
  const words = facts.filter(Boolean).join(' · ');
  return words && <p className={FACTS}>{words}</p>;
}

export function TodoDetail({
  line,
  named,
  inline = false,
  hidden = false,
  ...parts
}: {
  line: TodoLine;
  /** No heading over its line names its session, so the line does. */
  named: boolean;
  view: TodoView;
  now: number;
  busy: boolean;
  history: boolean;
  onHistory: () => void;
  acts: DetailActs;
  /** It is drawn under its line. */
  inline?: boolean;
  /** Kept as it is while another line's shows: a request's card, whose form keeps its own words. */
  hidden?: boolean;
}) {
  const titleId = useId();
  const title =
    line.kind === 'check'
      ? [displayTitle(line.card).ticket, displayTitle(line.card).name].filter(Boolean).join(' ')
      : lineText(line);
  return (
    <section
      aria-labelledby={titleId}
      // The page's keys press the buttons of the one that shows (use-todo-keys.ts).
      data-todo-detail={hidden ? undefined : line.key}
      hidden={hidden}
      tabIndex={-1}
      className={cn(
        'min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        inline
          ? UNDER_ROW
          : // What a key or a script brings into view stops clear of the edge, its focus ring too.
            'flex-1 scroll-py-2 overflow-y-auto px-6 pt-4 pb-6 phone:px-4',
      )}
    >
      <div className="grid min-w-0 max-w-(--page-reading) grid-cols-[minmax(0,1fr)] gap-3">
        {inline ? (
          // Its line says it whole, right above.
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : (
          <header className="grid min-w-0 gap-0.5">
            <p className={FACTS}>
              <Facts line={line} now={parts.now} />
            </p>
            <h2
              id={titleId}
              className={cn(
                'font-semibold text-base [overflow-wrap:anywhere]',
                saidByCard(line) && 'sr-only',
              )}
            >
              {title}
            </h2>
          </header>
        )}
        {inline && <FactsUnder line={line} named={named} now={parts.now} />}
        <Parts line={line} {...parts} />
      </div>
    </section>
  );
}
