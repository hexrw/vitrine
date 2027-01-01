// Where a comment on a session's changes is written (docs/reviews.md): under the lines it is on, or
// over a file's diff. The lines are in a field too, so they can be chosen with the keys alone.
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { escapes, modEnter } from '@/lib/composing';
import { REVIEW } from '@/lib/glossary-review';
import { type Lines, linesField, readLines, type ShownLine, takenOf } from '@/lib/review';
import { Quote } from './review-comment';
import { useReview } from './review-tools';

/** The file's row, which the focus goes back to. */
const rowOf = (from: Element | null) =>
  from?.closest('[data-file]')?.querySelector<HTMLElement>('button[aria-expanded]') ?? null;

/** One per press of a line or a button (`composing.turn` is its key). */
export function ReviewComposer({
  shown,
  now,
}: {
  /** The lines the diff shows of the version the comment is on. */
  shown: readonly ShownLine[];
  /** Where the lines it is on stand now; null for the whole file, and when they are gone. */
  now: Lines | null;
}) {
  const { composing, setLines, close, sending, add, isOpen, drawn, words, keepWords } = useReview();
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const own = sending && sending.turn === composing?.turn ? sending : null;
  const [text, setText] = useState(() => own?.text ?? words());
  const [typed, setTyped] = useState<string | null>(null);
  const going = own?.why === null;

  // Once: the box keeps the focus by itself when it is moved (steady.tsx).
  const begin = useEffectEvent(() => {
    const el = box.current;
    if (el && composing?.focus) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    }
    return composing ? drawn(composing.turn) : undefined;
  });
  useEffect(() => begin(), []);

  if (!composing) return null;
  const { lines, on, at, first, turn } = composing;
  const gone = lines !== null && now === null;
  const moved = lines !== null && now !== null && now.from !== lines.from;
  const field = typed !== null && !moved ? typed : linesField(now ?? lines);
  const bad = readLines(field) === null;
  const ready = text.trim() !== '' && !bad && !going;

  const write = (next: string) => {
    setText(next);
    keepWords(next);
  };
  const leave = () => {
    const row = rowOf(box.current);
    const inside = box.current?.closest('form')?.contains(document.activeElement);
    close();
    if (inside) row?.focus({ preventScroll: true });
  };
  const submit = async () => {
    if (!ready) return;
    const place = now ?? lines;
    const request = {
      ...on,
      side: place?.side ?? ('new' as const),
      from: place?.from ?? null,
      to: place?.to ?? null,
      ...(lines && lines.seen !== null ? { seen: lines.seen } : {}),
      text,
    };
    if ((await add(request, turn)) && isOpen(turn)) leave();
  };

  return (
    <form
      aria-label={REVIEW.composer}
      data-review-composer=""
      className="grid scroll-mt-4 scroll-mb-20 gap-2 pointer-coarse:scroll-mb-28 whitespace-normal border-y bg-card px-3 py-2.5 font-sans text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (modEnter(event.nativeEvent)) {
          event.preventDefault();
          void submit();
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
            setTyped(next);
            const read = readLines(next);
            if (read === 'whole') setLines(null);
            else if (read) setLines(takenOf(shown, { side: lines?.side ?? 'new', ...read }));
            // Half a number yet: what it goes on from is where the lines are now.
            else if (moved) setLines(takenOf(shown, now));
          }}
        />
        {lines?.side === 'old' && <span className="text-muted-foreground">{REVIEW.oldSide}</span>}
        {first && !gone && (
          <span className="text-muted-foreground text-xs">
            <span className="pointer-coarse:hidden">{REVIEW.dragHint}</span>
            {/* Not `hidden`: the diff viewer has a stronger class of that name. */}
            <span className="pointer-fine:hidden">{REVIEW.tapHint}</span>
          </span>
        )}
      </div>
      {bad && (
        <p id={`${id}-bad`} className="text-destructive text-xs">
          {REVIEW.linesBad}
        </p>
      )}
      {gone && lines.seen !== null && (
        <>
          <Quote lines={lines.seen} />
          <p className="text-muted-foreground text-xs">{REVIEW.linesGone}</p>
        </>
      )}
      <Textarea
        ref={box}
        value={text}
        readOnly={going}
        rows={2}
        aria-label={REVIEW.composer}
        placeholder={REVIEW.words}
        className="max-h-60"
        onChange={(event) => write(event.target.value)}
      />
      {own?.why && (
        <p role="alert" className="text-destructive text-xs">
          {REVIEW.notSaved}: {own.why}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!ready} className="pointer-coarse:min-h-11">
          {going && <Spinner />}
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
      {at === null && <span className="sr-only">{on.path}</span>}
    </form>
  );
}
