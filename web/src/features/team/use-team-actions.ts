// What the owner does with teams, one function for every place that offers it: the list's menus and
// headings, a dropped row, the open session's bar, the team's page, the palette. Each says what
// happened, with Undo where it takes something away.
import type { HostedSession, TeamBrief, TeamLimits } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { hostedSessionsQuery } from '@/api/hosted';
import { useTeamWrites } from '@/api/teams';
import { toastFailure } from '@/features/errors/toast-failure';
import { TEAM, TEAM_COST } from '@/lib/glossary-team';
import { hostedTitle, shortName, UNDO_TOAST_MS } from '@/lib/hosted';
import { type WasIn, wereIn } from '@/lib/team';
import type { SendTo } from '@/lib/team-messages';
import { askTeam } from './team-store';

type Named = Pick<TeamBrief, 'id' | 'name'>;

/** A toast that stands long enough to reach its Undo. */
const withUndo = (onClick: () => void) => ({
  duration: UNDO_TOAST_MS,
  action: { label: TEAM.undo, onClick },
});

/** Does it for each, whatever became of the others; then throws the first refusal, if any. */
async function eachOf<T>(all: readonly T[], write: (one: T) => Promise<unknown>): Promise<void> {
  const refused: unknown[] = [];
  for (const one of all) await write(one).catch((error) => refused.push(error));
  if (refused.length > 0) throw refused[0];
}

export function useTeamActions() {
  const navigate = useNavigate();
  const teams = useQuery(hostedSessionsQuery).data?.teams ?? [];
  const { edit, members, end, pause, goOn, limits } = useTeamWrites();

  // By promise, so what follows is said also once the menu or the row that asked is gone.
  const then = (write: Promise<unknown>, done?: () => void) =>
    void write.then(done, (error) => toastFailure(TEAM.failed, error));

  const open = (id: string) => void navigate({ to: '/team/$id', params: { id } });

  /** Puts sessions back where they were: into their team, led as before, or out of `from`. */
  const putBack = (was: readonly WasIn[], from: string | null) =>
    eachOf(was, async ({ team, sessions, lead }) => {
      if (team) {
        await members.mutateAsync({
          id: team,
          add: sessions,
          undo: true,
          ...(lead ? { lead } : {}),
        });
      } else if (from) await members.mutateAsync({ id: from, remove: sessions });
    });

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
      const was = wereIn(sessions.filter((s) => s.team));
      if (was.length === 0) return;
      const done: WasIn[] = [];
      const out = eachOf(was, async (from) => {
        if (!from.team) return;
        await members.mutateAsync({ id: from.team, remove: from.sessions });
        done.push(from);
      });
      // Those that went are said, with their Undo, also when another team refused.
      then(
        out.finally(() => {
          const n = done.reduce((sum, from) => sum + from.sessions.length, 0);
          if (n === 0) return;
          const one = done.length === 1 ? teams.find((t) => t.id === done[0]?.team) : undefined;
          toast.success(
            one ? TEAM.takenOut(n, one.name) : TEAM.takenOutMany(n),
            withUndo(() => then(putBack(done, null))),
          );
        }),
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
    /** The dialog that writes to it, begun with whom and whether it is a task. */
    message: (id: string, to: SendTo, task = false) =>
      askTeam({ kind: 'message', team: id, to, task }),
    /** Nothing starts by itself in it from now on; its page and its heading say so. */
    pause: (id: string) => then(pause.mutateAsync({ id })),
    /** The same, and Esc to the `working` that are at work. */
    interrupt: (id: string, working: number) =>
      then(pause.mutateAsync({ id, interrupt: true }), () =>
        toast.success(TEAM.interrupted(working)),
      ),
    goOn: (id: string) => then(goOn.mutateAsync(id)),
    setLimits: (id: string, change: TeamLimits) =>
      void limits.mutateAsync({ id, ...change }).then(
        () => toast.success(TEAM_COST.saved, { id: 'team-limits' }),
        (error) => toastFailure(TEAM_COST.failed, error, { id: 'team-limits' }),
      ),
  };
}

export type TeamActions = ReturnType<typeof useTeamActions>;
