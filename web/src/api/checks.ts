// The owner's word on a session's checks: "Looks right" or "Not right" (with a note), saved as
// what the owner did (a human record, written by the owner); and their answer to a check the
// session reports they did, written on that report. The session hears both at its next prompt.
// Loaded with the session page.
import type { OwnerWord, RecordResponse, WorkRecordInput } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';

export interface Verdict {
  right: boolean;
  /** What is not right, in the owner's words. */
  note?: string;
  /** The check it is about: the newest passing one. */
  relatesTo: string | null;
  /** The session asked for it: it left a line for the owner to check. */
  asked: boolean;
}

/** The record a verdict is saved as. */
export function verdictInput({ right, note, relatesTo, asked }: Verdict): WorkRecordInput {
  const words = note?.trim();
  return {
    kind: 'human',
    text: right ? 'Looks right' : words ? `Not right: ${words}` : 'Not right',
    category: right ? 'checked' : 'rejected',
    asked,
    relatesTo,
  };
}

/** Reads the session and the board again once the owner's word is saved. */
function useSaid(sessionId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [['session', sessionId], ['board']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

export function useVerdict(sessionId: string) {
  const onSuccess = useSaid(sessionId);
  return useMutation({
    mutationFn: (verdict: Verdict) =>
      api<RecordResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/records`, {
        method: 'POST',
        body: jsonBody(verdictInput(verdict)),
      }),
    onSuccess,
  });
}

/** Confirm, or "That is not what I said", on a check the session reports the owner did. */
export function useReportAnswer(sessionId: string) {
  const onSuccess = useSaid(sessionId);
  return useMutation({
    mutationFn: ({ id, word }: { id: string; word: OwnerWord }) =>
      api<RecordResponse>(`/api/records/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: jsonBody({ ownerWord: word }),
      }),
    onSuccess,
  });
}
