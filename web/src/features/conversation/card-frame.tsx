// The frame a card sits in inside a conversation: a request Claude waits on, one lost to a restart,
// and the Master page's cards (an act to press, a send, an answer, a memory) and notes. Plain cards
// lie on the card colour; a card that waits on the owner is washed in the waiting colour.
//
// On a phone the chat draws the card that waits in a sheet (features/chat/card-sheet.tsx). A card
// need not know: it is drawn there as it is, scrolling inside the sheet. Its actions, put in
// CardActions, then stand in the sheet's footer, always in view, and its title in the sheet's head,
// on the line of Later.
import { createContext, type HTMLAttributes, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';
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
  const head = useContext(Head);
  const heading = title && (
    <p className={tone === 'waiting' ? 'font-semibold text-waiting-ink' : 'font-medium'}>{title}</p>
  );
  return (
    <Tag
      className={cn('grid min-w-0 gap-2 rounded-xl px-3.5 py-3', TONE[tone], className)}
      data-card=""
      {...rest}
    >
      {head && heading ? createPortal(heading, head) : heading}
      {children}
    </Tag>
  );
}

/** The place for a card's title in the head of the sheet that shows it; null anywhere else. */
const Head = createContext<HTMLElement | null>(null);
export const CardHead = Head.Provider;

/** The footer of the sheet a card is drawn in; null anywhere else. */
const Footer = createContext<HTMLElement | null>(null);
export const CardFooter = Footer.Provider;

/** Whether the card is drawn in the phone's sheet, whose head tells its age and its countdown. */
export const useInCardSheet = (): boolean => useContext(Footer) !== null;

/**
 * A card's row of actions: where it stands, with the caller's classes; in the phone's sheet, in the
 * footer. The footer is outside the card's own elements, so a submit button of a form there names
 * the form (`form={id}`).
 */
export function CardActions({ children, className }: { children: ReactNode; className?: string }) {
  const footer = useContext(Footer);
  if (!footer) return <div className={className}>{children}</div>;
  return createPortal(<div data-card-actions="">{children}</div>, footer);
}
