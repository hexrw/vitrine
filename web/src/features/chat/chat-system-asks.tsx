// Above the chat's box: what this session asks to have opened on this computer (docs/desktop.md,
// "What a session may ask for"), with the same card as To do and the needs-you panel. Nothing while
// nothing waits.
import { useQuery } from '@tanstack/react-query';
import { systemRequestsQuery } from '@/api/system';
import { SystemAskCard } from '@/features/system/system-ask-card';
import { SYSTEM_ASKS } from '@/lib/glossary-system';

export function ChatSystemAsks({ sessionId }: { sessionId: string }) {
  const asks = useQuery(systemRequestsQuery).data?.waiting.filter((a) => a.sessionId === sessionId);
  if (!asks?.length) return null;
  return (
    <section
      data-chat-system=""
      aria-label={SYSTEM_ASKS.section}
      className="grid max-h-[min(45vh,28rem)] shrink-0 gap-4 overflow-y-auto rounded-xl bg-tint px-3.5 py-3"
    >
      {asks.map((ask) => (
        <SystemAskCard key={ask.id} ask={ask} />
      ))}
    </section>
  );
}
