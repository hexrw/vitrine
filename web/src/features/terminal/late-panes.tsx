// What the Sessions page shows in its pane, each fetched the first time it shows: a session's chat
// (features/chat/) and, with none open, the home pane (home-pane.tsx). The list beside them is on
// every page and comes without them. Until the code is here its place says so.
import type { ComponentProps, ReactNode } from 'react';
import { latePart } from '@/components/late-part';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import type ChatView from '@/features/chat/chat-view';
import { ConversationColumn } from '@/features/conversation/column';
import { loadChatView, loadHomePane } from '@/lazy';
import { CHAT } from '@/lib/glossary-chat';
import { HOME } from '@/lib/glossary-home';

const chat = latePart(loadChatView);
const home = latePart(loadHomePane);

export function LateChat(props: ComponentProps<typeof ChatView>): ReactNode {
  const code = chat.usePart();
  if (code) return <code.default {...props} />;
  return (
    // Where the chat itself says it, which still reads the conversation once its code is here.
    <div className="absolute inset-0 bg-card px-3 sm:px-6 sm:@max-xl/pane:px-3">
      <ConversationColumn className="pt-3">
        <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
          <Spinner className="size-3.5" aria-hidden="true" /> {CHAT.reading}
        </p>
      </ConversationColumn>
    </div>
  );
}

/** What needs the owner and what is new; `intro` is the empty page's, which stands over it. */
export function LateHome({ intro }: { intro?: ReactNode }): ReactNode {
  const code = home.usePart();
  if (code) return <code.default intro={intro} />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-(--group-ground)">
      <div className="grid max-w-[58rem] grid-cols-[minmax(0,1fr)] gap-6 px-6 pt-2 pb-6 max-sm:px-3">
        {intro}
        <div role="status" aria-label={HOME.loading} className="grid min-w-0">
          <div className="flex min-h-(--row-h) items-center pl-(--session-pad)">
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-(--session-two-h) rounded-(--list-radius)" />
        </div>
      </div>
    </div>
  );
}
