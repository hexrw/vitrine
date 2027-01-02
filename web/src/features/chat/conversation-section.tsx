// The Conversation entry of a session's page (docs/chat.md): its conversation as a chat, from its
// transcript, read once the entry is picked, or the address names it. For a session Vitrine runs,
// the prompt box types into it; for any other the view reads and answers what Claude asks, and says
// in the box's place why it cannot type, with Continue in Vitrine (cannot-type.tsx).
//
// It asks for the conversation at once and loads the view's code beside it. The view is imported by
// hand and drawn once its code is in, rather than through lazy() and Suspense: React holds a
// Suspense boundary's content back until 300 ms after its fallback showed, and the conversation
// would be asked for only once the view was drawn.
import type { LiveWhere, Session } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { askConversation } from '@/api/chat';
import { hostedSessionsQuery } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { PartBoundary } from '@/features/errors/error-host';
import { useHideSession } from '@/features/session/session-actions';
import { loadChatView } from '@/lazy';
import { CHAT } from '@/lib/glossary-chat';
import { ERRORS } from '@/lib/glossary-errors';
import { hostedFor } from '@/lib/hosted';

type ChatModule = Awaited<ReturnType<typeof loadChatView>>;
let loaded: ChatModule | null = null;
const load = () =>
  loadChatView().then((m) => {
    loaded = m;
    return m;
  });

interface Props {
  session: Session;
  /** Where its Claude session runs, outside Vitrine (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
}

export function ConversationSection({ session, liveWhere = null }: Props) {
  const [find, setFind] = useState(0);
  const [drawn, setDrawn] = useState(false);
  return (
    <section aria-labelledby="session-conversation" className="grouped min-w-0">
      <div className="flex min-h-13 items-center gap-3 px-(--group-pad) py-2">
        <MessageSquare aria-hidden="true" className="size-4 text-muted-foreground" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="session-conversation" className="type-section">
            {CHAT.conversation}
          </h2>
          <p className="text-muted-foreground text-sm">{CHAT.conversationNote}</p>
        </div>
        {drawn && (
          <Button variant="ghost" size="sm" onClick={() => setFind((n) => n + 1)}>
            <Search aria-hidden="true" />
            <span className="max-sm:sr-only">{CHAT.find.action}</span>
          </Button>
        )}
      </div>
      <div className="flex h-[min(44rem,78dvh)] border-t">
        {/* Its code did not load: the box says so, with Try again. */}
        <PartBoundary name={ERRORS.parts.chat} resetKey={session.id} className="m-3 flex-1">
          <Conversation session={session} liveWhere={liveWhere} find={find} onDrawn={setDrawn} />
        </PartBoundary>
      </div>
    </section>
  );
}

function Conversation({
  session,
  liveWhere = null,
  find,
  onDrawn,
}: Props & { find: number; onDrawn: (drawn: boolean) => void }) {
  const client = useQueryClient();
  const [chat, setChat] = useState(loaded);
  const [failed, setFailed] = useState<{ error: unknown } | null>(null);
  const list = useQuery({ ...hostedSessionsQuery, retry: false });
  useEffect(() => void askConversation(client, session.id), [client, session.id]);
  useEffect(() => {
    onDrawn(chat !== null);
    if (chat) return;
    let current = true;
    load().then(
      (m) => {
        if (current) setChat(m);
      },
      (error: unknown) => {
        if (current) setFailed({ error });
      },
    );
    return () => {
      current = false;
    };
  }, [chat, onDrawn]);
  const record = list.data ? hostedFor(list.data.sessions, session.id) : null;
  const status = session.status === 'ended' ? null : session.status;
  // Archived: the Chat's Bring back is the session page's own (its archived line's).
  const hide = useHideSession(session);
  if (failed) throw failed.error;
  const ChatView = chat?.default;
  if (!ChatView) {
    return (
      <p role="status" className="m-auto flex items-center gap-2 text-muted-foreground text-sm">
        <Spinner className="size-3.5" aria-hidden="true" /> {CHAT.reading}
      </p>
    );
  }
  return (
    <ChatView
      sessionId={session.id}
      hosted={record ?? null}
      daemon={list.data?.daemon ?? false}
      status={record ? (record.state === 'running' ? (record.status ?? null) : null) : status}
      cwd={session.cwd}
      labelled={false}
      find={find}
      bringBack={session.archived ? hide.bringBack : null}
      session={session}
      liveWhere={liveWhere}
    />
  );
}
