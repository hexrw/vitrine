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
  ChatAttachment,
  ChatDraftResponse,
  ChatDraftTakeResponse,
  ChatHooksInstallResponse,
  ChatHooksResponse,
  ChatLiveState,
  ChatPromptRequest,
  ChatPromptResponse,
  ChatRequest,
  ChatScreenResponse,
  ChatWithdrawResponse,
  ConversationFindResponse,
  ConversationResponse,
  HostedAutoAccept,
  ScreenDialog,
} from '@shared/types';
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { addOlder, type HeldConversation, mergeConversation } from '@/lib/conversation';
import { stayHidden } from '@/lib/reconnect';
import { wordsBody } from '@/lib/words-body';
import { api, jsonBody } from './client';
import { eventStream } from './event-stream';
import { hostedApi } from './hosted';
import { holdStream } from './page-shown';
import { uploadFetch } from './upload';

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
 * page's Conversation): the view finds the answer, or the request under way, when it is drawn.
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

/** Where words are in the conversation, read back from the end, or on from `before`. */
export const findInConversation = (id: string, q: string, before: number | null) =>
  api<ConversationFindResponse>(
    `${conversationPath(id)}/find?q=${enc(q)}${before === null ? '' : `&before=${before}`}`,
  );

/** The items before a byte position (the page that ends with a find's line), not kept. */
export const readAround = (id: string, end: number) =>
  api<ConversationResponse>(`${conversationPath(id)}?before=${end}`);

/**
 * A file attached in the prompt box, kept by the server for the prompt's @path; `signal` stops it,
 * `onPercent` hears the share sent.
 */
export const attachFile = (
  hostedId: string,
  file: File,
  signal: AbortSignal,
  onPercent: (percent: number) => void,
) =>
  hostedApi<ChatAttachment>(
    `/${enc(hostedId)}/chat/attachments`,
    { method: 'POST', body: file, signal, headers: { 'X-Vitrine-Name': enc(file.name) } },
    uploadFetch(onPercent),
  );

/** Taken out of the box before sending. */
export const dropAttachment = (hostedId: string, name: string) =>
  hostedApi<{ removed: boolean }>(`/${enc(hostedId)}/chat/attachments/${enc(name)}`, {
    method: 'DELETE',
  });

/** An attached image, for its thumbnail in the conversation. */
export const attachmentUrl = (hosted: string, name: string) =>
  `/api/chat/attachments/${enc(hosted)}/${enc(name)}`;

/** Asks the conversation again now (a message ended, a prompt went). */
export const rereadConversation = (client: QueryClient, id: string) =>
  client.invalidateQueries({ queryKey: conversationKey(id), exact: true });

/** The address of an image a line of the transcript holds (a prompt's, or a result's). */
export const conversationImageUrl = (id: string, at: number, n: number, call?: string | null) =>
  `${conversationPath(id)}/image?at=${at}&n=${n}${call ? `&call=${enc(call)}` : ''}`;

/**
 * What the session does now, from its event stream: open while `on`. `turn`: its turn runs, so a
 * hidden page keeps the stream for longer (lib/reconnect.ts, stayHidden).
 */
export function useChatLive(id: string | null, on = true, turn = false): ChatLiveState | null {
  const client = useQueryClient();
  const [state, setState] = useState<ChatLiveState | null>(null);
  const running = useRef(false);
  useEffect(() => {
    running.current = turn || (state?.sessionId === id && state?.working === true);
  });
  useEffect(() => {
    if (!id || !on) return;
    // Each open of the stream sends the state now, so nothing is missed after a gap.
    const stream = eventStream(`/api/sessions/${enc(id)}/chat/events`, 'live', {
      onEvent: (event) => {
        try {
          setState(JSON.parse(String(event.data)) as ChatLiveState);
        } catch {
          // a broken event: the next one says it all again
        }
      },
    });
    stream.open();
    // A hidden page lets it go and opens it again as it shows (page-shown.ts).
    const release = holdStream({
      close: () => stream.close(),
      open: () => stream.open(),
      refetch: () => void rereadConversation(client, id),
      hurry: () => stream.hurry(),
      hiddenFor: () => stayHidden({ turn: running.current }),
    });
    return () => {
      release();
      stream.close();
    };
  }, [id, on, client]);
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

/**
 * A prompt, with the press's one-time id: the server types it once per id. `now`: it interrupts
 * the turn that runs (Send now, a session through the Agent SDK).
 */
export const sendPrompt = (hostedId: string, text: string, sendId?: string, now = false) =>
  hostedApi<ChatPromptResponse>(`/${enc(hostedId)}/chat/prompt`, {
    method: 'POST',
    ...wordsBody({ text, sendId, ...(now ? { now } : {}) } satisfies ChatPromptRequest),
  });

/** A message that waits its turn, taken back (the Agent SDK); refused once Claude read it. */
export const withdrawQueued = (hostedId: string, uuid: string) =>
  hostedApi<ChatWithdrawResponse>(`/${enc(hostedId)}/chat/queued/${enc(uuid)}`, {
    method: 'DELETE',
  });

export const interruptSession = (hostedId: string) =>
  hostedApi<{ ok: true }>(`/${enc(hostedId)}/chat/stop`, { method: 'POST' });

export const readDraft = (hostedId: string) =>
  hostedApi<ChatDraftResponse>(`/${enc(hostedId)}/chat/draft`);

export const screenKey = (hostedId: string) => ['chat-screen', hostedId] as const;

/**
 * The screen of Claude Code's own the session's terminal shows (a slash command's panel, a
 * dialog), read while there may be one: Claude waits (every 1.5 s, to follow it), or a slash
 * command went from the box lately (every 0.5 s). Nothing is read otherwise, and an answer read
 * before this stretch of reading began is not used: it says nothing about the screen now.
 * Undefined while not read; null when the input box shows.
 */
export function useTerminalScreen(
  hostedId: string | null,
  { waiting, sentAt, now }: { waiting: boolean; sentAt: number | null; now: number },
): ScreenDialog | null | undefined {
  const fresh = sentAt !== null && now - sentAt < 8000;
  const enabled = hostedId !== null && (waiting || fresh);
  const [since, setSince] = useState<number | null>(null);
  if (enabled && since === null) setSince(Date.now());
  if (!enabled && since !== null) setSince(null);
  const query = useQuery({
    queryKey: screenKey(hostedId ?? ''),
    enabled,
    queryFn: ({ signal }) =>
      hostedApi<ChatScreenResponse>(`/${enc(hostedId ?? '')}/chat/screen`, { signal }),
    refetchInterval: fresh ? 500 : 1500,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  return since !== null && query.data && query.dataUpdatedAt >= since
    ? query.data.dialog
    : undefined;
}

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

/**
 * Whether the chat view's hooks reach this server (Claude Code's settings.json, read by the server
 * each time) and what it heard: read when a chat shows and again every 30 s, and by Settings.
 */
export const chatHooksQuery = queryOptions({
  queryKey: ['chat-hooks'] as const,
  queryFn: ({ signal }) => api<ChatHooksResponse>('/api/chat/hooks', { signal }),
  staleTime: 15_000,
  refetchInterval: 30_000,
});

/** Writes the chat view's hooks into Claude Code's settings.json (the bridge, the terminal token). */
export function useInstallChatHooks() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      hostedApi<ChatHooksInstallResponse>('/chat/hooks/install', { method: 'POST' }),
    onSuccess: (answer) => client.setQueryData(chatHooksQuery.queryKey, answer),
  });
}
