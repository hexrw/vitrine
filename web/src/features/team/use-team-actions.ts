// What the owner does with teams, one function for every place that offers it: the list's menus and
// headings, a dropped row, the open session's bar, the team's page, the palette. Each says what
// happened, with Undo where it takes something away.
import type { HostedSession, TeamBrief } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { useTeamWrites } from '@/api/teams';
import { toastFailure } from '@/features/errors/toast-failure';
import { TEAM } from '@/lib/glossary-team';
import { hostedTitle, shortName, UNDO_TOAST_MS } from '@/lib/hosted';
import { type WasIn, wereIn } from '@/lib/team';

type Named = Pick<TeamBrief, 'id' | 'name'>;

/** A toast that stands long enough to reach its Undo. */
const withUndo = (onClick: () => void) => ({
  duration: UNDO_TOAST_MS,
  action: { label: TEAM.undo, onClick },
});

export function useTeamActions() {
  const navigate = useNavigate();
  const teams = useQuery(hostedSessionsQuery).data?.teams ?? [];
  const { edit, members, end } = useTeamWrites();

  // By promise, so what follows is said also once the menu or the row that asked is gone.
  const then = (write: Promise<unknown>, done?: () => void) =>
    void write.then(done, (error) => toastFailure(TEAM.failed, error));

  const open = (id: string) => void navigate({ to: '/team/$id', params: { id } });

  /** Puts sessions back where they were: into their team, led as before, or out of `from`. */
  const putBack = async (was: readonly WasIn[], from: string | null) => {
    for (const { team, sessions, lead } of was) {
      if (team) await members.mutateAsync({ id: team, add: sessions, ...(lead ? { lead } : {}) });
      else if (from) await members.mutateAsync({ id: from, remove: sessions });
    }
  };

  const bringBack = (team: Named) =>
    then(edit.mutateAsync({ id: team.id, dissolved: false }), () =>
      toast.success(TEAM.back(team.name)),
    );

  return {
    open,
    /** Puts them in; one from another team leaves it. */
    add: (sessions: readonly HostedSession[], team: Named) => {
      const moved = sessions.filter((s) => s.team?.id !== team.id);
      if (moved.length === 0) return;
      const was = wereIn(moved);
      then(members.mutateAsync({ id: team.id, add: moved.map((s) => s.id) }), () =>
        toast.success(
          TEAM.added(moved.length, team.name),
          withUndo(() => then(putBack(was, team.id))),
        ),
      );
    },
    /** Takes each out of the team it is in. */
    takeOut: (sessions: readonly HostedSession[]) => {
      const mine = sessions.filter((s) => s.team);
      const was = wereIn(mine);
      if (mine.length === 0) return;
      const one = was.length === 1 ? teams.find((t) => t.id === was[0]?.team) : undefined;
      const out = async () => {
        for (const { team, sessions: ids } of was) {
          if (team) await members.mutateAsync({ id: team, remove: ids });
        }
      };
      then(out(), () =>
        toast.success(
          one ? TEAM.takenOut(mine.length, one.name) : TEAM.takenOutMany(mine.length),
          withUndo(() => then(putBack(was, null))),
        ),
      );
    },
    makeLead: (session: HostedSession) => {
      const team = teams.find((t) => t.id === session.team?.id);
      if (!team) return;
      then(members.mutateAsync({ id: team.id, lead: session.id }), () =>
        toast.success(TEAM.nowLeads(shortName(hostedTitle(session)), team.name)),
      );
    },
    rename: (id: string, name: string) => then(edit.mutateAsync({ id, name })),
    /** Null: no goal. */
    setGoal: (id: string, goal: string | null) => then(edit.mutateAsync({ id, goal })),
    /** Its sessions stay as they are; Undo brings it back with who was in it. */
    end: (team: Named) =>
      then(end.mutateAsync(team.id), () =>
        toast.success(
          TEAM.ended(team.name),
          withUndo(() => bringBack(team)),
        ),
      ),
    bringBack,
  };
}

export type TeamActions = ReturnType<typeof useTeamActions>;
