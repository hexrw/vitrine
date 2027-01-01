// One comment on a session's changes (docs/reviews.md): among the lines of a diff, and in a list
// with its file and the lines it is on. Its words can be changed until it is sent; after that it
// says what became of its lines.
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { type Shape, StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { toastUndo } from '@/features/todo/undo';
import { escapes, modEnter } from '@/lib/composing';
import { splitPath } from '@/lib/diff';
import { REVIEW, sinceWords, whereWords } from '@/lib/glossary-review';
import { againOf, type ShownComment } from '@/lib/review';
import { cn } from '@/lib/utils';
import { useReview } from './review-tools';

/** A comment whose lines changed has most likely been acted on; the words beside it say which. */
const SHAPE: Record<ShownComment['comment']['since'], Shape> = {
  changed: 'done',
  beside: 'elsewhere',
  same: 'idle',
  gone: 'asleep',
  unknown: 'asleep',
};

/** One on a whole file is not done because something in the file changed. */
const shapeOf = ({ since, from }: ShownComment['comment']): Shape =>
  from === null && since === 'changed' ? SHAPE.beside : SHAPE[since];

/** A finger's size for the small buttons. */
const TOUCH = 'pointer-coarse:min-h-11';

const QUOTED = 4;

/** The lines it is on, as they were read: the first few. */
export function Quote({ lines }: { lines: string }) {
  const all = lines.split('\n');
  const more = all.length - QUOTED;
  return (
    <pre className="overflow-x-auto rounded-md bg-fill px-2 py-1.5 font-mono text-xs leading-5 pointer-coarse:whitespace-pre-wrap pointer-coarse:[overflow-wrap:anywhere]">
      {all.slice(0, QUOTED).join('\n')}
      {more > 0 && <span className="text-muted-foreground">{`\n${REVIEW.moreLines(more)}`}</span>}
    </pre>
  );
}

function Editor({ comment, onDone }: { comment: ShownComment['comment']; onDone: () => void }) {
  const { writes, edited, keepEdited } = useReview();
  const [text, setText] = useState(() => edited(comment.id) ?? comment.text);
  const [going, setGoing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const ready = text.trim() !== '' && !going;
  const save = async () => {
    if (!ready) return;
    if (text.trim() === comment.text) return onDone();
    setGoing(true);
    setFailed(null);
    try {
      // Another one can be saved meanwhile: each waits for its own answer.
      await writes.edit.mutateAsync({ id: comment.id, text });
      onDone();
    } catch (error) {
      setFailed((error as Error).message);
      // Its words are kept; the box may be closed.
      if (!box.current) {
        toast.error(REVIEW.notSaved, { description: (error as Error).message });
      }
    } finally {
      setGoing(false);
    }
  };
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (modEnter(event.nativeEvent)) {
          event.preventDefault();
          void save();
        } else if (escapes(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          onDone();
        }
      }}
    >
      <Textarea
        ref={box}
        value={text}
        readOnly={going}
        rows={2}
        aria-label={REVIEW.composer}
        className="max-h-60"
        onChange={(event) => {
          setText(event.target.value);
          keepEdited(comment.id, event.target.value);
        }}
      />
      {failed && (
        <p role="alert" className="text-destructive text-xs">
          {REVIEW.notSaved}: {failed}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready} className={TOUCH}>
          {REVIEW.save}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone} className={TOUCH}>
          {REVIEW.cancel}
        </Button>
      </div>
    </form>
  );
}

export function CommentCard({
  shown: { comment, draft },
  place,
}: {
  shown: ShownComment;
  /** lines: under them in the diff; file: over a file's diff; list: with its file. */
  place: 'lines' | 'file' | 'list';
}) {
  const { writes, review, reveal, editing, setEditing } = useReview();
  const at = place === 'list' ? 'list' : 'diff';
  const open = draft ? editing.get(comment.id) : undefined;

  const where = whereWords(comment);
  const changed = comment.since !== 'same';
  const { dir, name } = splitPath(comment.path);
  const remove = () =>
    writes.remove.mutate(comment.id, {
      onSuccess: () =>
        toastUndo(REVIEW.removed, () =>
          writes.add.mutate(againOf(comment, review?.last?.id ?? null), {
            onError: (error) => toast.error(REVIEW.notSaved, { description: error.message }),
          }),
        ),
      onError: (error) => toast.error(REVIEW.notRemoved, { description: error.message }),
    });

  return (
    <article
      tabIndex={-1}
      data-review-comment={comment.id}
      aria-label={`${REVIEW.comment}, ${place === 'list' ? `${comment.path}, ` : ''}${where}`}
      className={cn(
        'grid gap-1.5 whitespace-normal font-sans text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        place === 'lines' && 'border-y bg-card px-3 py-2',
        place === 'file' && 'rounded-lg border bg-card px-3 py-2',
        place === 'list' && 'px-3 py-2.5',
      )}
    >
      <div
        className={cn(
          'flex min-h-6 min-w-0 gap-x-2 gap-y-0.5',
          // The mark stays beside the first line of words that go on under themselves.
          draft ? 'flex-wrap items-center' : 'items-start',
        )}
      >
        {!draft && (
          <span className="flex h-6 shrink-0 items-center">
            <StateShape shape={shapeOf(comment)} />
          </span>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          {place === 'list' ? (
            <button
              type="button"
              title={REVIEW.goTo}
              onClick={() => reveal(comment)}
              data-touch=""
              className="min-w-0 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="block truncate leading-6">
                <span className="text-muted-foreground">{dir}</span>
                {name}
                <span className="text-muted-foreground">, {where.toLowerCase()}</span>
              </span>
            </button>
          ) : (
            <span className="font-semibold leading-6">{where}</span>
          )}
          {(!draft || changed) && comment.since !== 'unknown' && (
            <span
              className={cn(
                'text-xs',
                // What is still to be done is what one comes back for.
                comment.since !== 'same'
                  ? 'text-muted-foreground'
                  : place === 'list' && 'font-semibold',
              )}
            >
              {sinceWords(comment)}
            </span>
          )}
        </div>
        {draft && !open && (
          <span className="-mr-1.5 ml-auto flex">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(comment.id, at)}
              className={TOUCH}
            >
              {REVIEW.edit}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={writes.remove.isPending}
              onClick={remove}
              className={TOUCH}
            >
              {REVIEW.remove}
            </Button>
          </span>
        )}
      </div>
      {place !== 'lines' && comment.from !== null && <Quote lines={comment.lines} />}
      {open === at ? (
        <Editor comment={comment} onDone={() => setEditing(comment.id, null)} />
      ) : (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.text}</p>
      )}
    </article>
  );
}
