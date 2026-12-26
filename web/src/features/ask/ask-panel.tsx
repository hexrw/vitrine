// Ask (docs/sessions.md, "Ask"): a question to a session, answered by a copy of it that is never
// saved. A sheet at the side; on a phone from the bottom, over the keyboard. The answer is read
// from the server's list, so closing the panel ends nothing: opened again, it shows the question
// still being answered, or its answer among those asked before.
import type { SessionAsk } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Copy, Square } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { asksQuery, useAskSession, useStopAsk } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useColdRule, useHosted } from '@/features/chat/cold-confirm';
import { InlineError } from '@/features/errors/error-box';
import { copyText } from '@/features/terminal/clipboard';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useKeyboardInset } from '@/hooks/use-visible-page';
import { loadMarkdown } from '@/lazy';
import {
  askCost,
  askRunning,
  askSeconds,
  askSpent,
  askTrouble,
  askWorking,
  splitAsks,
} from '@/lib/ask';
import { modEnter } from '@/lib/composing';
import { ago } from '@/lib/format';
import { ASK } from '@/lib/glossary-terminal';
import { money } from '@/lib/usage-history';
import { cn } from '@/lib/utils';
import { type AskTarget, closeAsk, useAsk } from './ask-store';

const ReplyMarkdown = lazy(() => loadMarkdown().then((m) => ({ default: m.ReplyMarkdown })));

const QUESTION_CHARS = 20_000;

export function AskPanel() {
  const { open, seq, target } = useAsk();
  const phone = usePhoneLayout();
  const covered = useKeyboardInset();
  if (!target) return null;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) closeAsk();
      }}
    >
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        data-ask-panel=""
        style={phone ? { bottom: covered } : undefined}
        className={cn(
          'gap-0 p-0',
          phone
            ? 'max-h-[88dvh] rounded-t-2xl pb-[max(0.5rem,env(safe-area-inset-bottom))]'
            : 'w-full sm:max-w-lg',
        )}
      >
        <SheetHeader className="gap-1 px-4 pt-4 pr-12 pb-3">
          <SheetTitle className="break-words">{ASK.title(target.title)}</SheetTitle>
          <SheetDescription>{ASK.body}</SheetDescription>
        </SheetHeader>
        <AskBody key={seq} target={target} />
      </SheetContent>
    </Sheet>
  );
}

function AskBody({ target }: { target: AskTarget }) {
  const list = useQuery(asksQuery(target.ref));
  const send = useAskSession(target.ref);
  const stop = useStopAsk(target.ref);
  const now = useNow();
  const rule = useColdRule();
  // As the list holds it now: its turn may end, or its cache go, while the panel is open.
  const listed = useHosted(target.session?.id ?? null);
  const session = listed ?? target.session;
  const [question, setQuestion] = useState('');
  const [askedId, setAskedId] = useState<string | null>(null);
  const ids = { question: useId(), notes: useId() };

  const asks = list.data?.asks ?? [];
  const running = askRunning(asks);
  const runningId = running?.id ?? null;
  // One that was running as the panel opened stays open once it is answered.
  useEffect(() => {
    if (runningId) setAskedId(runningId);
  }, [runningId]);
  const { current, earlier } = splitAsks(asks, askedId);
  const busy = send.isPending || running !== null;
  const cost = askCost(session, now, rule);
  const working = askWorking(session);

  const submit = () => {
    const text = question.trim();
    if (!text || busy) return;
    stop.reset();
    send.mutate(text, {
      onSuccess: ({ ask }) => {
        setAskedId(ask.id);
        setQuestion('');
      },
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
      <form
        className="grid gap-2 px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Label htmlFor={ids.question}>{ASK.question}</Label>
        <Textarea
          id={ids.question}
          value={question}
          rows={3}
          maxLength={QUESTION_CHARS}
          placeholder={ASK.placeholder}
          aria-describedby={ids.notes}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            // Enter is a new line here; with ⌘ or Ctrl it asks.
            if (!modEnter(event.nativeEvent)) return;
            event.preventDefault();
            submit();
          }}
        />
        <div className="flex items-start gap-3">
          <div id={ids.notes} className="grid min-w-0 flex-1 gap-1 text-muted-foreground text-xs">
            {cost && <p data-ask-cost="">{cost}</p>}
            {working && <p>{working}</p>}
            {list.data && <p>{ASK.cap(money(list.data.capUsd))}</p>}
          </div>
          <Button
            type="submit"
            disabled={busy || question.trim() === ''}
            className="pointer-coarse:h-11"
          >
            {ASK.send}
          </Button>
        </div>
        {send.error && <InlineError error={send.error} title={ASK.failed} />}
      </form>
      {current && (
        <section
          aria-label={current.question}
          data-ask={current.state}
          className="border-t px-4 py-3"
        >
          <p className="whitespace-pre-wrap break-words font-medium text-sm">{current.question}</p>
          {current.state === 'running' ? (
            <div className="mt-2 flex items-center gap-2">
              <Running since={current.createdAt} />
              <Button
                variant="outline"
                size="sm"
                className="ml-auto pointer-coarse:h-11"
                disabled={stop.isPending}
                onClick={() => stop.mutate()}
              >
                <Square aria-hidden="true" />
                {ASK.stop}
              </Button>
            </div>
          ) : (
            <Answered ask={current} now={now} />
          )}
          {stop.error && current.state === 'running' && (
            <InlineError error={stop.error} title={ASK.stopFailed} className="mt-2" />
          )}
          <p className="sr-only" role="status">
            {current.state === 'answered' ? ASK.answered : ''}
          </p>
        </section>
      )}
      {list.error && !list.data && (
        <div className="border-t px-4 py-3">
          <InlineError
            error={list.error}
            title={ASK.listFailed}
            onTryAgain={() => void list.refetch()}
            retrying={list.isFetching}
          />
        </div>
      )}
      {earlier.length > 0 && (
        <section aria-label={ASK.earlier} className="border-t px-2 py-3">
          <h3 className="px-2 pb-1 text-muted-foreground text-xs">{ASK.earlier}</h3>
          <ul className="grid grid-cols-[minmax(0,1fr)]">
            {earlier.map((ask) => (
              <li key={ask.id}>
                <Earlier ask={ask} now={now} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The spinner and the seconds, on a clock of its own that ticks each second. */
function Running({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="flex items-center gap-2 text-muted-foreground text-sm tabular-nums">
      <Spinner aria-hidden="true" />
      {ASK.running(askSeconds(since, now))}
    </p>
  );
}

function Answered({ ask, now }: { ask: SessionAsk; now: number }) {
  const { answer } = ask;
  const trouble = askTrouble(ask);
  const spent = askSpent(ask);
  return (
    <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
      {trouble && <p className="break-words text-sm">{trouble}</p>}
      {answer !== null && (
        <Suspense fallback={<p className="whitespace-pre-wrap text-sm">{answer}</p>}>
          <ReplyMarkdown text={answer} />
        </Suspense>
      )}
      <div className="flex items-center gap-2 text-muted-foreground text-xs">
        <p className="min-w-0 flex-1" data-ask-spent="">
          {[spent, ago(ask.createdAt, now)].filter(Boolean).join(' · ')}
        </p>
        {answer !== null && (
          <Button
            variant="ghost"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={() => copyText(answer, ASK.answer)}
          >
            <Copy aria-hidden="true" />
            {ASK.copy}
          </Button>
        )}
      </div>
    </div>
  );
}

/** One asked before: its question, which opens its answer. */
function Earlier({ ask, now }: { ask: SessionAsk; now: number }) {
  return (
    <Collapsible className="group/ask">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start px-2 font-normal pointer-coarse:h-11"
        >
          <ChevronRight
            aria-hidden="true"
            className="transition-transform group-data-[state=open]/ask:rotate-90"
          />
          <span className="min-w-0 flex-1 truncate text-left">{ask.question}</span>
          <span className="text-muted-foreground text-xs">{ago(ask.createdAt, now)}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2 pb-3 pl-8">
        <p className="whitespace-pre-wrap break-words font-medium text-sm">{ask.question}</p>
        <Answered ask={ask} now={now} />
      </CollapsibleContent>
    </Collapsible>
  );
}
