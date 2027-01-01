// The review as a whole (docs/reviews.md): the bar at the foot of a session's Changes while there
// are comments it has not been sent, with the one button that sends them; and over the changes, the
// last review that was sent, with what became of it.
import type { Review } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronRight, ChevronUp } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useColdSend, useHosted } from '@/features/chat/cold-confirm';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { REVIEW, togetherWords } from '@/lib/glossary-review';
import { cn } from '@/lib/utils';
import { CommentCard } from './review-comment';
import { useReview } from './review-tools';

function Comments({ review }: { review: Review }): ReactNode {
  return (
    // In the bar the ground is lighter in the dark than a card's, where a card's line is lost.
    <ul className={cn('divide-y', review.state !== 'sent' && 'divide-fill-strong')}>
      {review.comments.map((comment) => (
        <li key={comment.id}>
          <CommentCard shown={{ comment, draft: review.state === 'draft' }} place="list" />
        </li>
      ))}
    </ul>
  );
}

export function ReviewBar(): ReactNode {
  const { review, writes, editing, setEditing } = useReview();
  const [open, setOpen] = useState(false);
  const { words: cost } = useColdSend(useHosted(review?.hostedId ?? null));
  const draft = review?.draft;
  if (!draft) return null;
  const n = draft.comments.length;
  const going = writes.send.isPending || draft.state === 'sending';
  const { hostedId, cannotSend } = review;
  // Words on their way, or being changed, would stay behind.
  const changing = draft.comments.find((c) => editing.has(c.id));
  const held = writes.adding || changing !== undefined;
  const send = () => {
    if (!hostedId || going || held) return;
    writes.send.mutate(
      { hostedId, review: draft.id },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success(REVIEW.sent(n));
        },
        onError: (error) => toast.error(REVIEW.sendFailed, { description: error.message }),
      },
    );
  };
  const note =
    cannotSend ?? (draft.why ? `${REVIEW.lastTry} ${draft.why}` : (cost ?? REVIEW.waits));
  return (
    // The gap under it is covered too: lines half seen there look like a fault.
    <div className="sticky bottom-0 z-20 bg-card pb-3">
      <section
        aria-label={REVIEW.bar}
        data-review-bar=""
        className="grid overflow-clip rounded-(--card-radius) border bg-popover shadow-md"
      >
        {open && (
          <div className="max-h-[45dvh] overflow-y-auto overscroll-contain border-fill-strong border-b">
            <Comments review={draft} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            title={open ? REVIEW.hide(n) : REVIEW.show(n)}
            onClick={() => setOpen((o) => !o)}
            className="tabular-nums pointer-coarse:min-h-11"
          >
            <ChevronUp aria-hidden="true" className={open ? 'rotate-180' : undefined} />
            {REVIEW.count(n)}
          </Button>
          <p
            className={cn(
              'order-last min-w-0 basis-full px-2 pb-1 text-muted-foreground text-xs sm:order-none sm:flex-1 sm:basis-0 sm:p-0',
              // A phone has no room to say what the tab says already.
              note === REVIEW.waits && !changing && 'max-sm:hidden',
            )}
          >
            {changing && !cannotSend ? (
              <button
                type="button"
                className="rounded-sm text-left text-link outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
                onClick={() => {
                  setOpen(true);
                  setEditing(changing.id, 'list');
                }}
              >
                {REVIEW.editFirst}
              </button>
            ) : (
              note
            )}
          </p>
          <Button
            size="sm"
            className="ml-auto pointer-coarse:min-h-11"
            disabled={going || held || cannotSend !== null || hostedId === null}
            onClick={send}
          >
            {going && <Spinner />}
            {going ? REVIEW.sending : REVIEW.send}
          </Button>
        </div>
      </section>
    </div>
  );
}

export function LastReview(): ReactNode {
  const { review } = useReview();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const last = review?.last;
  if (!last) return null;
  const facts = [
    `${REVIEW.count(last.comments.length)} ${REVIEW.lastSent(ago(last.sentAt ?? last.createdAt, now))}`,
    togetherWords(last.comments),
  ];
  return (
    <section aria-label={REVIEW.last} data-review-last="" className="rounded-lg border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group/last flex min-h-(--row-h) w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground group-aria-expanded/last:rotate-90"
        />
        <span className="min-w-0">
          <span className="font-semibold">{REVIEW.last}</span>{' '}
          <span className="text-muted-foreground">{facts.filter(Boolean).join(', ')}</span>
        </span>
      </button>
      {open && (
        <div className="border-t">
          <Comments review={last} />
          {(review.hostedId || review.earlier > 0) && (
            <p className="flex flex-wrap gap-x-3 border-t px-3 py-2 text-muted-foreground text-xs">
              {review.hostedId && (
                <Link
                  to="/sessions/{-$id}"
                  params={{ id: review.hostedId }}
                  data-touch=""
                  className="text-link"
                >
                  {REVIEW.openChat}
                </Link>
              )}
              {review.earlier > 0 && <span>{REVIEW.earlier(review.earlier)}</span>}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
