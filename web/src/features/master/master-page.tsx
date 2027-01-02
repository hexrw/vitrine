// The Master page: one long-lived chat that knows every session and manages them. The chat
// belongs to the server (every tab shows the same one, a reload keeps it) and streams while the
// page is open. In the box, @ picks a session (a chip); with one picked, Send as mine types the
// owner's own words into it, as its own box would, with no model. Answers show the tools' steps,
// rows to open and cards: an act the owner presses, or one done at once because they picked the
// session with @ and asked. A session's reply comes back as a note.
import type { MasterState } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import {
  masterCheckIn,
  masterOff,
  masterOn,
  newMasterConversation,
  sendAsMine,
  sendMaster,
  stopMaster,
} from '@/api/master';
import { usePatchSettings } from '@/api/mutations';
import { settingsQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ConversationColumn } from '@/features/conversation/column';
import { EmptyState } from '@/features/conversation/empty-state';
import { JumpToEnd, useFollowEnd } from '@/features/conversation/follow-end';
import { loadDraft, PromptBox } from '@/features/conversation/prompt-box';
import { useOfferActions } from '@/features/palette/page-actions';
import { macOnlyHere, onlyOnMac } from '@/features/remote/caller';
import { onMac } from '@/features/shortcuts/keys-view';
import { dialogOpen } from '@/features/shortcuts/registry';
import { focusIsFree, useArrivalFocus } from '@/features/terminal/use-arrival-focus';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { MASTER } from '@/lib/glossary';
import { CHECKIN_TEXT, EARLIER_TEXT, MASTER_TEXT, MEMORY_TEXT } from '@/lib/glossary-master';
import { actsSwitchOn, cannotSend, money, repliesUnder, submitOf } from '@/lib/master';
import { checkInLine } from '@/lib/master-checkins';
import { MASTER_DRAFT, masterBox } from '@/lib/prompt-box';
import { cn } from '@/lib/utils';
import { MasterArrival } from './master-arrival';
import { Message } from './master-message';
import { pickable, useMasterState } from './master-state';
import { useRightAwaySwitch } from './right-away-switch';

const MASTER_BOX = masterBox();

export function MasterPage(): ReactNode {
  const router = useRouter();
  const now = useNow();
  const go = useCallback((path: string) => void router.history.push(path), [router]);
  const mine = useRef(new Set<string>());
  const { state, set, offline, heard } = useMasterState((message, path) => {
    if (mine.current.has(message)) go(path);
  });
  const settings = useQuery(settingsQuery).data?.settings;
  const hostedList = useQuery(hostedSessionsQuery).data?.sessions;
  const sessions = useMemo(() => (hostedList ?? []).map(pickable), [hostedList]);
  const queryClient = useQueryClient();

  // What is written, as the box tells it; the picks are the page's (they go with the message).
  const [text, setText] = useState('');
  const [picks, setPicks] = useState<string[]>(() => loadDraft(MASTER_DRAFT)?.picks ?? []);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // The page itself scrolls: it follows the end of the chat while it grows, as a session's chat does.
  const follow = useFollowEnd({ list, page: true });

  // At a desk the keys are in the message box: on arrival, and again after a press that took its
  // button away (Start it). A phone's keyboard would come up over the chat.
  const phone = usePhoneLayout();
  const finger = phone || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  useArrivalFocus({ id: MASTER_DRAFT, onPage: true, chat: !finger, box: input });
  const backToBox = () => {
    if (finger) return;
    requestAnimationFrame(() => {
      if (focusIsFree() && !dialogOpen()) input.current?.focus({ preventScroll: true });
    });
  };

  const settle = (next: MasterState, sentAt: number) => {
    if (heard.current === sentAt) set(next);
  };
  const run = async (call: () => Promise<MasterState>): Promise<boolean> => {
    try {
      setError(null);
      const sentAt = heard.current;
      settle(await call(), sentAt);
      backToBox();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const pickedOne = picks.length === 1 ? (byId.get(picks[0] ?? '') ?? null) : null;

  const send = async (typed: string): Promise<boolean> => {
    const next = submitOf(state, typed, picks, false, Date.now());
    if (next.kind === 'keep') {
      if (next.why) setError(next.why);
      return false;
    }
    if (next.kind !== 'send') return false;
    try {
      setError(null);
      const sentAt = heard.current;
      const after = await sendMaster({ text: next.text, picks: next.picks });
      if (after.answering) mine.current.add(after.answering);
      setPicks([]);
      follow.atEnd.current = true;
      settle(after, sentAt);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  /** Send as mine: the box asks first when the send reads a large context again. */
  const sendMine = async (typed: string): Promise<boolean> => {
    const next = submitOf(state, typed, picks, true, Date.now());
    if (next.kind !== 'direct') {
      if (next.kind === 'keep' && next.why) setError(next.why);
      return false;
    }
    const ok = await run(() => sendAsMine({ session: next.session, text: next.text }));
    if (ok) follow.atEnd.current = true;
    return ok;
  };

  const stop = () => void run(stopMaster);

  const reply = (hosted: string) => {
    setPicks((p) => (p.includes(hosted) ? p : [...p, hosted]));
    input.current?.focus();
  };

  const answering = state?.answering ?? null;
  const blocked = cannotSend(state, text || ' ', now);
  const messages = state?.conversation?.messages ?? [];
  // Replies to a card's send show under that card, not on their own.
  const under = repliesUnder(messages);
  const hostedOf = (id: string) => hostedList?.find((h) => h.id === id);
  const actsOn = actsSwitchOn(state?.acts ?? settings?.masterActs);
  // Act right away (masterConfirm): the setting as this page last saw it, else the master's state.
  const rightAway = (settings?.masterConfirm ?? state?.confirm ?? 'cards') === 'auto';
  const patchSettings = usePatchSettings();
  // The menu's switch and the palette's entry, through the one function Settings uses too: on asks
  // first, once in this browser session.
  const rightAwaySwitch = useRightAwaySwitch();
  const rightAwayWhy = macOnlyHere('masterConfirm') ? onlyOnMac() : null;
  const setRightAway = (on: boolean) =>
    rightAwaySwitch.turn(on, () =>
      patchSettings.mutate(
        { masterConfirm: on ? 'auto' : 'cards' },
        { onError: (e) => setError(e instanceof Error ? e.message : String(e)) },
      ),
    );
  // Scheduled check-ins, in the page's menu: when the next is (or that they are off)
  // and how the last one ended.
  const checkIns = checkInLine(state?.checkIns);
  /** Why no check-in can be asked for now; null when one can. */
  const checkInWhy = onlyOnMac() ?? (answering ? MASTER_TEXT.thinking : null);
  const checkInNow = () =>
    void run(masterCheckIn).then((ok) => {
      if (ok) follow.atEnd.current = true;
    });
  // The stop switch, one function for the header's switch and the palette (switch.ts on the server).
  const switchActs = (on: boolean) =>
    void run(on ? masterOn : masterOff).then(() =>
      queryClient.invalidateQueries({ queryKey: settingsQuery.queryKey }),
    );
  useOfferActions({
    title: MASTER,
    actions: [
      {
        id: 'master-acts',
        label: MASTER_TEXT.actsOn,
        hint: null,
        disabled: null,
        checked: actsOn,
        note: MASTER_TEXT.actsOnHint,
        run: () => switchActs(!actsOn),
      },
      {
        id: 'master-right-away',
        label: MASTER_TEXT.rightAway,
        hint: null,
        disabled: rightAwayWhy,
        checked: rightAway,
        note: MASTER_TEXT.rightAwayHint,
        run: () => setRightAway(!rightAway),
      },
    ],
  });

  return (
    <PageFrame
      crumb={MASTER}
      underBoard={false}
      count={
        state && (
          <span className="max-sm:hidden" title={MASTER_TEXT.about}>
            {MASTER_TEXT.model(state.model)} ·{' '}
            {MASTER_TEXT.today(money(state.today.costUsd), money(state.today.capUsd))}
          </span>
        )
      }
      actions={
        <div className="flex items-center gap-2">
          <Label className="flex items-center gap-2 text-sm" title={MASTER_TEXT.actsOnHint}>
            <Switch checked={actsOn} aria-label={MASTER_TEXT.actsOn} onCheckedChange={switchActs} />
            <span className="max-sm:sr-only">{MASTER_TEXT.actsOn}</span>
          </Label>
          {rightAway && actsOn && (
            <span
              role="status"
              title={MASTER_TEXT.rightAwayHint}
              className="text-muted-foreground text-xs max-lg:sr-only"
              data-acting-right-away=""
            >
              {MASTER_TEXT.actingRightAway}
            </span>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label={MASTER_TEXT.menu}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              {/* A phone's bar has no room for them. */}
              {state && (
                <DropdownMenuLabel className="fact font-normal sm:hidden">
                  {MASTER_TEXT.model(state.model)} ·{' '}
                  {MASTER_TEXT.today(money(state.today.costUsd), money(state.today.capUsd))}
                </DropdownMenuLabel>
              )}
              <DropdownMenuItem
                disabled={Boolean(answering) || messages.length === 0}
                onSelect={() => void run(newMasterConversation)}
              >
                {MASTER_TEXT.newConversation}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/master/earlier">{EARLIER_TEXT.title}</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/master/memory">{MEMORY_TEXT.title}</Link>
              </DropdownMenuItem>
              <DropdownMenuCheckboxItem
                checked={rightAway}
                disabled={rightAwayWhy !== null}
                title={rightAwayWhy ?? MASTER_TEXT.rightAwayHint}
                onCheckedChange={(on) => setRightAway(on === true)}
              >
                {MASTER_TEXT.rightAway}
              </DropdownMenuCheckboxItem>
              {/* Read now and then, so here and not round the chat: the check-ins, and how it writes. */}
              {checkIns && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="font-normal text-muted-foreground text-xs">
                    {checkIns}
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    disabled={checkInWhy !== null}
                    title={checkInWhy ?? CHECKIN_TEXT.nowHint}
                    onSelect={checkInNow}
                  >
                    {CHECKIN_TEXT.now}
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="font-normal text-muted-foreground text-xs">
                {MASTER_TEXT.writes}
              </DropdownMenuLabel>
            </DropdownMenuContent>
          </DropdownMenu>
          {rightAwaySwitch.dialog}
        </div>
      }
    >
      {/* As tall as the window under the bar and the 12 px over it, the page's gap at its foot taken
          back (48 px, 20 on a phone): the box stands at the window's foot from the first message on,
          where a session's chat has it; less the line under the bar where the simple mode hides the
          page (hidden-page-line.tsx). */}
      <ConversationColumn className="-mb-12 flex min-h-[calc(100dvh-var(--bar-h)-0.75rem-var(--hidden-line,0px))] flex-col gap-4 phone:-mb-5! phone:min-h-[calc(100dvh-var(--phone-bar)-env(safe-area-inset-top)-var(--bar-h)-0.75rem-var(--hidden-line,0px))]!">
        <PageTitle>{MASTER_TEXT.title}</PageTitle>
        {messages.length === 0 && state && (
          <>
            <EmptyState text={MASTER_TEXT.empty} className="pl-[var(--chat-gutter,1.75rem)]">
              {/* Said once, before the first message; then it is in the page's menu. */}
              <p className="text-muted-foreground text-xs">{MASTER_TEXT.writes}</p>
              {/* Where the one before went, once New conversation has emptied the page. */}
              <Button
                asChild
                variant="link"
                size="sm"
                className="h-auto justify-self-start p-0 text-link text-xs phone:min-h-11"
              >
                <Link to="/master/earlier">{EARLIER_TEXT.title}</Link>
              </Button>
            </EmptyState>
            <MasterArrival sessions={hostedList} now={now} />
          </>
        )}
        {/* Drawn while empty too: the end is followed from the first message. */}
        <ol
          ref={list}
          aria-label={MASTER_TEXT.title}
          data-reading=""
          className={cn('grid gap-4', messages.length === 0 && 'hidden')}
        >
          {messages.map((m) =>
            m.note?.card && under.has(m.note.card) ? null : (
              <Message
                key={m.id}
                message={m}
                answering={answering === m.id}
                now={now}
                go={go}
                run={run}
                onReply={reply}
                under={under}
                hostedOf={hostedOf}
              />
            ),
          )}
        </ol>

        <div
          data-reading=""
          className="sticky bottom-0 -mx-1 mt-auto grid gap-2 bg-background p-1 pb-3"
        >
          {follow.showJump && (
            <JumpToEnd onJump={follow.jump} className="absolute right-1 -top-11" />
          )}
          {state && state.watching.length > 0 && (
            <p className="flex items-center text-muted-foreground text-xs">
              <span className="grid w-[var(--chat-gutter,1.75rem)] shrink-0 place-items-center">
                <StateShape shape="working" />
              </span>
              {MASTER_TEXT.watching(state.watching.length)}
            </p>
          )}
          {(error || offline || (blocked && !answering)) && (
            <p role="status" className="pl-[var(--chat-gutter,1.75rem)] text-waiting-ink text-xs">
              {offline ? MASTER_TEXT.offline : (error ?? blocked)}
            </p>
          )}
          <PromptBox
            box={MASTER_BOX}
            state={answering ? 'busy' : 'ready'}
            hostedId={null}
            onSend={send}
            onInterrupt={stop}
            inputRef={input}
            words={{
              label: MASTER_TEXT.label,
              placeholder: MASTER_TEXT.placeholder,
              keys: answering ? MASTER_TEXT.keysAnswering : MASTER_TEXT.keys(onMac()),
              stop: MASTER_TEXT.stop,
              stopHint: MASTER_TEXT.keysAnswering,
              phonePlaceholder: MASTER_TEXT.placeholderShort,
              working: MASTER_TEXT.thinking,
            }}
            sessions={{
              choices: sessions,
              picks,
              onPicks: setPicks,
              words: {
                pick: MASTER_TEXT.pick,
                pickNone: MASTER_TEXT.pickNone,
                picked: MASTER_TEXT.picked,
                removePick: MASTER_TEXT.removePick,
              },
            }}
            extra={
              pickedOne
                ? {
                    label: MASTER_TEXT.sendAsMineTo(pickedOne.title),
                    hint: MASTER_TEXT.sendAsMineHint,
                    onSend: sendMine,
                  }
                : null
            }
            coldFor={pickedOne?.id ?? null}
            refuse={(typed) => cannotSend(state, typed || ' ', now)}
            onText={setText}
          />
        </div>
      </ConversationColumn>
    </PageFrame>
  );
}
