// Continue in Vitrine (docs/sessions.md, "Running elsewhere"): starts an ended session again as a
// hosted one, through New session's own create call, and opens it. The one function behind the
// button in the chat's box area and on the session's page, the page's and the card's menus and
// the palette. What it runs in and its start options are the defaults New session starts with.
import type { LiveWhere, Session } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { hostedSessionsQuery, useCreateHosted } from '@/api/hosted';
import { boardQuery, projectsQuery } from '@/api/queries';
import { useColdRule } from '@/features/chat/cold-confirm';
import { CAN } from '@/lib/glossary-terminal';
import { hostedFor } from '@/lib/hosted';
import { titleText } from '@/lib/names';
import { trustByDefault } from '@/lib/new-session';
import { continueCost, type SessionCan, sessionCan } from '@/lib/session-can';

/** The sessions being started, by Claude session id: a second press starts nothing. */
const starting = new Set<string>();

/**
 * What can be done with a Claude session, and what continuing it here costs. `can` is null until
 * the hosted sessions are read (nothing is said of it before), or with no session.
 */
export function useSessionCan(
  session: Session | null,
  liveWhere: LiveWhere | null = null,
): { can: SessionCan | null; cost: string | null } {
  const list = useQuery({ ...hostedSessionsQuery, retry: false, enabled: session !== null });
  const host = useQuery({
    ...boardQuery,
    select: (b) => b.host,
    enabled: session !== null,
  }).data;
  const rule = useColdRule();
  if (!session || (!list.data && !list.isError)) return { can: null, cost: null };
  const can = sessionCan({
    hosted: list.data ? (hostedFor(list.data.sessions, session.id) ?? null) : null,
    session,
    liveWhere,
    host: host ?? null,
    daemon: list.data?.daemon ?? false,
    off: !list.data,
  });
  return { can, cost: can.continueHere ? continueCost(session.cache, rule) : null };
}

export function useContinueHere(): { pending: boolean; run: (session: Session) => void } {
  const create = useCreateHosted();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  /** New session's Resume tab with this session chosen: its folder and options are chosen there. */
  const choose = (session: Session) =>
    void navigate({
      to: '/sessions/{-$id}',
      params: { id: undefined },
      search: {
        new: true,
        resume: session.id,
        title: titleText(session),
        ...(session.cwd ? { folder: session.cwd } : {}),
        ...(session.projectId ? { project: session.projectId } : {}),
      },
    });

  const start = async (session: Session, cwd: string) => {
    starting.add(session.id);
    setPending(true);
    const id = toast.loading(CAN.continuing);
    try {
      // The folder trust answer New session's Resume would be ticked with.
      const [projects, board] = await Promise.all([
        client.ensureQueryData(projectsQuery).catch(() => null),
        client.ensureQueryData(boardQuery).catch(() => null),
      ]);
      const made = await create.mutateAsync({
        cwd,
        resume: session.id,
        title: titleText(session),
        trust: trustByDefault(cwd, projects?.projects ?? [], board?.host ?? null),
      });
      toast.dismiss(id);
      void navigate({ to: '/sessions/{-$id}', params: { id: made.id } });
    } catch (error) {
      // Refused (its folder is gone, it runs again elsewhere, say): the server's own words.
      toast.error(CAN.continueFailed, {
        id,
        description: error instanceof Error ? error.message : String(error),
        action: { label: CAN.chooseHow, onClick: () => choose(session) },
      });
    } finally {
      starting.delete(session.id);
      setPending(false);
    }
  };

  return {
    pending,
    run: (session) => {
      if (!session.cwd || starting.has(session.id)) return;
      void start(session, session.cwd);
    },
  };
}
