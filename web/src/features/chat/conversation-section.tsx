// The Conversation section of a session's page (docs/chat.md): its conversation as a chat, from
// its transcript, shown on request. For a session Vitrine runs, the prompt box types into it;
// for any other the view reads and answers what Claude asks, and says in the box's place why it
// cannot type, with Continue in Vitrine (cannot-type.tsx).
//
// Show asks for the conversation at once and loads the view's code beside it. The view is
// imported by hand and drawn once its code is in, rather than through lazy() and Suspense: React
// holds a Suspense boundary's content back until 300 ms after its fallback showed, and the
// conversation was asked for only once the view was drawn.
import type { LiveWhere, Session } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, MessageSquare, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { askConversation } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useHideSession } from '@/features/session/session-actions';
import { loadChatView } from '@/lazy';
import { CHAT } from '@/lib/glossary-chat';
import { hostedFor } from '@/lib/hosted';
import { cn } from '@/lib/utils';

type ChatModule = Awaited<ReturnType<typeof loadChatView>>;
let loaded: ChatModule | null = null;
const load = () =>
  loadChatView().then((m) => {
    loaded = m;
    return m;
  });

export function ConversationSection({
  session,
  liveWhere = null,
}: {
  session: Session;
  /** Where its Claude session runs, outside Vitrine (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
}) {
  const client = useQueryClient();
  const [shown, setShown] = useState(false);
  const [find, setFind] = useState(0);
  const [chat, setChat] = useState(loaded);
  const list = useQuery({ ...hostedSessionsQuery, retry: false, enabled: shown });
  useEffect(() => {
    if (!shown || chat) return;
    let current = true;
    load().then(
      (m) => {
        if (current) setChat(m);
      },
      () => {
        if (current) setShown(false); // tried again on the next Show
      },
    );
    return () => {
      current = false;
    };
  }, [shown, chat]);
  const toggle = () => {
    if (!shown) void askConversation(client, session.id);
    setShown((s) => !s);
  };
  const ChatView = chat?.default ?? null;
  const record = list.data ? hostedFor(list.data.sessions, session.id) : null;
  const status = session.status === 'ended' ? null : session.status;
  // Archived: the Chat's Bring back is the session page's own (its archived line's).
  const hide = useHideSession(session);
  return (
    <section aria-labelledby="session-conversation" className="card mt-6 overflow-hidden">
      <div className="flex items-center gap-4 px-5 py-4">
        <MessageSquare aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="session-conversation" className="type-section">
            {CHAT.conversation}
          </h2>
          <p className="text-muted-foreground text-sm">{CHAT.conversationNote}</p>
        </div>
        {shown && ChatView && (
          <Button variant="ghost" size="sm" onClick={() => setFind((n) => n + 1)}>
            <Search aria-hidden="true" />
            <span className="max-sm:sr-only">{CHAT.find.action}</span>
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          aria-expanded={shown}
          aria-controls="session-conversation-body"
          onClick={toggle}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('transition-transform', shown && 'rotate-180')}
          />
          {shown ? CHAT.hide : CHAT.show}
        </Button>
      </div>
      {shown && (
        <div id="session-conversation-body" className="flex h-[min(44rem,78dvh)] border-t">
          {ChatView ? (
            <ChatView
              sessionId={session.id}
              hosted={record ?? null}
              daemon={list.data?.daemon ?? false}
              status={
                record ? (record.state === 'running' ? (record.status ?? null) : null) : status
              }
              cwd={session.cwd}
              labelled={false}
              find={find}
              bringBack={session.archived ? hide.bringBack : null}
              session={session}
              liveWhere={liveWhere}
            />
          ) : (
            <p className="m-auto flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner className="size-3.5" aria-hidden="true" /> {CHAT.reading}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
