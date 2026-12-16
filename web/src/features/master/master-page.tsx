// The Master page: one long-lived chat that knows every session and manages them. The chat
// belongs to the server (every tab shows the same one, a reload keeps it) and streams while the
// page is open. In the box, @ picks a session (a chip); with one picked, Send as mine types the
// owner's own words into it, as its own box would, with no model. Answers show the tools' steps,
// rows to open and cards: an act the owner presses, or one done at once because they picked the
// session with @ and asked. A session's reply comes back as a note.
import { sessionTitle, titleGiven } from '@shared/session-title';
import type {
  HostedSession,
  MasterCard,
  MasterMessage,
  MasterNote,
  MasterState,
} from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { ArrowUp, AtSign, MoreHorizontal, Square, X } from 'lucide-react';
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useChatRequests } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import {
  followMaster,
  forgetMemory,
  masterOff,
  masterState,
  newMasterConversation,
  pressCard,
  sendAsMine,
  sendMaster,
  stopMaster,
  undoAct,
} from '@/api/master';
import { usePatchSettings } from '@/api/mutations';
import { settingsQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { RequestCard } from '@/features/chat/request-card';
import { RowLink } from '@/features/helper/helper-rows';
import { ReplyMarkdown } from '@/features/session/insights/markdown';
import { useNow } from '@/hooks/use-now';
import { loadNewSessionDialog } from '@/lazy';
import { answerPlan } from '@/lib/answers';
import { MASTER } from '@/lib/glossary';
import { COLD } from '@/lib/glossary-context';
import { CARD, MASTER_TEXT, MEMORY_TEXT, NOTE } from '@/lib/glossary-master';
import {
  answerWords,
  applyEvent,
  cannotSend,
  cardLines,
  cardPress,
  cardStatus,
  cardTitle,
  directCold,
  endNote,
  mentionAt,
  money,
  type Pickable,
  pickMatches,
  pressable,
  repliesUnder,
  sendTicks,
  stepLabel,
  submitOf,
  withoutMention,
} from '@/lib/master';
import { memoryCardWords } from '@/lib/master-memory';
import type { NewSessionSeed } from '@/lib/new-session';
import { cn } from '@/lib/utils';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

const NO_CONTEXT = { current: null, filterKeys: [] };
const RETRY_MS = 2000;

/** The state last seen, so the page opens on it at once while it asks again. */
let remembered: MasterState | null = null;

function useMasterState(onNavigate: (message: string, path: string) => void) {
  const [state, setState] = useState<MasterState | null>(remembered);
  const [offline, setOffline] = useState(false);
  const heard = useRef(0);
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const set = useCallback((next: MasterState | null) => {
    remembered = next;
    setState(next);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    let timer = 0;
    const follow = async () => {
      try {
        set(await masterState());
        setOffline(false);
        await followMaster((event) => {
          heard.current++;
          if (event.t === 'navigate') navigate.current(event.message, event.path);
          setState((s) => {
            const next = applyEvent(s, event);
            remembered = next;
            return next;
          });
        }, abort.signal);
      } catch {
        if (abort.signal.aborted) return;
        setOffline(true);
      }
      if (!abort.signal.aborted) timer = window.setTimeout(follow, RETRY_MS);
    };
    void follow();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [set]);
  return { state, set, offline, heard };
}

/** A hosted session as the @ list and the chips name it (the one title rule). */
function pickable(h: HostedSession): Pickable & { hosted: HostedSession } {
  return {
    id: h.id,
    title: sessionTitle({
      id: h.id,
      givenTitle: titleGiven(h, h.boardTitle, h.claudeTitle),
      name: h.claudeTitle ?? null,
      cwd: h.cwd,
    }),
    project: h.project?.name ?? null,
    state: h.state,
    status: h.status,
    hosted: h,
  };
}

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
  const patchSettings = usePatchSettings();
  const queryClient = useQueryClient();

  const [text, setText] = useState('');
  const [picks, setPicks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [coldAsk, setColdAsk] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);

  // Follow the end of the chat while it grows, unless the owner scrolled up to read.
  useEffect(() => {
    const onScroll = () => {
      atBottom.current =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    if (atBottom.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  });

  const settle = (next: MasterState, sentAt: number) => {
    if (heard.current === sentAt) set(next);
  };
  const run = async (call: () => Promise<MasterState>): Promise<boolean> => {
    try {
      setError(null);
      const sentAt = heard.current;
      settle(await call(), sentAt);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const matches = mention ? pickMatches(sessions, mention.query, picks) : [];
  const current = mention ? matches[active] : undefined;
  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const pickedOne = picks.length === 1 ? (byId.get(picks[0] ?? '') ?? null) : null;

  const pick = (id: string) => {
    const box = input.current;
    if (mention) {
      const next = withoutMention(text, mention);
      setText(next.text);
      // Keys typed before this frame stay where they went: the caret moves only when nothing was.
      requestAnimationFrame(() => {
        box?.focus();
        if (box?.value === next.text) box.setSelectionRange(next.caret, next.caret);
      });
    }
    setPicks((p) => (p.includes(id) ? p : [...p, id]));
    setMention(null);
    setActive(0);
  };

  const readMention = (value: string, caret: number) => {
    const found = mentionAt(value, caret);
    setMention(found);
    setActive(0);
  };

  const send = async () => {
    const next = submitOf(state, text, picks, false, Date.now());
    if (next.kind === 'keep') {
      if (next.why) setError(next.why);
      return;
    }
    if (next.kind !== 'send') return;
    try {
      setError(null);
      const sentAt = heard.current;
      const after = await sendMaster({ text: next.text, picks: next.picks });
      if (after.answering) mine.current.add(after.answering);
      setText('');
      setPicks([]);
      atBottom.current = true;
      settle(after, sentAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Send as mine: asks first when the send reads a large context again, as the chat's box does. */
  const sendMine = async (confirmed = false) => {
    const next = submitOf(state, text, picks, true, Date.now());
    if (next.kind !== 'direct') {
      if (next.kind === 'keep' && next.why) setError(next.why);
      return;
    }
    const target = byId.get(next.session)?.hosted ?? null;
    const cold = directCold(target, Date.now(), {
      on: settings?.coldSendWarn ?? true,
      overTokens: settings?.coldSendAt ?? 500_000,
    });
    if (cold.confirm && !confirmed) {
      const tokens = cold.tokens ? `${Math.round(cold.tokens / 1000)}k` : '';
      setColdAsk(
        cold.asleep
          ? tokens
            ? COLD.asleep(tokens)
            : COLD.asleepNoSize
          : tokens
            ? COLD.expired(tokens)
            : COLD.expiredNoSize,
      );
      return;
    }
    setColdAsk(null);
    const ok = await run(() => sendAsMine({ session: next.session, text: next.text }));
    if (ok) {
      setText('');
      atBottom.current = true;
    }
  };

  const stop = () => void run(stopMaster);

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && matches.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((a) => (a + step + matches.length) % matches.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const chosen = current ?? matches[0];
        if (chosen) pick(chosen.id);
        return;
      }
    }
    if (event.key === 'Escape') {
      if (mention) {
        event.preventDefault();
        setMention(null);
      } else if (coldAsk) {
        event.preventDefault();
        setColdAsk(null);
      } else if (state?.answering) {
        event.preventDefault();
        stop();
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (event.altKey || coldAsk) void sendMine(Boolean(coldAsk));
      else void send();
      return;
    }
    if (event.key === 'Backspace' && text === '' && picks.length > 0) {
      setPicks((p) => p.slice(0, -1));
    }
  };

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
  const actsOn = (state?.acts ?? settings?.masterActs ?? 'spoken') !== 'off';

  const listId = 'master-picks';

  return (
    <PageFrame
      crumb={MASTER}
      underBoard={false}
      actions={
        <div className="flex items-center gap-2">
          <Label className="flex items-center gap-2 text-sm" title={MASTER_TEXT.actsOnHint}>
            <Switch
              checked={actsOn}
              aria-label={MASTER_TEXT.actsOn}
              onCheckedChange={(on) => {
                if (on) {
                  patchSettings.mutate(
                    { masterActs: 'spoken' },
                    { onSuccess: () => void run(masterState) },
                  );
                } else {
                  void run(masterOff).then(() =>
                    queryClient.invalidateQueries({ queryKey: settingsQuery.queryKey }),
                  );
                }
              }}
            />
            <span className="max-sm:sr-only">{MASTER_TEXT.actsOn}</span>
          </Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label={MASTER_TEXT.menu}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={Boolean(answering) || messages.length === 0}
                onSelect={() => void run(newMasterConversation)}
              >
                {MASTER_TEXT.newConversation}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/master/memory">{MEMORY_TEXT.title}</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      }
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <header>
          <PageTitle>{MASTER_TEXT.title}</PageTitle>
          <p className="mt-1 text-muted-foreground text-sm">
            {MASTER_TEXT.about}
            {state && (
              <>
                {' '}
                {MASTER_TEXT.model(state.model)} ·{' '}
                {MASTER_TEXT.today(money(state.today.costUsd), money(state.today.capUsd))}
                {state.watching.length > 0 && <> · {MASTER_TEXT.watching(state.watching.length)}</>}
              </>
            )}
          </p>
          {!actsOn && (
            <p role="status" className="mt-2 text-sm text-waiting-ink">
              {MASTER_TEXT.actsOff}
            </p>
          )}
        </header>

        {messages.length === 0 ? (
          <div className="grid gap-3">
            <p className="text-muted-foreground">{MASTER_TEXT.empty}</p>
            <div className="flex flex-wrap gap-1.5">
              {MASTER_TEXT.suggestions.map((s) => (
                <Button
                  key={s}
                  variant="outline"
                  size="sm"
                  className="h-7 rounded-full bg-card"
                  disabled={Boolean(blocked)}
                  onClick={() => {
                    setText(s);
                    input.current?.focus();
                  }}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <ol aria-label={MASTER_TEXT.title} className="grid gap-4">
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
        )}

        <div className="sticky bottom-0 -mx-1 grid gap-2 rounded-2xl bg-background/90 p-1 pb-3 backdrop-blur">
          {(error || offline || (blocked && !answering)) && (
            <p role="status" className="text-waiting-ink text-xs">
              {offline ? MASTER_TEXT.offline : (error ?? blocked)}
            </p>
          )}
          {coldAsk && (
            <fieldset
              aria-label={COLD.confirmName}
              className="m-0 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border-0 bg-waiting-wash px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1" title={COLD.why}>
                {coldAsk} {COLD.enterAgain}.
              </span>
              <Button size="sm" className="h-7" onClick={() => void sendMine(true)}>
                {COLD.sendAnyway}
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setColdAsk(null)}>
                {COLD.back}
              </Button>
            </fieldset>
          )}
          {picks.length > 0 && (
            <ul aria-label={MASTER_TEXT.picked} className="flex flex-wrap gap-1.5">
              {picks.map((id) => {
                const s = byId.get(id);
                const title = s?.title ?? id;
                return (
                  <li key={id}>
                    <Badge variant="secondary" className="gap-1 pr-0.5">
                      @{title}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-5 rounded-full"
                        aria-label={MASTER_TEXT.removePick(title)}
                        onClick={() => setPicks((p) => p.filter((x) => x !== id))}
                      >
                        <X aria-hidden="true" className="size-3" />
                      </Button>
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="relative flex items-end gap-2">
            {mention && (
              <div
                id={listId}
                role="listbox"
                aria-label={MASTER_TEXT.pick}
                className="glass absolute bottom-full left-0 z-20 mb-2 max-h-72 w-[min(26rem,100%)] overflow-y-auto rounded-xl p-1 shadow-lg"
              >
                {matches.length === 0 ? (
                  <p className="px-2 py-1.5 text-muted-foreground text-sm">
                    {MASTER_TEXT.pickNone}
                  </p>
                ) : (
                  matches.map((s, i) => (
                    <div
                      key={s.id}
                      id={`${listId}-${s.id}`}
                      role="option"
                      aria-selected={i === active}
                      tabIndex={-1}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        pick(s.id);
                      }}
                      onMouseEnter={() => setActive(i)}
                      className={cn(
                        'cursor-default rounded-lg px-2 py-1.5 text-sm',
                        i === active && 'bg-tint text-tint-ink',
                      )}
                    >
                      <span className="block truncate font-medium">{s.title}</span>
                      <span className="block truncate text-muted-foreground text-xs">
                        {[s.project, s.state === 'running' ? (s.status ?? s.state) : s.state]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="size-9 shrink-0"
              aria-label={MASTER_TEXT.pick}
              onClick={() => {
                const box = input.current;
                const caret = box?.selectionStart ?? text.length;
                const before = text.slice(0, caret);
                const add = before === '' || /\s$/.test(before) ? '@' : ' @';
                const next = `${before}${add}${text.slice(caret)}`;
                setText(next);
                const at = caret + add.length;
                readMention(next, at);
                requestAnimationFrame(() => {
                  box?.focus();
                  if (box?.value === next) box.setSelectionRange(at, at);
                });
              }}
            >
              <AtSign aria-hidden="true" />
            </Button>
            <Textarea
              ref={input}
              rows={2}
              value={text}
              aria-label={MASTER_TEXT.label}
              aria-keyshortcuts="Alt+Enter"
              aria-controls={mention ? listId : undefined}
              aria-activedescendant={current ? `${listId}-${current.id}` : undefined}
              placeholder={MASTER_TEXT.placeholder}
              onChange={(event) => {
                setText(event.target.value);
                setColdAsk(null);
                readMention(event.target.value, event.target.selectionStart ?? 0);
              }}
              onKeyDown={onKey}
              onBlur={() => setMention(null)}
              className="max-h-48 min-h-11 resize-none bg-card py-2"
            />
            {answering ? (
              <Button
                size="icon"
                variant="outline"
                className="size-9 shrink-0"
                aria-label={MASTER_TEXT.stop}
                onClick={stop}
              >
                <Square aria-hidden="true" className="fill-current" />
              </Button>
            ) : (
              <Button
                size="icon"
                className="size-9 shrink-0"
                aria-label={MASTER_TEXT.send}
                disabled={blocked !== null}
                onClick={() => void send()}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs max-sm:hidden">
              {answering ? MASTER_TEXT.keysAnswering : MASTER_TEXT.keys}
            </p>
            {pickedOne && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                aria-keyshortcuts="Alt+Enter"
                title={MASTER_TEXT.sendAsMineHint}
                disabled={!text.trim()}
                onClick={() => void sendMine()}
              >
                {MASTER_TEXT.sendAsMineTo(pickedOne.title)}
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">{MASTER_TEXT.writes}</p>
        </div>
      </div>
    </PageFrame>
  );
}

function Message({
  message,
  answering,
  now,
  go,
  run,
  onReply,
  under,
  hostedOf,
}: {
  message: MasterMessage;
  answering: boolean;
  now: number;
  go: (path: string) => void;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
  onReply: (hosted: string) => void;
  under: Map<string, MasterMessage[]>;
  hostedOf: (id: string) => HostedSession | undefined;
}) {
  if (message.role === 'owner') {
    return (
      <li className="ml-10 grid justify-items-end gap-1">
        {(message.picks.length > 0 || message.direct) && (
          <p className="flex flex-wrap justify-end gap-1 text-muted-foreground text-xs">
            {message.direct ? (
              <span>{MASTER_TEXT.directTo(message.direct.target.title)}</span>
            ) : (
              message.picks.map((p) => <span key={p.hosted}>@{p.title}</span>)
            )}
          </p>
        )}
        <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-foreground/[0.07] px-3 py-2">
          {message.text}
        </p>
      </li>
    );
  }
  if (message.role === 'event') {
    const note = message.note;
    if (!note) return null;
    return (
      <li className="grid gap-1.5 rounded-xl bg-card p-3 shadow-card" data-master-note={note.kind}>
        <NoteBody note={note} go={go} onReply={onReply} />
      </li>
    );
  }
  const end = endNote(message);
  return (
    <li className="grid gap-2" aria-busy={answering || undefined}>
      {message.steps.length > 0 && (
        <ul className="grid gap-0.5 text-muted-foreground text-xs">
          {message.steps.map((step, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps only ever grow at the end
            <li key={i} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-1 rounded-full bg-current opacity-60" />
              {stepLabel(step)}
            </li>
          ))}
        </ul>
      )}
      {message.text ? (
        <ReplyMarkdown text={message.text} />
      ) : (
        answering && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner className="size-3.5" aria-label={MASTER_TEXT.thinking} />
            {MASTER_TEXT.thinking}
          </p>
        )
      )}
      {message.cards.map((card) =>
        card.kind === 'remember' ? (
          <RememberCard key={card.id} card={card} now={now} run={run} />
        ) : (
          <Card
            key={card.id}
            card={card}
            now={now}
            go={go}
            run={run}
            onReply={onReply}
            replies={under.get(card.id) ?? []}
            hosted={card.target ? hostedOf(card.target.hosted) : undefined}
          />
        ),
      )}
      {(message.rows.length > 0 || message.links.length > 0) && (
        <ul className="grid gap-px overflow-hidden rounded-xl bg-card shadow-card">
          {[...message.rows, ...message.links].map((row) => (
            <RowLink key={`${row.id}-${row.path}`} row={row} now={now} go={go} />
          ))}
        </ul>
      )}
      {end && (
        <p
          className={cn(
            'text-xs',
            end.kind === 'failed' ? 'text-waiting-ink' : 'text-muted-foreground',
          )}
        >
          {end.text}
        </p>
      )}
    </li>
  );
}

/** What a watch posted: a reply, a question, or why it ended; with Open and Reply. */
function NoteBody({
  note,
  go,
  onReply,
}: {
  note: MasterNote;
  go: (path: string) => void;
  onReply: (hosted: string) => void;
}) {
  const title =
    note.kind === 'reply'
      ? NOTE.reply(note.target.title)
      : note.kind === 'question'
        ? NOTE.question(note.target.title)
        : NOTE.ended(note.target.title);
  return (
    <>
      <p className="font-medium">{title}</p>
      <p
        className={cn(
          'whitespace-pre-wrap text-sm',
          note.kind === 'ended' && 'text-muted-foreground',
        )}
      >
        {note.text}
      </p>
      {note.kind !== 'ended' && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => go(`/sessions/${note.target.hosted}`)}
          >
            {NOTE.open}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            aria-label={NOTE.replyLabel(note.target.title)}
            onClick={() => onReply(note.target.hosted)}
          >
            {NOTE.reply_}
          </Button>
        </div>
      )}
    </>
  );
}

/** A send card's body: the exact text, and each target with its tick and what became of it. */
function SendBody({
  card,
  open,
  ticks,
  setTicks,
}: {
  card: MasterCard;
  open: boolean;
  ticks: string[];
  setTicks: (ticks: string[]) => void;
}) {
  const id = useId();
  const send = card.send;
  if (!send) return null;
  return (
    <div className="grid gap-2">
      <figure className="grid gap-1">
        <figcaption className="text-muted-foreground text-xs">{CARD.sendText}</figcaption>
        <pre className="max-h-48 min-w-0 overflow-auto whitespace-pre-wrap rounded-lg bg-foreground/[0.04] px-2.5 py-2 font-mono text-xs [overflow-wrap:anywhere]">
          {send.text}
        </pre>
      </figure>
      <ul aria-label={CARD.targets} className="grid gap-1.5">
        {send.targets.map((x, i) => {
          const box = `${id}-${i}`;
          const ticked = ticks.includes(x.target.hosted);
          const said = x.refused ?? x.outcome;
          return (
            <li
              key={x.target.hosted}
              className="flex min-w-0 items-start gap-2 text-sm"
              data-send-target={x.target.hosted}
            >
              <Checkbox
                id={box}
                checked={ticked && !x.refused}
                disabled={!open || x.refused !== null}
                aria-label={CARD.tick(x.target.title)}
                onCheckedChange={(on) =>
                  setTicks(
                    on === true
                      ? [...ticks, x.target.hosted]
                      : ticks.filter((t) => t !== x.target.hosted),
                  )
                }
                className="mt-0.5"
              />
              <Label htmlFor={box} className="grid min-w-0 gap-0.5 font-normal">
                <span className="font-medium">{x.target.title}</span>
                {said && <span className="text-muted-foreground text-xs">{said}</span>}
              </Label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * A held request's answer card: To do's own card for it, with the master's suggestion and reason
 * beside it; what the owner presses on it goes through the master's press (recorded), which
 * answers through To do's own function.
 */
function HeldAnswer({
  card,
  run,
}: {
  card: MasterCard;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
}) {
  const requests = useChatRequests();
  const a = card.answer;
  if (!a?.request) return null;
  const request = requests.data?.requests.find((r) => r.id === a.request);
  if (!request) {
    return requests.isPending ? null : (
      <p className="text-muted-foreground text-xs">{CARD.requestGone}</p>
    );
  }
  return (
    <RequestCard
      request={request}
      note={a.answer ? CARD.suggestion(answerWords(a.answer), a.reason) : null}
      onAnswer={async (answer) => {
        await run(() => pressCard(card.id, { answer }));
      }}
    />
  );
}

/** A memory in the chat: "Remembered: … · Undo", or a rule that waits for Keep. */
function RememberCard({
  card,
  now,
  run,
}: {
  card: MasterCard;
  now: number;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const words = memoryCardWords(card);
  const open = pressable(card);
  const act = async (call: () => Promise<MasterState>) => {
    setBusy(true);
    await run(call);
    setBusy(false);
  };
  const id = card.memory?.id ?? null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm shadow-card"
      data-master-card={card.kind}
      data-card-id={card.id}
      data-state={card.state}
    >
      <p className="min-w-0 grow basis-48 whitespace-pre-wrap break-words">{words.line}</p>
      {open && (
        <>
          <Button
            size="sm"
            className="h-7"
            disabled={busy}
            onClick={() => void act(() => pressCard(card.id))}
          >
            {busy && <Spinner className="size-3.5" />}
            {MEMORY_TEXT.keep}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            disabled={busy}
            onClick={() => void act(() => pressCard(card.id, { dismiss: true }))}
          >
            {CARD.dismiss}
          </Button>
        </>
      )}
      {words.undo && id && (
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={busy}
          onClick={() => void act(() => forgetMemory(id).then(() => masterState()))}
        >
          {MEMORY_TEXT.undo}
        </Button>
      )}
      {!words.undo && !open && (
        <span className="text-muted-foreground text-xs">{cardStatus(card, now)}</span>
      )}
    </div>
  );
}

function Card({
  card,
  now,
  go,
  run,
  onReply,
  replies,
  hosted,
}: {
  card: MasterCard;
  now: number;
  go: (path: string) => void;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
  onReply: (hosted: string) => void;
  replies: MasterMessage[];
  hosted: HostedSession | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [ticks, setTicks] = useState<string[]>(() => sendTicks(card));
  const [seed, setSeed] = useState<NewSessionSeed | null>(null);
  const [wanted, setWanted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const act = async (call: () => Promise<MasterState>) => {
    setBusy(true);
    await run(call);
    setBusy(false);
  };
  const lines = cardLines(card);
  const open = pressable(card);
  const target = card.target;
  // A recorded question goes now, with the next prompt, or wakes its session: To do's choices.
  const ways =
    card.kind === 'answer_question' && card.answer?.question
      ? answerPlan(
          hosted
            ? {
                hostedId: hosted.id,
                hostedState: hosted.state,
                liveElsewhere: hosted.liveElsewhere,
                cache: hosted.cache,
                archived: hosted.archivedAt != null,
                context: hosted.context ? { tokens: hosted.context.tokens } : null,
              }
            : { hostedId: null },
          now,
        )
      : null;
  return (
    <div
      className={cn(
        'grid gap-2 rounded-xl bg-card p-3 shadow-card',
        !open && card.state !== 'done' && 'opacity-80',
      )}
      data-master-card={card.kind}
      data-card-id={card.id}
      data-state={card.state}
    >
      <p className="font-medium">
        {target ? (
          <a
            href={`/sessions/${target.hosted}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              go(`/sessions/${target.hosted}`);
            }}
            className="underline-offset-2 hover:underline"
          >
            {cardTitle(card)}
          </a>
        ) : (
          cardTitle(card)
        )}
      </p>
      {lines.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {lines.map(([key, value]) => (
            <div key={`${key}-${value}`} className="contents">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="line-clamp-4 min-w-0 whitespace-pre-wrap break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {card.kind === 'send' && (
        <SendBody card={card} open={open} ticks={ticks} setTicks={setTicks} />
      )}
      {open && card.answer?.request && <HeldAnswer card={card} run={run} />}
      <div className="flex flex-wrap items-center gap-2">
        {open && (
          <>
            {ways ? (
              ways.buttons.map((b) => (
                <Button
                  key={b.action}
                  size="sm"
                  variant={b.primary ? 'default' : 'outline'}
                  className="h-7"
                  title={b.hint}
                  disabled={busy}
                  onClick={() => void act(() => pressCard(card.id, { via: b.via }))}
                >
                  {busy && b.primary && <Spinner className="size-3.5" />}
                  {b.label}
                </Button>
              ))
            ) : (
              <Button
                ref={button}
                size="sm"
                className="h-7"
                disabled={busy || (card.kind === 'send' && ticks.length === 0)}
                onClick={() =>
                  void act(() => pressCard(card.id, card.kind === 'send' ? { ticks } : {}))
                }
              >
                {busy && <Spinner className="size-3.5" />}
                {cardPress(card, ticks.length)}
              </Button>
            )}
            {card.kind === 'start' && card.start && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                aria-haspopup="dialog"
                onPointerEnter={() => void loadNewSessionDialog()}
                onClick={() => {
                  const s = card.start;
                  if (!s) return;
                  setWanted(true);
                  setSeed({
                    project: s.project,
                    folder: s.folder,
                    ticket: s.ticket,
                    title: s.title,
                    prompt: s.prompt,
                  });
                }}
              >
                {CARD.openInNewSession}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7"
              disabled={busy}
              onClick={() => void act(() => pressCard(card.id, { dismiss: true }))}
            >
              {CARD.dismiss}
            </Button>
          </>
        )}
        {card.state === 'done' && card.action?.undoable && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={busy}
            onClick={() => void act(() => undoAct(card.action?.id ?? ''))}
          >
            {CARD.undo}
          </Button>
        )}
        {card.state === 'done' && card.started && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => go(`/sessions/${card.started}`)}
          >
            {CARD.started}
          </Button>
        )}
        <span className="min-w-0 grow basis-48 text-muted-foreground text-xs">
          {card.action?.undone ? CARD.undone : cardStatus(card, now)}
        </span>
      </div>
      {ways?.note && open && <p className="text-waiting-ink text-xs">{ways.note}</p>}
      {replies.length > 0 && (
        <ul aria-label={CARD.repliesUnder} className="grid gap-2 border-t pt-2">
          {replies.map((m) =>
            m.note ? (
              <li key={m.id} className="grid gap-1.5" data-master-note={m.note.kind}>
                <NoteBody note={m.note} go={go} onReply={onReply} />
              </li>
            ) : null,
          )}
        </ul>
      )}
      {wanted && (
        <Suspense fallback={null}>
          <NewSessionDialog
            open={seed !== null}
            onOpenChange={(o) => {
              if (!o) setSeed(null);
            }}
            seed={seed ?? {}}
            context={NO_CONTEXT}
            returnFocus={() => button.current}
            onStarted={(session) => {
              setSeed(null);
              go(`/sessions/${session.id}`);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
