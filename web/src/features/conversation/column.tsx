// The width of a conversation: the Chat width setting (`--chat-width`, set on the root from the
// settings), centred. A session's chat and the Master page follow it alike.
import type { HTMLAttributes, Ref } from 'react';
import { cn } from '@/lib/utils';

export function ConversationColumn({
  className,
  ref,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      className={cn('mx-auto w-full max-w-[var(--chat-width)]', className)}
      {...rest}
    />
  );
}
