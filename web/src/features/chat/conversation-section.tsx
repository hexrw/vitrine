// The Conversation section of a session's page (docs/chat.md): its conversation as a chat, from
// its transcript, shown on request. For a session Vitrine runs, the prompt box types into it;
// for any other the view reads and answers what Claude asks, but cannot type.
import type { Session } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, MessageSquare } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { loadChatView } from '@/lazy';
import { CHAT } from '@/lib/glossary-chat';
import { hostedFor } from '@/lib/hosted';
import { cn } from '@/lib/utils';

const ChatView = lazy(loadChatView);

export function ConversationSection({ session }: { session: Session }) {
  const [shown, setShown] = useState(false);
  const list = useQuery({ ...hostedSessionsQuery, retry: false, enabled: shown });
  const record = list.data ? hostedFor(list.data.sessions, session.id) : null;
  const status = session.status === 'ended' ? null : session.status;
  return (
    <section
      aria-labelledby="session-conversation"
      className="mt-6 overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
    >
      <div className="flex items-center gap-4 px-5 py-4">
        <MessageSquare aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2
            id="session-conversation"
            className="font-semibold text-[0.9375rem] tracking-[-0.01em]"
          >
            {CHAT.conversation}
          </h2>
          <p className="text-muted-foreground text-sm">{CHAT.conversationNote}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          aria-expanded={shown}
          aria-controls="session-conversation-body"
          onClick={() => setShown((s) => !s)}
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
          <Suspense
            fallback={
              <p className="m-auto flex items-center gap-2 text-muted-foreground text-sm">
                <Spinner className="size-3.5" aria-hidden="true" /> {CHAT.reading}
              </p>
            }
          >
            <ChatView
              sessionId={session.id}
              hosted={record ?? null}
              daemon={list.data?.daemon ?? false}
              status={
                record ? (record.state === 'running' ? (record.status ?? null) : null) : status
              }
              cwd={session.cwd}
              labelled={false}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}
