// Where a comment on a session's changes is written (docs/reviews.md): under the lines it is on, or
// over a file's diff. The lines are in a field too, so they can be chosen with the keys alone.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { escapes, modEnter } from '@/lib/composing';
import { REVIEW } from '@/lib/glossary-review';
import { linesField, readLines, type ShownLine, wordsOf } from '@/lib/review';
import { useReview } from './review-tools';

/** The file's row, which the focus goes back to. */
const rowOf = (from: Element | null) =>
  from?.closest('[data-file]')?.querySelector<HTMLElement>('button[aria-expanded]') ?? null;

export function ReviewComposer({
  lines: shown,
}: {
  /** The lines of the diff it stands in, quoted with the comment. */
  lines: readonly ShownLine[];
}) {
  const { composing, setLines, close, words, keepWords, writes } = useReview();
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(words);
  const [typed, setTyped] = useState<{ turn: number; field: string } | null>(null);
  const turn = composing?.turn;
  const focus = composing?.focus === true;

  // biome-ignore lint/correctness/useExhaustiveDependencies: each press of a line focuses it again
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !focus) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollIntoView({ block: 'nearest' });
  }, [turn, focus]);

  if (!composing) return null;
  const { lines, on, piece, first } = composing;
  const field = typed && typed.turn === turn ? typed.field : linesField(lines);
  const bad = readLines(field) === null;
  const { isPending, error } = writes.add;
  const ready = text.trim() !== '' && !bad && !isPending;

  const write = (next: string) => {
    setText(next);
    keepWords(next);
  };
  const leave = () => {
    const row = rowOf(box.current);
    const inside = box.current?.closest('form')?.contains(document.activeElement);
    writes.add.reset();
    close();
    if (inside) row?.focus({ preventScroll: true });
  };
  const submit = () => {
    if (!ready) return;
    const seen = lines ? wordsOf(shown, lines) : null;
    writes.add.mutate(
      {
        ...on,
        side: lines?.side ?? 'new',
        from: lines?.from ?? null,
        to: lines?.to ?? null,
        ...(seen === null ? {} : { seen }),
        text,
      },
      {
        onSuccess: () => {
          write('');
          leave();
        },
      },
    );
  };

  return (
    <form
      aria-label={REVIEW.composer}
      data-review-composer=""
      className="grid gap-2 whitespace-normal border-y bg-card px-3 py-2.5 font-sans text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (modEnter(event.nativeEvent)) {
          event.preventDefault();
          submit();
        } else if (escapes(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          leave();
        }
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <label htmlFor={`${id}-lines`} className="font-semibold">
          {REVIEW.lines}
        </label>
        <Input
          id={`${id}-lines`}
          value={field}
          placeholder={REVIEW.wholeFile}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={bad || undefined}
          aria-describedby={bad ? `${id}-bad` : undefined}
          className="h-7 w-32 tabular-nums pointer-coarse:h-11"
          onChange={(event) => {
            const next = event.target.value;
            setTyped({ turn: composing.turn, field: next });
            const read = readLines(next);
            if (read === 'whole') setLines(null);
            else if (read) setLines({ side: lines?.side ?? 'new', ...read });
          }}
        />
        {lines?.side === 'old' && <span className="text-muted-foreground">{REVIEW.oldSide}</span>}
        {first && (
          <span className="text-muted-foreground text-xs">
            <span className="pointer-coarse:hidden">{REVIEW.dragHint}</span>
            <span className="hidden pointer-coarse:inline">{REVIEW.tapHint}</span>
          </span>
        )}
      </div>
      {bad && (
        <p id={`${id}-bad`} className="text-destructive text-xs">
          {REVIEW.linesBad}
        </p>
      )}
      <Textarea
        ref={box}
        value={text}
        rows={2}
        aria-label={REVIEW.composer}
        placeholder={REVIEW.words}
        className="max-h-60"
        onChange={(event) => write(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {REVIEW.notSaved}: {error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!ready} className="pointer-coarse:min-h-11">
          {isPending && <Spinner />}
          {REVIEW.add}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={leave}
          className="pointer-coarse:min-h-11"
        >
          {REVIEW.cancel}
        </Button>
      </div>
      {piece === null && <span className="sr-only">{on.path}</span>}
    </form>
  );
}
