// The needs-you panel, /panel (docs/web.md, "The needs-you panel"): the sessions that wait on the
// owner one at a time, those it can answer first, each with the chat's own card. No column and no
// bars (routes/root.tsx), for a window of about 420 by 560 and the keyboard alone. The queue is
// lib/panel.ts. Nothing here acts as the page loads or from its address, and every answer goes
// through the calls the cards make anywhere else.
import type { ChatAnswer, ChatAnswerResponse, HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useCanGoBack, useRouter } from '@tanstack/react-router';
import { ArrowLeft, SquareArrowOutUpRight } from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import { boardQuery } from '@/api/queries';
import { rowTint } from '@/components/group-list';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { SessionTab } from '@/features/answers/dialog-box';
import { ScreenDialogBox } from '@/features/answers/waiting-dialog';
import { RequestCard } from '@/features/chat/request-card';
import { dialogOpen, useShortcuts } from '@/features/shortcuts/registry';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMarks } from '@/hooks/use-marks';
import { boardTally } from '@/lib/board';
import { PANEL_HIDE } from '@/lib/desktop-app';
import { PANEL } from '@/lib/glossary-panel';
import { waitedFor } from '@/lib/needs';
import {
  type Ask,
  answered,
  answeredText,
  downSkips,
  follow,
  goneText,
  PANEL_START,
  placeOf,
  putsAway,
  queueOf,
  skip,
  systemText,
  turnOf,
} from '@/lib/panel';
import { sessionMark } from '@/lib/session-tint';
import { shortAgo } from '@/lib/terminal-list';
import { todoSessionTitle } from '@/lib/todo';
import { cn } from '@/lib/utils';
import { useSettledClicks } from './use-settled-clicks';
import { useWaiting } from './use-waiting';

/** The tab the links open in: the one they opened before, never the panel's own. */
const TAB = 'vitrine';

/** The bar's, the card's and the foot's one column: the small panel's width, at most 42rem. */
const COLUMN = 'mx-auto w-full max-w-2xl px-3';

/** The card answers its key here. */
const keyed = () => {};

/** The time, each second: the line in the foot goes after a few. */
function useSecond(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** How far what holds the focus, or the page's own part that scrolls, goes on below (px). */
function goesOn(region: HTMLElement | null): number {
  let below = 0;
  const left = (el: Element) => el.scrollHeight - el.clientHeight - el.scrollTop;
  for (
    let el = document.activeElement;
    el && region?.contains(el) && el !== region;
    el = el.parentElement
  ) {
    const scrolls = getComputedStyle(el).overflowY;
    if (scrolls === 'auto' || scrolls === 'scroll') below = Math.max(below, left(el));
  }
  return region ? Math.max(below, left(region)) : below;
}

/** Something is written in the field that has the focus. */
function writing(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value !== '';
  return el instanceof HTMLElement && el.isContentEditable;
}

/** The session's chat, or its own page when Vitrine does not run it. */
function OpenLink({ ask, ref }: { ask: Ask; ref: Ref<HTMLAnchorElement> }) {
  const place = placeOf(ask.session);
  const words = (
    <>
      {PANEL.open} <Kbd aria-hidden="true">O</Kbd>
    </>
  );
  return (
    <Button asChild variant="outline" size="sm" aria-keyshortcuts="o">
      {'hosted' in place ? (
        <Link ref={ref} to="/sessions/{-$id}" params={{ id: place.hosted }} target={TAB}>
          {words}
        </Link>
      ) : (
        <Link ref={ref} to="/s/$id" params={{ id: place.page }} target={TAB}>
          {words}
        </Link>
      )}
    </Button>
  );
}

/** Which session asks, where it is and since when: its card in the Sessions list, under the bar. */
function Who({
  ask,
  hosted,
  now,
  id,
}: {
  ask: Ask;
  /** The session Vitrine runs: one that asks before Claude has started is on no board yet. */
  hosted: HostedSession | undefined;
  now: number;
  id: string;
}) {
  const { ticket, name } = todoSessionTitle(ask.session);
  const whole = [ticket, name].filter(Boolean).join(' ');
  const waited = waitedFor(ask.since, now);
  const marks = useMarks();
  const mark =
    ask.onScreen && hosted ? sessionMark(hosted, name) : marks.session(ask.session.id, name);
  const { project } = ask.session;
  return (
    <div
      data-panel-session={ask.session.id}
      data-needs="true"
      title={project ? `${whole}\n${project}` : whole}
      style={rowTint(mark)}
      className={cn('session-card', cardLink(!!project))}
    >
      <CardFace
        mark={mark}
        state={<StateShape shape="waiting" />}
        second={project}
        age={
          waited && (
            <span title={PANEL.since(waited)} data-panel-since="">
              {ask.since === null ? waited : shortAgo(ask.since, now)}
            </span>
          )
        }
      >
        <h2 id={id} className="truncate">
          {whole}
        </h2>
      </CardFace>
    </div>
  );
}

/** Nothing waits: said calmly, with what goes on meanwhile. */
function Nothing() {
  const working = useQuery({
    ...boardQuery,
    select: (board) => boardTally(board.sessions).working,
  }).data;
  return (
    <div className="grid justify-items-start gap-2" data-panel-empty="">
      <p className="flex items-center gap-1">
        <span className="grid w-(--gutter-w) place-items-center">
          <StateShape shape="done" />
        </span>
        {PANEL.empty}
      </p>
      {working !== undefined && (
        <p className="pl-[calc(var(--gutter-w)+0.25rem)] text-muted-foreground text-xs">
          {PANEL.working(working)}
        </p>
      )}
      <Button asChild variant="outline" size="sm" className="ml-[calc(var(--gutter-w)+0.25rem)]">
        <Link to="/" target={TAB}>
          {PANEL.openVitrine}
        </Link>
      </Button>
    </div>
  );
}

export function PanelPage(): ReactNode {
  useDocumentTitle(PANEL.title);
  const router = useRouter();
  const back = useCanGoBack();
  const { from, loaded, failed, retry } = useWaiting();
  const [state, setState] = useState(PANEL_START);
  const now = useSecond();
  // Followed as the page draws, so a card whose request is gone is never drawn again.
  const to = loaded ? follow(state, from, now) : state;
  if (to !== state) setState(to);
  const queue = loaded ? queueOf(to, from) : [];
  const ask = queue.find((a) => a.key === to.shown?.key) ?? null;
  const hosted = ask ? from.hosted?.find((h) => h.id === ask.session.hostedId) : undefined;
  const shown = ask?.key ?? null;
  const more = queue.length > 1;

  const page = useRef<HTMLDivElement>(null);
  const settled = useSettledClicks(page);
  const region = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const who = useId();
  const open = useRef<HTMLAnchorElement>(null);
  // Each item takes the focus as it comes, on what holds its card and not on a button of it: the
  // last key of a person typing in another program presses nothing.
  useEffect(() => {
    if (shown === null) return;
    region.current?.scrollTo(0, 0);
    box.current?.focus({ preventScroll: true });
  }, [shown]);

  const next = () => setState(skip);
  /** What an answer sent from the card of `ask` came to: said in the foot. */
  const say = (ask: Ask, text: string) => {
    const { key, session, request, system } = ask;
    const held = request?.id ?? system?.id ?? null;
    const one = { key, session: session.id, request: held, text };
    setState((s) => answered(s, one, Date.now()));
  };
  const heard = (ask: Ask) => (answer: ChatAnswer, result: ChatAnswerResponse) =>
    say(ask, result.outcome === 'gone' ? goneText(ask) : answeredText(ask, answer));

  useShortcuts('panel', {
    'panel.skip': (event) => {
      if (
        event.key === 'ArrowDown' &&
        !downSkips({ below: goesOn(region.current), repeat: event.repeat })
      )
        return false;
      if (!more) return false;
      return next();
    },
    'panel.open': () => {
      if (!open.current) return false;
      return open.current.click();
    },
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!putsAway(event, { written: writing(), covered: dialogOpen() })) return;
      window.dispatchEvent(new CustomEvent(PANEL_HIDE));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const turn = turnOf(to, queue);
  return (
    <div
      ref={page}
      id="main"
      tabIndex={-1}
      data-panel=""
      onClickCapture={settled}
      className="flex h-dvh w-full min-w-0 flex-col outline-none"
    >
      {/* With a session under it the bar and the session's card are one grey, one line under both. */}
      <header className="bar" data-over-card={ask ? '' : undefined}>
        <div className={cn(COLUMN, 'flex items-center gap-2')}>
          {back && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="-ml-1.5 shrink-0"
              aria-label={PANEL.back}
              onClick={() => router.history.back()}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          )}
          <h1 tabIndex={-1} className="shrink-0 font-semibold text-sm outline-none">
            {!loaded ? (
              PANEL.title
            ) : more ? (
              <span className="fact">
                {PANEL.turn(turn)}
                <span className="sr-only"> {PANEL.turnWaits}</span>
              </span>
            ) : (
              PANEL.waiting(turn)
            )}
          </h1>
          <span className="flex-1" />
          {ask && (
            <Button asChild variant="ghost" size="icon-sm" className="-mr-1.5 shrink-0">
              <Link to="/" target={TAB} aria-label={PANEL.openVitrine} title={PANEL.openVitrine}>
                <SquareArrowOutUpRight aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      </header>
      {ask && (
        <div className="bg-(--group-ground) shrink-0 border-b pb-2">
          <div className={COLUMN}>
            <Who ask={ask} hosted={hosted} now={now} id={who} />
          </div>
        </div>
      )}
      <div
        ref={region}
        className={cn(
          COLUMN,
          'flex min-h-0 flex-1 flex-col overflow-y-auto px-0',
          // In a window, not the small panel: as tall as the card, so Skip and Open stand under it.
          ask && 'sm:flex-initial',
        )}
      >
        {ask ? (
          <section
            ref={box}
            tabIndex={-1}
            aria-labelledby={who}
            data-panel-card=""
            // The window is the card: it has no edge and no ground of its own. The page's own part
            // scrolls, and a plan leaves room for its buttons.
            className={cn(
              'min-w-0 outline-none **:data-request-card:max-h-none **:data-request-card:rounded-none **:data-request-card:border-0 **:data-request-card:bg-transparent **:data-request-card:shadow-none **:data-plan-text:max-h-[30dvh] **:data-[asked=edit]:max-h-[28dvh]',
              !ask.request && !ask.system && 'p-3',
            )}
          >
            <SessionTab.Provider value={TAB}>
              {ask.system ? (
                <SystemAskCard
                  key={ask.key}
                  ask={ask.system}
                  onAnswered={(allowed) => say(ask, systemText(ask, allowed))}
                  className="rounded-none border-0 bg-transparent shadow-none"
                />
              ) : ask.request ? (
                <RequestCard
                  key={ask.key}
                  request={ask.request}
                  cwd={hosted?.cwd}
                  keyed={keyed}
                  onAnswered={heard(ask)}
                />
              ) : ask.onScreen ? (
                <div className="grid gap-1" data-panel-screen="">
                  <p className="break-words font-semibold text-waiting-ink">{ask.dialog.action}</p>
                  <p className="text-muted-foreground text-xs">{PANEL.inTerminal}</p>
                </div>
              ) : (
                <ScreenDialogBox
                  key={ask.key}
                  dialog={ask.dialog}
                  onAnswered={() => say(ask, answeredText(ask, null))}
                />
              )}
            </SessionTab.Provider>
          </section>
        ) : loaded ? (
          <div className="p-3">
            <Nothing />
          </div>
        ) : failed ? (
          <div className="grid justify-items-start gap-2 p-3">
            <p>{PANEL.failed}</p>
            <Button size="sm" variant="outline" onClick={retry}>
              {PANEL.retry}
            </Button>
          </div>
        ) : (
          <div role="status" aria-label={PANEL.reading} className="grid gap-3 p-3">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-32" />
          </div>
        )}
      </div>
      <footer
        className={cn(
          COLUMN,
          'flex h-12 shrink-0 items-center gap-2 border-t phone:h-14',
          !ask && 'border-transparent',
        )}
      >
        {ask && (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5"
            disabled={!more}
            title={more ? undefined : PANEL.skipOnly}
            aria-keyshortcuts="s ArrowDown"
            onClick={next}
          >
            {PANEL.skip} <Kbd aria-hidden="true">S</Kbd>
          </Button>
        )}
        {/* Between the two, so nothing moves as it comes or goes. */}
        <p
          role="status"
          data-panel-said=""
          title={to.said?.text}
          className="min-w-0 flex-1 truncate text-muted-foreground text-xs"
        >
          {to.said?.text}
        </p>
        {ask && <OpenLink ask={ask} ref={open} />}
      </footer>
    </div>
  );
}
