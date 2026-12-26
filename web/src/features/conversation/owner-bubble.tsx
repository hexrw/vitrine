// The owner's message in a conversation: a bubble that ends where the reply's prose does, in its
// size (`chat-measure`, app.css), with what goes above it (who it
// went to, a wake-up's words) and below it (attachments, the time, how a send went). A session's
// chat and the Master page draw it alike.
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONE = {
  /** Written: in the conversation. */
  own: 'bg-foreground/[0.07]',
  /** Sent from the box, not in the conversation yet. */
  sent: 'bg-foreground/[0.05] text-foreground/80',
  failed: 'bg-destructive/10',
} as const;

export function OwnerBubble({
  text,
  tone = 'own',
  mono = false,
  above,
  children,
  className,
  ...rest
}: {
  text: string;
  tone?: keyof typeof TONE;
  /** A command typed as one (`/compact`): set as code. */
  mono?: boolean;
  above?: ReactNode;
  /** What goes under the bubble. */
  children?: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('chat-measure grid justify-items-end gap-1.5 pl-[12%]', className)}
      {...rest}
    >
      {above}
      {text && (
        <div
          className={cn(
            'max-w-[min(100%,46rem)] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 [overflow-wrap:anywhere]',
            TONE[tone],
            mono && 'font-mono text-[0.8125rem]',
          )}
        >
          {text}
        </div>
      )}
      {children}
    </div>
  );
}
