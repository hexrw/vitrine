// The cards that wait on the owner in a session's chat, handed to the phone's sheet
// (card-sheet.tsx) one by one: the request held now and the others behind it, a card the page adds
// (`more`: one lost to a restart, a question on Claude Code's screen), then the questions the
// session recorded. Each is the desk's own card.
import type { ChatRequest } from '@shared/types';
import { useChatRequests } from '@/api/chat';
import { questionWaits, requestWaits } from '@/lib/card-sheet';
import { CardSheet, type WaitingCard } from './card-sheet';
import { ChatQuestion, useOpenQuestions } from './chat-questions';
import { RequestCard } from './request-card';

export function PhoneCards({
  sessionId,
  cwd,
  active,
  request,
  pending,
  endedId,
  more,
}: {
  sessionId: string;
  /** The session's folder. */
  cwd: string | null;
  /** The chat is the view shown. */
  active: boolean;
  /** The request held now, the oldest. */
  request: ChatRequest | null;
  /** How many requests the session holds (one run through the Agent SDK may hold several). */
  pending: number;
  /** The last request to end, which the list of all may still hold. */
  endedId: string | null;
  more: readonly WaitingCard[];
}) {
  const several = request !== null && pending > 1;
  const all = useChatRequests(active && several).data?.requests ?? [];
  const behind = several
    ? all
        .filter((r) => r.sessionId === sessionId && r.id !== request?.id && r.id !== endedId)
        .sort((a, b) => a.at - b.at)
    : [];
  const questions = useOpenQuestions(sessionId);
  const cards: WaitingCard[] = [
    ...(request ? [request, ...behind] : []).map((r) => ({
      ...requestWaits(r),
      card: <RequestCard request={r} cwd={cwd} />,
    })),
    ...more,
    ...questions.map(({ question, session }) => ({
      ...questionWaits(question),
      card: <ChatQuestion question={question} session={session} />,
    })),
  ];
  return <CardSheet key={sessionId} sessionId={sessionId} cards={cards} active={active} />;
}
