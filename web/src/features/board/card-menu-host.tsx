import { Ellipsis, MessageSquareReply } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { LazyPopover } from '@/components/lazy-popover';
import type { BoardEntry } from '@/lib/board';
import { answerOnCard } from '@/lib/board-answer';
import { ANSWER_HERE } from '@/lib/glossary';
import { cn } from '@/lib/utils';
import {
  closeCardMenu,
  openCardAnswer,
  openCardMenu,
  useCardAnswer,
  useCardMenu,
} from './card-menu-store';
import { entryTitle } from './entry-title';

const CardAnswer = lazy(() => import('./card-answer'));

type MenuModule = typeof import('./card-menu');

let loaded: MenuModule | null = null;
const load = () =>
  import('./card-menu').then((m) => {
    loaded = m;
    return m;
  });

/**
 * A card's menu, loaded the first time one opens (imported by hand, as the ? overlay is, so it
 * shows as soon as its code is here). `onHide` and `onPin` are what h and p do.
 */
export function CardMenuHost({
  onHide,
  onPin,
}: {
  onHide: (entry: BoardEntry) => void;
  onPin: (entry: BoardEntry) => void;
}) {
  const state = useCardMenu();
  const [menu, setMenu] = useState(loaded);
  useEffect(() => {
    if (!state || menu) return;
    let current = true;
    load().then(
      (m) => {
        if (current) setMenu(m);
      },
      () => closeCardMenu(), // tried again on the next opening
    );
    return () => {
      current = false;
    };
  }, [state, menu]);
  if (!menu || !state) return null;
  const CardMenu = menu.default;
  return <CardMenu state={state} onHide={onHide} onPin={onPin} />;
}

/**
 * A card's visible "more" button: quiet until the card is hovered or holds the focus, always
 * there on a touch screen. It opens the same menu as a right-click on the card.
 */
export function CardMoreButton({ entry, className }: { entry: BoardEntry; className?: string }) {
  'use no memo';
  const state = useCardMenu();
  const open = state?.target.key === entry.key;
  const title = entryTitle(entry);
  const name = `${title.ticket ? `${title.ticket} ` : ''}${title.name}: more`;
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      aria-haspopup="menu"
      aria-expanded={open}
      data-card-more=""
      onClick={(event) => openCardMenu(entry, event.currentTarget, 'button')}
      className={cn(
        'press absolute z-10 grid size-7 place-items-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:size-11',
        open
          ? 'opacity-100'
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100',
        className,
      )}
    >
      <Ellipsis aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/**
 * A card's Answer, where it shows a question the board can answer (lib/board-answer.ts): always
 * there, in the waiting colour; the answer box opens over the card, loaded the first time.
 */
export function CardAnswerButton({ entry, className }: { entry: BoardEntry; className?: string }) {
  'use no memo';
  const sessionId = answerOnCard(entry);
  const open = useCardAnswer(entry.key);
  if (!sessionId) return null;
  const title = entryTitle(entry);
  return (
    <LazyPopover
      open={open}
      onOpenChange={(next) => openCardAnswer(next ? entry.key : null)}
      align="end"
      className="w-[min(26rem,calc(100vw-2rem))]"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          aria-label={ANSWER_HERE.label(`${title.ticket ? `${title.ticket} ` : ''}${title.name}`)}
          data-card-answer=""
          className={cn(
            'press absolute z-10 inline-flex h-7 items-center gap-1 rounded-full bg-waiting-wash px-2.5 font-medium text-[0.75rem] text-waiting-ink shadow-sm ring-1 ring-waiting/40 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:px-3.5',
            className,
          )}
        >
          <MessageSquareReply aria-hidden="true" className="size-3.5" />
          {ANSWER_HERE.button}
        </button>
      )}
    >
      <Suspense fallback={null}>
        <CardAnswer sessionId={sessionId} />
      </Suspense>
    </LazyPopover>
  );
}
