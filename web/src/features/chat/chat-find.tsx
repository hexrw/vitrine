// Find in the conversation (docs/chat.md, "Find"): the server reads the whole transcript back
// from its end for the words (64 MB an answer at most, then Find earlier goes on), and answers
// where they are with the words around them. A place among the rows held is shown there, in the
// conversation; one further back opens here with the items around it, read as one older page.
import type { ChatFound, ChatItem } from '@shared/types';
import { Search, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { findInConversation, readAround } from '@/api/chat';
import { oneTabStop } from '@/components/one-tab-stop';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { CHAT } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';
import { ItemRow } from './chat-items';

const F = CHAT.find;
/** Items shown around a place further back: it and the few before it. */
const AROUND = 6;
/** Asked on by itself until this many are found, or this many answers (64 MB each) were read. */
const ASK_HITS = 20;
const ASK_STEPS = 8;

const RESULTS = oneTabStop({ items: 'button[data-found]' });

const clock = (at: number | null) =>
  at === null
    ? ''
    : new Date(at).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

function Snippet({ found }: { found: ChatFound }) {
  const { snippet, from, length } = found;
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {snippet.slice(0, from)}
      <mark className="rounded-[3px] bg-tint px-0.5 text-tint-ink">
        {snippet.slice(from, from + length)}
      </mark>
      {snippet.slice(from + length)}
    </span>
  );
}

type Around = { key: string; items: ChatItem[] | null; failed: boolean };

export function ChatFind({
  sessionId,
  cwd,
  now,
  ask,
  onClose,
  onShow,
}: {
  sessionId: string;
  cwd: string | null;
  now: number;
  /** A new number each time find is asked for: the field takes the focus. */
  ask: number;
  onClose: () => void;
  /** Shows the item among the conversation's rows; false when they do not hold it. */
  onShow: (id: string) => boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const [found, setFound] = useState<ChatFound[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [scanned, setScanned] = useState(0);
  const [state, setState] = useState<'idle' | 'reading' | 'failed'>('idle');
  const [error, setError] = useState<unknown>(null);
  const [around, setAround] = useState<Around | null>(null);
  const run = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs each time find is asked for
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [ask]);

  /**
   * Asks the server, then on from where it stopped by itself while fewer than ASK_HITS are found
   * (each answer reads at most 64 MB, about 60 ms, so the server answers others between them), at
   * most ASK_STEPS answers before Find earlier.
   */
  const search = (q: string, before: number | null) => {
    const words = q.trim();
    if (words.length < 2) return;
    const id = ++run.current;
    setState('reading');
    if (before === null) {
      setAsked(words);
      setFound([]);
      setScanned(0);
      setAround(null);
    }
    let count = before === null ? 0 : found.length;
    const step = (from: number | null, steps: number) =>
      findInConversation(sessionId, words, from).then(
        (answer) => {
          if (id !== run.current) return;
          count += answer.found.length;
          setFound((list) => (from === null ? answer.found : [...list, ...answer.found]));
          setNext(answer.next);
          setScanned((n) => n + answer.scanned);
          if (answer.next !== null && count < ASK_HITS && steps < ASK_STEPS) {
            void step(answer.next, steps + 1);
          } else setState('idle');
        },
        (reason: unknown) => {
          if (id !== run.current) return;
          setError(reason);
          setState('failed');
        },
      );
    void step(before, 1);
  };

  const keyOf = (f: ChatFound) => `${f.pos}:${f.sub}:${f.kind}`;
  const choose = (f: ChatFound) => {
    if (onShow(f.id)) return;
    const key = keyOf(f);
    if (around?.key === key) return setAround(null);
    setAround({ key, items: null, failed: false });
    readAround(sessionId, f.end).then(
      (page) =>
        setAround((now) =>
          now?.key === key
            ? {
                key,
                items: page.items.filter((i) => i.kind !== 'result').slice(-AROUND),
                failed: false,
              }
            : now,
        ),
      () => setAround((now) => (now?.key === key ? { key, items: null, failed: true } : now)),
    );
  };

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      search(query, null);
    } else if (event.key === 'ArrowDown') {
      const first = event.currentTarget
        .closest('[data-chat-find]')
        ?.querySelector<HTMLElement>('button[data-found]');
      if (!first) return;
      event.preventDefault();
      first.focus();
    }
  };

  const more = next !== null;
  return (
    <search
      data-chat-find=""
      className="grid shrink-0 gap-2 border-b bg-card px-3 py-2.5 sm:px-4"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="mx-auto flex w-full max-w-[var(--chat-width)] items-center gap-2">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <Input
          ref={field}
          value={query}
          aria-label={F.action}
          aria-describedby="chat-find-hint"
          placeholder={F.placeholder}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onFieldKey}
          className="h-8 min-w-0 flex-1"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={F.close}
          title={`${F.close} (Esc)`}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="mx-auto grid w-full max-w-[var(--chat-width)] gap-1.5">
        <p
          id="chat-find-hint"
          role="status"
          className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs"
        >
          {state === 'reading' && <Spinner className="size-3" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">
            {state === 'reading'
              ? F.reading
              : asked === null
                ? F.hint
                : found.length === 0 && !more
                  ? F.none
                  : F.count(found.length, more)}
          </span>
        </p>
        {state === 'failed' && (
          <InlineError
            error={error}
            title={F.failed}
            onTryAgain={() => asked && search(asked, found.length > 0 ? next : null)}
            retrying={false}
          />
        )}
        {found.length > 0 && (
          <ul
            aria-label={F.results}
            className="grid max-h-72 min-w-0 gap-0.5 overflow-y-auto overscroll-contain"
            {...RESULTS}
          >
            {found.map((f) => {
              const key = keyOf(f);
              const open = around?.key === key;
              return (
                <li key={key} className="min-w-0">
                  <button
                    type="button"
                    data-found={f.id}
                    aria-expanded={open}
                    onClick={() => choose(f)}
                    className={cn(
                      'flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1 text-left text-[0.8125rem] leading-5 outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50',
                      open && 'bg-fill/60',
                    )}
                  >
                    <span className="w-14 shrink-0 text-muted-foreground text-xs">
                      {F.kind[f.kind] ?? f.kind}
                    </span>
                    <Snippet found={f} />
                    <span className="ml-auto shrink-0 pl-2 text-muted-foreground text-xs tabular-nums">
                      {clock(f.at)}
                    </span>
                  </button>
                  {open && around && (
                    <div className="mt-1 mb-2 grid min-w-0 gap-2 rounded-lg border px-3 py-2.5">
                      <p className="text-muted-foreground text-xs">
                        {around.failed
                          ? F.failed
                          : around.items === null
                            ? F.readingAround
                            : F.around}
                      </p>
                      {around.items?.map((item) => (
                        <div
                          key={item.id}
                          data-found-item={item.id === f.id ? '' : undefined}
                          className={cn(
                            'min-w-0 rounded-lg',
                            item.id === f.id && 'ring-2 ring-tint ring-offset-4 ring-offset-card',
                          )}
                        >
                          <ItemRow item={item} sessionId={sessionId} cwd={cwd} now={now} />
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {more && state !== 'reading' && asked !== null && (
          <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
            <span>{F.stillReading(Math.round(scanned / 1_000_000))}</span>
            <Button
              variant="link"
              size="xs"
              className="h-auto p-0 text-xs"
              onClick={() => search(asked, next)}
            >
              {F.earlier}
            </Button>
          </p>
        )}
      </div>
    </search>
  );
}
