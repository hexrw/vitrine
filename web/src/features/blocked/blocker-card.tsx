// What a session cannot go on without, whole (docs/blocked.md): what, the refused command, why in the
// refuser's words, the step that lifts it, and the owner's answer, which goes to the session as a
// prompt of theirs. The buttons are for the steps that are known: the words that lift it, which
// stand above their button whole, the command to copy, the setting to open. The band on the
// session's page, To do's detail, the home pane and the list across sessions draw this one card.
import { refuserName } from '@shared/blocked-words';
import type { Blocker, SessionBlocker } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Send, Settings } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useAnswerBlocker, useDismissBlocker } from '@/api/blocked';
import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { CardFrame } from '@/features/conversation/card-frame';
import { useNow } from '@/hooks/use-now';
import { cardWords } from '@/lib/blocker-words';
import { enterMeans } from '@/lib/composing';
import { ago, stamp } from '@/lib/format';
import { BLOCKER } from '@/lib/glossary-blocked';
import { cn } from '@/lib/utils';

const TOUCH = 'pointer-coarse:h-11';
/** A line of the card, never cut: a long word of a command breaks where the card ends. */
const LINE = 'max-w-[75ch] whitespace-pre-wrap [overflow-wrap:anywhere]';

/** What was typed and not sent, by blocker: the card may leave the page and come back. */
const drafts = new Map<string, string>();

export default function BlockerCard({
  blocker: b,
  hostedId,
  /** A line over it says what is blocked already. */
  titled = true,
  className,
}: {
  blocker: Blocker & Partial<Pick<SessionBlocker, 'more'>>;
  hostedId: string | null;
  titled?: boolean;
  className?: string;
}) {
  const now = useNow();
  const field = useId();
  const ready = useId();
  const [text, setText] = useState(() => drafts.get(b.id) ?? '');
  const answer = useAnswerBlocker();
  const dismiss = useDismissBlocker();
  const busy = answer.isPending || dismiss.isPending;
  const write = (words: string) => {
    setText(words);
    if (words) drafts.set(b.id, words);
    else drafts.delete(b.id);
  };
  const send = (words: string) => {
    if (busy || !words.trim()) return;
    answer.mutate(
      { id: b.id, text: words.trim(), sendId: crypto.randomUUID() },
      { onSuccess: () => drafts.delete(b.id) },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(text);
  };
  const facts = [
    b.by ? refuserName({ by: b.by, guard: b.guard }) : null,
    BLOCKER.needs[b.needs],
    BLOCKER.often(b.count),
    b.madeBy === 'vitrine' ? BLOCKER.byVitrine : BLOCKER.bySession,
  ].filter(Boolean);
  const { refused, part, send: yes } = cardWords(b);
  const rest = (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn(TOUCH, 'text-muted-foreground')}
        data-blocker-dismiss=""
        disabled={busy}
        onClick={() => dismiss.mutate(b.id)}
      >
        {BLOCKER.dismiss}
      </Button>
      <Link
        to="/blocked"
        search={{ session: b.sessionId }}
        className="text-link text-xs no-underline hover:underline"
      >
        {b.more ? `${BLOCKER.more(b.more)}, ${BLOCKER.list.toLowerCase()}` : BLOCKER.list}
      </Link>
    </>
  );
  return (
    <CardFrame
      as="section"
      tone="waiting"
      mark="blocked"
      aria-label={BLOCKER.title(b.what)}
      data-blocker={b.id}
      title={titled ? <span className="break-words">{BLOCKER.title(b.what)}</span> : undefined}
      className={cn('grid-cols-[minmax(0,1fr)] text-sm', className)}
    >
      {refused && (
        <p data-blocker-refused="" className={LINE}>
          <span className="font-semibold">{BLOCKER.refused}: </span>
          <code className="font-mono text-xs">{refused}</code>
        </p>
      )}
      {b.why && (
        <p data-blocker-why="" className="max-w-[75ch] whitespace-pre-wrap break-words">
          <span className="sr-only">{BLOCKER.why}: </span>
          {b.why}
        </p>
      )}
      {b.step && (
        <p data-blocker-step="" className="max-w-[75ch] whitespace-pre-wrap break-words">
          <span className="font-semibold">{BLOCKER.step}: </span>
          {/* A command stands in backticks, as the session wrote it. */}
          {b.step.split(/`([^`\n]+)`/).map((part, n) =>
            n % 2 === 1 ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text
              <code key={n} className="font-mono text-[0.9em]">
                {part}
              </code>
            ) : (
              part
            ),
          )}
        </p>
      )}
      {part && (
        <p data-blocker-part="" className={LINE}>
          {BLOCKER.part}
        </p>
      )}
      <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
        {facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
        <span title={stamp(b.since, now)}>{BLOCKER.since(ago(b.since, now))}</span>
      </p>
      {hostedId !== null && (
        <form onSubmit={submit} className="grid min-w-0 gap-2">
          <label htmlFor={field} className="sr-only">
            {BLOCKER.answerLabel}
          </label>
          <Textarea
            id={field}
            data-blocker-answer=""
            value={text}
            rows={1}
            placeholder={BLOCKER.placeholder}
            className="min-h-9 max-w-[75ch] py-1.5 pointer-coarse:min-h-11"
            onChange={(event) => write(event.target.value)}
            onKeyDown={(event) => {
              if (enterMeans(event.nativeEvent) !== 'send') return;
              event.preventDefault();
              send(text);
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" className={TOUCH} disabled={busy || !text.trim()}>
              <Send aria-hidden="true" />
              {BLOCKER.send}
            </Button>
            <Steps b={b} />
            {!yes && rest}
          </div>
          {yes && (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
              <p id={ready} data-blocker-words="" className={LINE}>
                <span className="font-semibold">{BLOCKER.sends(yes.label)}: </span>
                {yes.words}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className={TOUCH}
                  data-blocker-say=""
                  aria-describedby={ready}
                  disabled={busy}
                  onClick={() => send(yes.words)}
                >
                  {yes.label}
                </Button>
                {rest}
              </div>
            </div>
          )}
        </form>
      )}
      {hostedId === null && (
        <div className="flex flex-wrap items-center gap-2">
          <Steps b={b} />
          {rest}
        </div>
      )}
    </CardFrame>
  );
}

/** The step where it is a command or a setting. */
function Steps({ b }: { b: Blocker }) {
  return (
    <>
      {b.command && (
        <CopyButton
          text={b.command}
          what={BLOCKER.command}
          label={b.command}
          showLabel={BLOCKER.copy}
          className={cn('w-auto px-2.5', TOUCH)}
        />
      )}
      {b.setting && (
        <Button asChild size="sm" variant="outline" className={cn('no-underline', TOUCH)}>
          <Link to="/settings" search={{ q: b.setting }} data-blocker-setting="">
            <Settings aria-hidden="true" />
            {BLOCKER.setting}
          </Link>
        </Button>
      )}
    </>
  );
}
