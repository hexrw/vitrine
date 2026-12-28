// The assistant's text in a conversation: Markdown through the sanitising renderer, a line while it
// is still writing or before its first word, and the quiet note that can end a reply (cut, stopped,
// failed). A session's chat and the Master page draw it alike: it starts after the gutter, which
// says nothing for the assistant's own words.
import type { HTMLAttributes, ReactNode } from 'react';
import { Spinner } from '@/components/ui/spinner';
import { ReplyMarkdown } from '@/features/session/insights/markdown';
import { cn } from '@/lib/utils';

export function ReplyBlock({
  text,
  speaker,
  writing = null,
  waiting = null,
  children,
  className,
  ...rest
}: {
  text: string;
  /** Who speaks, for a screen reader. */
  speaker?: string;
  /** Said under the text while more of it comes. */
  writing?: string | null;
  /** Said with a spinner while no text has come yet. */
  waiting?: string | null;
  /** What goes under the text (an end note). */
  children?: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('min-w-0 pl-(--chat-gutter)', className)} {...rest}>
      {speaker && <p className="sr-only">{speaker}</p>}
      {text ? (
        <ReplyMarkdown text={text} />
      ) : (
        waiting && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner className="size-3.5" aria-label={waiting} />
            {waiting}
          </p>
        )
      )}
      {writing && (
        <p className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-mark-busy" />
          {writing}
        </p>
      )}
      {children}
    </div>
  );
}

/** How a reply ended when it did not simply finish: cut short, stopped, failed. */
export function EndNote({
  text,
  warn = false,
  className,
}: {
  text: string;
  /** Something went wrong (failed), not only short. */
  warn?: boolean;
  className?: string;
}) {
  return (
    <p className={cn('text-xs', warn ? 'text-waiting-ink' : 'text-muted-foreground', className)}>
      {text}
    </p>
  );
}
