// The person's message in a conversation: a band across the column with the prompt's sign in its
// gutter and its words in the reply's size, so a turn is found by its band. What goes above the
// words (who it went to, a wake-up's words) and under them (attachments, how a send went) stands in
// the band too, its time and its menu's button at the right edge. A session's chat and the Master
// page draw it alike.
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONE = {
  /** Written: in the conversation. */
  own: '',
  /** Sent from the box, not in the conversation yet. */
  sent: 'text-muted-foreground',
  /** What went wrong is said under it, in red. */
  failed: '',
} as const;

export function OwnerBubble({
  text,
  tone = 'own',
  mono = false,
  above,
  aside,
  children,
  className,
  ...rest
}: {
  text: string;
  tone?: keyof typeof TONE;
  /** A command typed as one (`/compact`): set as code. */
  mono?: boolean;
  above?: ReactNode;
  /** At the right edge, on the first line. */
  aside?: ReactNode;
  /** What goes under the words. */
  children?: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'grid min-w-0 grid-cols-[var(--chat-gutter)_minmax(0,1fr)_auto] rounded-md bg-fill py-[7px] text-base leading-(--chat-leading)',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        className="select-none justify-self-center font-mono text-muted-foreground"
      >
        ›
      </span>
      <div className="grid min-w-0 max-w-(--chat-prose) justify-items-start gap-1.5">
        {above}
        {text && (
          <div
            data-prompt-words=""
            className={cn(
              'max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]',
              TONE[tone],
              mono && 'font-mono text-sm leading-(--chat-leading)',
            )}
          >
            {text}
          </div>
        )}
        {children}
      </div>
      <span className="fact flex h-(--chat-leading) items-center gap-1 pr-2.5 pl-2">{aside}</span>
    </div>
  );
}
