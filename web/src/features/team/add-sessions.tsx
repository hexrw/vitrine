// Add sessions…, from a team's page (docs/teams.md): the sessions not in it, to tick, those in no
// team first. One in another team says which: ticked, it leaves it. No more can be ticked than the
// team still takes (the setting teamMembersMax).
import type { HostedSession, TeamBrief, TeamResponse } from '@shared/types';
import { useId, useState } from 'react';
import { IconMark } from '@/components/icon-mark';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cardTint } from '@/features/terminal/session-card';
import { useReturnFocus } from '@/hooks/use-return-focus';
import { TEAM_PAGE } from '@/lib/glossary-team';
import { hostedTitle } from '@/lib/hosted';
import { sessionMark } from '@/lib/session-tint';
import { addable, roomIn } from '@/lib/team-page';
import { projectLabel } from '@/lib/terminal-list';

export function AddSessions({
  data,
  sessions,
  teams,
  onAdd,
  onClose,
}: {
  data: TeamResponse;
  sessions: readonly HostedSession[];
  teams: readonly TeamBrief[];
  onAdd: (chosen: HostedSession[]) => void;
  onClose: () => void;
}) {
  const id = useId();
  const focusBack = useReturnFocus();
  const [typed, setTyped] = useState('');
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const all = addable(sessions, data.team.id, '');
  const found = addable(sessions, data.team.id, typed);
  // One that joined it, or was archived, while the dialog stood open no longer counts.
  const chosen = all.filter((s) => ticked.includes(s.id));
  const room = roomIn(data);
  const full = chosen.length >= room;
  const placeOf = (s: HostedSession) => {
    const team = teams.find((t) => t.id === s.team?.id);
    return team ? TEAM_PAGE.inTeam(team.name) : projectLabel(s);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-team-add-sessions="" className="sm:max-w-lg" onCloseAutoFocus={focusBack}>
        <DialogHeader>
          <DialogTitle className="break-words">{TEAM_PAGE.addTitle(data.team.name)}</DialogTitle>
          <DialogDescription>{TEAM_PAGE.addAbout}</DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (chosen.length === 0) return;
            onAdd(chosen);
            onClose();
          }}
        >
          <Input
            type="search"
            value={typed}
            autoComplete="off"
            aria-label={TEAM_PAGE.addFind}
            placeholder={TEAM_PAGE.addFind}
            onChange={(event) => setTyped(event.target.value)}
          />
          {found.length === 0 ? (
            <p className="px-1 py-3 text-muted-foreground text-sm">
              {all.length === 0 ? TEAM_PAGE.addNone : TEAM_PAGE.addNoMatch}
            </p>
          ) : (
            <ul className="-mx-2 max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain">
              {found.map((s) => {
                const on = ticked.includes(s.id);
                return (
                  <li
                    key={s.id}
                    data-addable={s.id}
                    className="flex min-h-9 items-center gap-3 rounded-sm px-2 has-[:focus-visible]:bg-fill hover:bg-fill pointer-coarse:min-h-11"
                  >
                    <Checkbox
                      id={`${id}-${s.id}`}
                      checked={on}
                      disabled={!on && full}
                      onCheckedChange={(next) =>
                        setTicked(
                          next === true ? [...ticked, s.id] : ticked.filter((x) => x !== s.id),
                        )
                      }
                    />
                    <label
                      htmlFor={`${id}-${s.id}`}
                      className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-sm"
                    >
                      <span
                        data-session-icon=""
                        style={cardTint(sessionMark(s, hostedTitle(s)))}
                        className="grid shrink-0 place-items-center text-(--session-tint)"
                      >
                        <IconMark
                          {...sessionMark(s, hostedTitle(s))}
                          size="line"
                          className="size-(--session-icon)"
                        />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{hostedTitle(s)}</span>
                      <span className="max-w-[40%] shrink-0 truncate text-muted-foreground text-xs">
                        {placeOf(s)}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {full && all.length > 0 && (
            <p role="status" className="text-muted-foreground text-xs">
              {TEAM_PAGE.addFull(data.most)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {TEAM_PAGE.cancel}
            </Button>
            <Button type="submit" disabled={chosen.length === 0}>
              {TEAM_PAGE.addChosen(chosen.length)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
