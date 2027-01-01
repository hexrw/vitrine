// The owner's comments on a session's changes (docs/reviews.md): what is written and what was sent,
// and the writes. Every answer is the whole of it, which the page then shows. Sending types into the
// session, so it goes over the terminal bridge, with its token.
import type { DiffResponse, ReviewCommentRequest, ReviewResponse } from '@shared/types';
import { queryOptions, useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { bridgeApi, HOSTED_KEY } from './hosted';

const path = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/review`;
const fullKey = (sessionId: string) => ['review', sessionId] as const;
const briefKey = (sessionId: string) => ['review-brief', sessionId] as const;

/** With what became of each comment's lines, which asks git: for the open Changes alone. */
export const reviewQuery = (sessionId: string) =>
  queryOptions({
    queryKey: fullKey(sessionId),
    queryFn: ({ signal }) => api<ReviewResponse>(path(sessionId), { signal }),
  });

/** The same without that, for a line that says how many are not sent. */
export const reviewBriefQuery = (sessionId: string) =>
  queryOptions({
    queryKey: briefKey(sessionId),
    queryFn: ({ signal }) => api<ReviewResponse>(`${path(sessionId)}?brief=1`, { signal }),
  });

/** What changed since a review was written; asked again as the session goes on. */
export const diffSinceQuery = (sessionId: string, review: string) =>
  queryOptions({
    queryKey: ['review-diff', sessionId, review],
    queryFn: ({ signal }) =>
      api<DiffResponse>(
        `/api/sessions/${encodeURIComponent(sessionId)}/diff?since=${encodeURIComponent(review)}`,
        { signal },
      ),
  });

/** The writes. Each settles with what the review is now, the failed ones too: it is asked again. */
export function useReviewWrites(sessionId: string) {
  const client = useQueryClient();
  const answered = {
    onSuccess: (data: ReviewResponse) => {
      // An answer asked for before the write may not put the page back.
      void client.cancelQueries({ queryKey: fullKey(sessionId) });
      void client.cancelQueries({ queryKey: briefKey(sessionId) });
      client.setQueryData(fullKey(sessionId), data);
      client.setQueryData(briefKey(sessionId), data);
    },
    onError: () => client.invalidateQueries({ queryKey: fullKey(sessionId) }),
  };
  const comment = (id: string) => `${path(sessionId)}/comments/${encodeURIComponent(id)}`;

  const addKey = ['review-add', sessionId];
  const add = useMutation({
    mutationKey: addKey,
    mutationFn: (body: ReviewCommentRequest) =>
      api<ReviewResponse>(`${path(sessionId)}/comments`, { method: 'POST', body: jsonBody(body) }),
    ...answered,
  });
  const edit = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      api<ReviewResponse>(comment(id), { method: 'PATCH', body: jsonBody({ text }) }),
    ...answered,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<ReviewResponse>(comment(id), { method: 'DELETE' }),
    ...answered,
  });
  const send = useMutation({
    mutationFn: ({ hostedId, review }: { hostedId: string; review: string }) =>
      bridgeApi<ReviewResponse>(
        `/api/hosted-sessions/${encodeURIComponent(hostedId)}/review/send`,
        {
          method: 'POST',
          body: jsonBody({ review }),
        },
      ),
    ...answered,
    onSettled: () => client.invalidateQueries({ queryKey: HOSTED_KEY }),
  });
  /** A comment is on its way, this composer's or one before it. */
  const adding = useIsMutating({ mutationKey: addKey }) > 0;
  return { add, adding, edit, remove, send };
}
