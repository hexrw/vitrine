// The owner's answers to sessions' questions (src/shared/types.ts, answers): give one, change,
// send or withdraw one that waits, and a session's answers not delivered yet. The routes are the
// terminal bridge's, so they carry the terminal token (hostedApi).
import type {
  AnswerChangeInput,
  AnswerResponse,
  AnswersResponse,
  AnswerVia,
  DialogAnswerInput,
  DialogAnswerResponse,
  DialogResponse,
  GivenAnswersResponse,
} from '@shared/types';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { jsonBody } from './client';
import { hostedApi } from './hosted';

export const ANSWERS_KEY = ['answers'] as const;

/**
 * A session's answers not delivered yet, and how it can be answered; every session's without one.
 * A session's is kept under its 'session' key, so the change events that name the session
 * refresh it (lib/live.ts) as they do its page.
 */
export const answersQuery = (session?: string | null) =>
  queryOptions({
    queryKey: session ? ['session', session, ...ANSWERS_KEY] : [...ANSWERS_KEY],
    queryFn: ({ signal }) =>
      hostedApi<AnswersResponse>(
        `/answers${session ? `?session=${encodeURIComponent(session)}` : ''}`,
        { signal },
      ),
  });

/** What an answer touches: the lists, the board's counts, the sessions' pages and rows. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['todo', 'board', 'session', 'record-versions', 'hosted-sessions', ...ANSWERS_KEY].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
}

const path = (question: string) => `/answers/${encodeURIComponent(question)}`;

/** Answers an open question: now (typed into the session) or with the next prompt. */
export function useGiveAnswer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { question: string; text: string; via: AnswerVia }) =>
      hostedApi<AnswerResponse>('/answers', { method: 'POST', body: jsonBody(input) }),
    onSettled: refresh,
  });
}

/** What the owner answered a session, newest first; refreshed with the session. */
export const givenQuery = (session: string) =>
  queryOptions({
    queryKey: ['session', session, ...ANSWERS_KEY, 'given'],
    queryFn: ({ signal }) =>
      hostedApi<GivenAnswersResponse>(`/answers/given?session=${encodeURIComponent(session)}`, {
        signal,
      }),
  });

/** Changes an answer the session has heard, and tells it (GivenAnswer.id; one `id` per press). */
export function useChangeAnswer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ question, ...input }: AnswerChangeInput & { question: string }) =>
      hostedApi<AnswerResponse>(`${path(question)}/change`, {
        method: 'POST',
        body: jsonBody(input),
      }),
    onSettled: refresh,
  });
}

/** Changes the text of an answer that waits. */
export function useEditAnswer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ question, text }: { question: string; text: string }) =>
      hostedApi<AnswerResponse>(path(question), { method: 'PATCH', body: jsonBody({ text }) }),
    onSettled: refresh,
  });
}

/** Sends an answer that waits now, waking its session when asleep. */
export function useSendAnswer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (question: string) =>
      hostedApi<AnswerResponse>(`${path(question)}/send`, { method: 'POST' }),
    onSettled: refresh,
  });
}

/** Withdraws an answer that waits: the question is open again. Also the toast's Undo. */
export function useWithdrawAnswer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (question: string) =>
      hostedApi<AnswerResponse>(path(question), { method: 'DELETE' }),
    onSettled: refresh,
  });
}

/** The question dialog a hosted session shows now, read from its screen; refreshed with the session. */
export const dialogQuery = (session: string) =>
  queryOptions({
    queryKey: ['session', session, 'dialog'],
    queryFn: ({ signal }) =>
      hostedApi<DialogResponse>(`/dialogs/${encodeURIComponent(session)}`, { signal }),
  });

/** Answers Claude Code's own question dialog on a hosted session's screen. */
export function useAnswerDialog() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ session, ...input }: DialogAnswerInput & { session: string }) =>
      hostedApi<DialogAnswerResponse>(`/dialogs/${encodeURIComponent(session)}`, {
        method: 'POST',
        body: jsonBody(input),
      }),
    onSettled: refresh,
  });
}
