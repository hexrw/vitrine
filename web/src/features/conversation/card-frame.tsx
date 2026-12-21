// The frame a card sits in inside a conversation: a request Claude waits on, one lost to a restart,
// and the Master page's cards (an act to press, a send, an answer, a memory) and notes. Plain cards
// lie on the card colour; a card that waits on the owner is washed in the waiting colour.
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONE = {
  plain: 'bg-card shadow-card',
  waiting: 'bg-waiting-wash',
} as const;

export function CardFrame({
  as: Tag = 'div',
  tone = 'plain',
  title,
  children,
  className,
  ...rest
}: {
  as?: 'div' | 'section' | 'li';
  tone?: keyof typeof TONE;
  /** The card's first line. */
  title?: ReactNode;
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, 'title'>) {
  return (
    <Tag
      className={cn('grid min-w-0 gap-2 rounded-xl px-3.5 py-3', TONE[tone], className)}
      data-card=""
      {...rest}
    >
      {title && (
        <p className={tone === 'waiting' ? 'font-semibold text-waiting-ink' : 'font-medium'}>
          {title}
        </p>
      )}
      {children}
    </Tag>
  );
}
