// The cards in the Master page's answers: an act the owner presses (or one done at once, with
// Undo), a send with its targets ticked, a held request's answer with To do's own card, a start
// that can open in New session, and a memory with Keep or Undo.
import type { HostedSession, MasterCard, MasterMessage, MasterState } from '@shared/types';
import { lazy, Suspense, useId, useRef, useState } from 'react';
import { useChatRequests } from '@/api/chat';
import { forgetMemory, masterState, pressCard, undoAct } from '@/api/master';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { RequestCard } from '@/features/chat/request-card';
import { CardFrame } from '@/features/conversation/card-frame';
import { loadNewSessionDialog } from '@/lazy';
import { answerPlan } from '@/lib/answers';
import { CARD, MEMORY_TEXT, NOTE } from '@/lib/glossary-master';
import {
  answerWords,
  cardLines,
  cardPress,
  cardStatus,
  cardTitle,
  choosesOnHeld,
  doneLine,
  pendingNote,
  pressable,
  sendTicks,
} from '@/lib/master';
import { memoryCardWords } from '@/lib/master-memory';
import type { NewSessionSeed } from '@/lib/new-session';
import { cn } from '@/lib/utils';
import { NoteBody } from './master-note';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);

const NO_CONTEXT = { current: null, filterKeys: [] };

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

/**
 * An act the master did right away (masterConfirm auto), in its card's place: what was done, on
 * which session (a link), the exact text typed or set, and Undo where the act has one ("Stop and
 * archive it" for a session it started). A sent message's replies show under it.
 */
export function DoneLineCard({
  card,
  go,
  run,
  onReply,
  replies,
}: {
  card: MasterCard;
  go: (path: string) => void;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
  onReply: (hosted: string) => void;
  replies: MasterMessage[];
}) {
  const [busy, setBusy] = useState(false);
  const line = doneLine(card);
  if (!line) return null;
  const path = line.session ? `/sessions/${line.session}` : null;
  return (
    <CardFrame
      className="gap-1 px-3 py-2 text-sm"
      data-master-card={card.kind}
      data-card-id={card.id}
      data-state={card.state}
      data-done-line="right-away"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 grow basis-48 break-words">
          {line.verb}{' '}
          {path ? (
            <a
              href={path}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                go(path);
              }}
              className="font-medium underline-offset-2 hover:underline"
            >
              {line.title}
            </a>
          ) : (
            <span className="font-medium">{line.title}</span>
          )}
        </p>
        {line.undo && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void run(() => undoAct(card.action?.id ?? '')).then(() => setBusy(false));
            }}
          >
            {busy && <Spinner className="size-3.5" />}
            {line.undo}
          </Button>
        )}
        <span className="text-muted-foreground text-xs">{line.status}</span>
      </div>
      {line.field && (
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs">
          <span className="text-muted-foreground">{line.field[0]}: </span>
          {line.field[1]}
        </p>
      )}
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
    </CardFrame>
  );
}

/**
 * A memory in the chat: "Remembered: … · Undo", a rule that waits for Keep, or one of the master's
 * own instructions it kept, changed or retired ("New instruction for myself: … · Undo"), linked
 * to the Memory page.
 */
export function RememberCard({
  card,
  now,
  run,
  go,
}: {
  card: MasterCard;
  now: number;
  run: (call: () => Promise<MasterState>) => Promise<boolean>;
  go?: (path: string) => void;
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
    <CardFrame
      className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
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
      {words.link && (
        <a
          href={words.link}
          onClick={(event) => {
            if (!go || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
              return;
            event.preventDefault();
            go(words.link ?? '');
          }}
          className="text-xs underline-offset-2 hover:underline"
        >
          {MEMORY_TEXT.openRule}
        </a>
      )}
      {words.act && (
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={busy}
          onClick={() => void act(() => undoAct(words.act ?? ''))}
        >
          {MEMORY_TEXT.undo}
        </Button>
      )}
      {!words.undo && !words.act && !open && (
        <span className="text-muted-foreground text-xs">
          {card.action?.undone ? CARD.undone : cardStatus(card, now)}
        </span>
      )}
    </CardFrame>
  );
}

export function Card({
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
    <CardFrame
      className={cn(!open && card.state !== 'done' && 'opacity-80')}
      data-master-card={card.kind}
      data-card-id={card.id}
      data-state={card.state}
      title={
        target ? (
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
        )
      }
    >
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
            ) : choosesOnHeld(card) ? (
              <p className="text-muted-foreground text-xs">{NOTE.chooseOnCard}</p>
            ) : card.pending ? (
              <p className="text-muted-foreground text-xs" data-pending="">
                {pendingNote(card, now)}
              </p>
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
              {card.pending ? CARD.cancel : CARD.dismiss}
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
    </CardFrame>
  );
}
