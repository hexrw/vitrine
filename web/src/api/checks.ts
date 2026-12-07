// The owner's word on a session's checks: "Looks right" or "Not right" (with a note), saved as
// what the owner did (a human record, written by the owner). The session hears it at its next
// prompt. Loaded with the session page.
import type { RecordResponse, WorkRecordInput } from '@shared/types';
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

export function useVerdict(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (verdict: Verdict) =>
      api<RecordResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/records`, {
        method: 'POST',
        body: jsonBody(verdictInput(verdict)),
      }),
    onSuccess: () =>
      Promise.all(
        [['session', sessionId], ['board']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
