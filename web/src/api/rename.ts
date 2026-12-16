// Rename from a session's page (PUT /api/sessions/:id/title, src/daemon/rename.ts): the name shows
// on the page and the board at once, then what the server answers; the Sessions list asks again.
import { cleanTitle } from '@shared/session-title';
import type { BoardResponse, SessionResponse, SessionTitleResponse } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { HOSTED_KEY } from './hosted';
import { boardQuery, sessionQuery } from './queries';

export function useRenameSession(id: string) {
  const client = useQueryClient();
  const session = sessionQuery(id).queryKey;
  const board = boardQuery.queryKey;
  return useMutation({
    mutationFn: (title: string | null) =>
      api<SessionTitleResponse>(`/api/sessions/${encodeURIComponent(id)}/title`, {
        method: 'PUT',
        body: jsonBody({ title }),
      }),
    onMutate: async (title) => {
      await Promise.all([
        client.cancelQueries({ queryKey: session }),
        client.cancelQueries({ queryKey: board }),
      ]);
      const before = {
        session: client.getQueryData<SessionResponse>(session),
        board: client.getQueryData<BoardResponse>(board),
      };
      const givenTitle = cleanTitle(title);
      if (before.session) {
        client.setQueryData<SessionResponse>(session, {
          ...before.session,
          session: { ...before.session.session, givenTitle },
        });
      }
      if (before.board) {
        client.setQueryData<BoardResponse>(board, {
          ...before.board,
          sessions: before.board.sessions.map((s) => (s.id === id ? { ...s, givenTitle } : s)),
        });
      }
      return before;
    },
    onError: (_error, _title, before) => {
      if (before?.session) client.setQueryData(session, before.session);
      if (before?.board) client.setQueryData(board, before.board);
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: session }),
        client.invalidateQueries({ queryKey: board }),
        client.invalidateQueries({ queryKey: HOSTED_KEY }),
      ]),
  });
}
