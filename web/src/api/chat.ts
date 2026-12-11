// The chat view's endpoints (src/shared/types.ts, "chat view"). The conversation is held in the
// query cache and asked again with the cursor of the last answer: every 1.5 s while Claude works
// and the view shows, every 10 s otherwise, and at once when a drawn message ends. Older pages
// come on demand. What the session does now comes from its event stream, open while the view
// shows. Prompts, Esc, the input box's draft and the answers to held requests go through the
// terminal bridge with the terminal token (hostedApi).
import type {
  AutoAcceptVia,
  ChatAnswer,
  ChatAnswerResponse,
  ChatDraftResponse,
  ChatDraftTakeResponse,
  ChatLiveState,
  ChatPromptResponse,
  ChatRequest,
  ConversationResponse,
  HostedAutoAccept,
} from '@shared/types';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { addOlder, type HeldConversation, mergeConversation } from '@/lib/conversation';
import { api, jsonBody } from './client';
import { hostedApi } from './hosted';

const BUSY_MS = 1500;
const QUIET_MS = 10_000;
const enc = encodeURIComponent;

export const conversationKey = (id: string, call?: string) =>
  call ? (['conversation', id, call] as const) : (['conversation', id] as const);

const conversationPath = (id: string) => `/api/sessions/${enc(id)}/conversation`;

/** One read of the conversation: what changed after the cursor held, merged into what is held. */
const readConversation =
  (client: QueryClient, id: string, call?: string) =>
  async ({ signal }: { signal: AbortSignal }) => {
    const key = conversationKey(id, call);
    const held = client.getQueryData<HeldConversation>(key);
    const query = `after=${held?.seq ?? 0}${call ? `&call=${enc(call)}` : ''}`;
    const answer = await api<ConversationResponse>(`${conversationPath(id)}?${query}`, { signal });
    return mergeConversation(client.getQueryData<HeldConversation>(key), answer);
  };

const KEEP = { staleTime: 0, gcTime: 120_000, retry: 1 } as const;

/** A session's conversation (or, with `call`, a subagent's), kept up to date while shown. */
export function useConversation(
  id: string | null,
  { busy, call, enabled = true }: { busy: boolean; call?: string; enabled?: boolean },
) {
  const client = useQueryClient();
  return useQuery({
    queryKey: conversationKey(id ?? '', call),
    enabled: id !== null && enabled,
    queryFn: readConversation(client, id ?? '', call),
    refetchInterval: busy ? BUSY_MS : QUIET_MS,
    ...KEEP,
  });
}

/**
 * Asks for a session's conversation now, while its view's code is still on its way (the session
 * page's Show): the view finds the answer, or the request under way, when it is drawn.
 */
export const askConversation = (client: QueryClient, id: string) =>
  client.prefetchQuery({
    queryKey: conversationKey(id),
    queryFn: readConversation(client, id),
    ...KEEP,
  });

/** Reads the page of items before those held, and adds it. */
export async function readOlder(client: QueryClient, id: string): Promise<void> {
  const key = conversationKey(id);
  const held = client.getQueryData<HeldConversation>(key);
  if (!held || held.from === null) return;
  const older = await api<ConversationResponse>(`${conversationPath(id)}?before=${held.from}`);
  client.setQueryData<HeldConversation>(key, (now) =>
    now && now.from === held.from ? addOlder(now, older) : now,
  );
}

/** Asks the conversation again now (a message ended, a prompt went). */
export const rereadConversation = (client: QueryClient, id: string) =>
  client.invalidateQueries({ queryKey: conversationKey(id), exact: true });

/** The address of an image a line of the transcript holds (a prompt's, or a result's). */
export const conversationImageUrl = (id: string, at: number, n: number, call?: string | null) =>
  `${conversationPath(id)}/image?at=${at}&n=${n}${call ? `&call=${enc(call)}` : ''}`;

/** What the session does now, from its event stream: open while `on`. */
export function useChatLive(id: string | null, on = true): ChatLiveState | null {
  const [state, setState] = useState<ChatLiveState | null>(null);
  useEffect(() => {
    if (!id || !on) return;
    const source = new EventSource(`/api/sessions/${enc(id)}/chat/events`);
    const onLive = (event: MessageEvent) => {
      try {
        setState(JSON.parse(String(event.data)) as ChatLiveState);
      } catch {
        // a broken event: the next one says it all again
      }
    };
    source.addEventListener('live', onLive);
    return () => {
      source.removeEventListener('live', onLive);
      source.close();
    };
  }, [id, on]);
  return state?.sessionId === id ? state : null;
}

/** Every request held for the owner now (To do, the Activity panel, the rows). */
export const chatRequestsQuery = {
  queryKey: ['chat-requests'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<{ requests: ChatRequest[] }>('/api/chat/requests', { signal }),
};

export function useChatRequests(enabled = true) {
  return useQuery({ ...chatRequestsQuery, enabled, staleTime: 0 });
}

// ------------------------------------------------------------------ writes

export const sendPrompt = (hostedId: string, text: string) =>
  hostedApi<ChatPromptResponse>(`/${enc(hostedId)}/chat/prompt`, {
    method: 'POST',
    body: jsonBody({ text }),
  });

export const interruptSession = (hostedId: string) =>
  hostedApi<{ ok: true }>(`/${enc(hostedId)}/chat/stop`, { method: 'POST' });

export const readDraft = (hostedId: string) =>
  hostedApi<ChatDraftResponse>(`/${enc(hostedId)}/chat/draft`);

/** What the terminal's own input box holds, taken out of it (it is empty after). */
export const takeDraft = (hostedId: string) =>
  hostedApi<ChatDraftTakeResponse>(`/${enc(hostedId)}/chat/draft/take`, { method: 'POST' });

export const answerRequest = (requestId: string, answer: ChatAnswer) =>
  hostedApi<ChatAnswerResponse>(`/chat/requests/${enc(requestId)}`, {
    method: 'POST',
    body: jsonBody({ answer }),
  });

/** Not this prompt: it waits for a person, whatever the setting. */
export const keepRequest = (requestId: string) =>
  hostedApi<{ kept: boolean }>(`/chat/requests/${enc(requestId)}/keep`, { method: 'POST' });

/**
 * A hosted session's own switch, "Accept prompts by itself", saying where in the page it was asked
 * for and whether a program drives the browser: the server keeps who switched it.
 */
export function setAutoAccept(hostedId: string, on: boolean, via: AutoAcceptVia | null = null) {
  const headers: Record<string, string> = {};
  if (via) headers['X-Vitrine-Via'] = via;
  if (navigator.webdriver) headers['X-Vitrine-Automated'] = '1';
  return hostedApi<{ autoAccept: HostedAutoAccept | null }>(`/${enc(hostedId)}/auto-accept`, {
    method: 'PUT',
    body: jsonBody({ on }),
    headers,
  });
}
