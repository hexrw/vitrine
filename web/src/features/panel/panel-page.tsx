// The needs-you panel, /panel (docs/web.md, "The needs-you panel"): the sessions that wait on the
// owner one at a time, those it can answer first, each with the chat's own card. No column and no
// bars (routes/root.tsx), for a window of about 420 by 560 and the keyboard alone. The queue is
// lib/panel.ts. Nothing here acts as the page loads or from its address, and every answer goes
// through the calls the cards make anywhere else.
import type { ChatAnswer, ChatAnswerResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useCanGoBack, useRouter } from '@tanstack/react-router';
import { ArrowLeft, CircleCheck } from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import { boardQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { SessionTab } from '@/features/answers/dialog-box';
import { ScreenDialogBox } from '@/features/answers/waiting-dialog';
import { RequestCard } from '@/features/chat/request-card';
import { dialogOpen, useShortcuts } from '@/features/shortcuts/registry';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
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
import { todoSessionTitle } from '@/lib/todo';
import { cn } from '@/lib/utils';
import { useSettledClicks } from './use-settled-clicks';
import { useWaiting } from './use-waiting';

/** The tab the links open in: the one they opened before, never the panel's own. */
const TAB = 'vitrine';

/** The card answers its key here. */
const keyed = () => {};

/** The time, each second: the line in the header goes after a few. */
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

/** Which session asks, and since when. */
function Who({ ask, now, id }: { ask: Ask; now: number; id: string }) {
  const title = todoSessionTitle(ask.session);
  const name = [title.ticket, title.name].filter(Boolean).join(' ');
  return (
    <div className="grid min-w-0 gap-0.5" data-panel-session={ask.session.id}>
      <p className="flex min-w-0 gap-2 text-muted-foreground text-xs">
        <span className="min-w-0 flex-1 truncate">{ask.session.project}</span>
        <span className="shrink-0 tabular-nums" data-panel-since="">
          {PANEL.since(waitedFor(ask.since, now))}
        </span>
      </p>
      <h2 id={id} className="truncate font-medium text-[0.9375rem]" title={name}>
        {name}
      </h2>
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
    <div className="m-auto grid justify-items-center gap-1.5 text-center" data-panel-empty="">
      <CircleCheck aria-hidden="true" className="size-6 text-muted-foreground" />
      <p>{PANEL.empty}</p>
      {working !== undefined && (
        <p className="text-muted-foreground text-xs">{PANEL.working(working)}</p>
      )}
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
  /** What an answer sent from the card of `ask` came to: said in the header. */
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

  return (
    <div
      ref={page}
      id="main"
      tabIndex={-1}
      data-panel=""
      onClickCapture={settled}
      className="mx-auto flex h-dvh w-full min-w-0 max-w-2xl flex-col outline-none"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-1.5 border-b px-3 py-2">
        {back && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ml-1.5"
            aria-label={PANEL.back}
            onClick={() => router.history.back()}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
        )}
        <h1 tabIndex={-1} className="min-w-0 flex-1 truncate font-semibold text-sm outline-none">
          {loaded ? PANEL.waiting(turnOf(to, queue)) : PANEL.title}
        </h1>
        <Link
          to="/"
          target={TAB}
          className="shrink-0 text-muted-foreground text-xs no-underline hover:underline"
        >
          {PANEL.openVitrine}
        </Link>
        {/* Its line is there with nothing in it too: the card under it never moves. */}
        <p
          role="status"
          data-panel-said=""
          className="h-4 w-full truncate text-muted-foreground text-xs"
        >
          {to.said?.text}
        </p>
      </header>
      <div
        ref={region}
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3',
          // In a window, not the small panel: as tall as the card, so Skip and Open stand under it.
          ask && 'sm:flex-initial',
        )}
      >
        {ask ? (
          <>
            <Who ask={ask} now={now} id={who} />
            <section
              ref={box}
              tabIndex={-1}
              aria-labelledby={who}
              data-panel-card=""
              // The page's own part scrolls, and a plan leaves room for its buttons.
              className="min-w-0 rounded-xl outline-none **:data-request-card:max-h-none **:data-plan-text:max-h-[34dvh] **:data-[asked=edit]:max-h-[30dvh]"
            >
              <SessionTab.Provider value={TAB}>
                {ask.system ? (
                  <SystemAskCard
                    key={ask.key}
                    ask={ask.system}
                    onAnswered={(allowed) => say(ask, systemText(ask, allowed))}
                  />
                ) : ask.request ? (
                  <RequestCard
                    key={ask.key}
                    request={ask.request}
                    keyed={keyed}
                    onAnswered={heard(ask)}
                  />
                ) : ask.onScreen ? (
                  <div className="grid gap-1" data-panel-screen="">
                    <p className="break-words font-medium text-waiting-ink">{ask.dialog.action}</p>
                    <p className="text-muted-foreground text-sm">{PANEL.inTerminal}</p>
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
          </>
        ) : loaded ? (
          <Nothing />
        ) : failed ? (
          <div className="m-auto grid justify-items-center gap-2 text-center">
            <p>{PANEL.failed}</p>
            <Button size="sm" variant="outline" onClick={retry}>
              {PANEL.retry}
            </Button>
          </div>
        ) : (
          <div role="status" aria-label={PANEL.reading} className="grid gap-3">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-32 rounded-xl" />
          </div>
        )}
      </div>
      {ask && (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={!more}
            title={more ? undefined : PANEL.skipOnly}
            aria-keyshortcuts="s ArrowDown"
            onClick={next}
          >
            {PANEL.skip} <Kbd aria-hidden="true">S</Kbd>
          </Button>
          <OpenLink ask={ask} ref={open} />
        </footer>
      )}
    </div>
  );
}
