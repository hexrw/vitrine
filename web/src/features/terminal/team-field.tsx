// New session's Team row (docs/teams.md): none, one of the teams, or a new one named under the row,
// which the session then leads. It opens on the team the dialog was opened from (a team's + or its
// page). The simple mode makes no teams: there it shows for such a session only.
import type { HostedSessionCreate, TeamBrief } from '@shared/types';
import { type RefObject, useId, useRef, useState } from 'react';
import { IconMark } from '@/components/icon-mark';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMode } from '@/hooks/use-mode';
import { TEAM } from '@/lib/glossary-team';
import { partShows } from '@/lib/modes';
import { inOrder, NAME_MAX, teamMark } from '@/lib/team';
import { ROW_VALUE, RowName, TEXT_FIELD } from './dialog-parts';
import { Arrow, ROW_LIST, ROW_SELECT, TOUCH } from './start-options-part';

const NONE = 'none';
const NEW = 'new';
/** A team's own value, which is never one of the two above. */
const teamValue = (id: string) => `t:${id}`;

export interface TeamChoice {
  /** The teams there are, in the owner's order; null while teams are off. */
  teams: readonly TeamBrief[] | null;
  shows: boolean;
  value: string;
  choose: (value: string) => void;
  name: string;
  setName: (name: string) => void;
  field: RefObject<HTMLInputElement | null>;
  /** A new team without a name yet: its field takes the focus instead of the start going on. */
  asks: () => boolean;
  request: () => Pick<HostedSessionCreate, 'team'>;
}

export function useTeamChoice(
  teams: readonly TeamBrief[] | undefined,
  seed: string | null | undefined,
): TeamChoice {
  const arranges = partShows('teamArrange', useMode().ctx);
  const [chosen, choose] = useState(seed ? teamValue(seed) : NONE);
  const [name, setName] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // One that ended since is none.
  const team = teams?.find((t) => teamValue(t.id) === chosen);
  const value = team || chosen === NEW ? chosen : NONE;
  const shows = teams !== undefined && (arranges || (Boolean(seed) && teams.length > 0));
  const makes = shows && value === NEW;
  return {
    teams: teams ? inOrder(teams) : null,
    shows,
    value,
    choose,
    name,
    setName,
    field,
    asks: () => {
      if (!makes || name.trim()) return false;
      field.current?.focus();
      return true;
    },
    request: () => {
      if (makes) return { team: { name: name.trim() } };
      return shows && team ? { team: { id: team.id } } : {};
    },
  };
}

export function TeamFact({ choice }: { choice: TeamChoice }) {
  const id = useId();
  const { teams, value } = choice;
  // Chosen from the list, the new team's name is what comes next; the list, closing, leaves it be.
  const toName = useRef(false);
  if (!choice.shows || !teams) return null;
  const team = teams.find((t) => teamValue(t.id) === value);
  return (
    <div className="min-w-0">
      <Select
        value={value}
        onValueChange={(next) => {
          choice.choose(next);
          toName.current = next === NEW;
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={TEAM.team}
          title={TEAM.teamAbout}
          data-start-team=""
          className={ROW_SELECT}
        >
          <RowName>{TEAM.team}</RowName>
          <span className={ROW_VALUE}>
            {team && <IconMark {...teamMark(team)} size="line" />}
            <span className="min-w-0 truncate">
              <SelectValue>{team?.name ?? (value === NEW ? TEAM.newTeam : TEAM.none)}</SelectValue>
            </span>
          </span>
          <Arrow />
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="end"
          className={ROW_LIST}
          onCloseAutoFocus={(event) => {
            if (!toName.current) return;
            toName.current = false;
            event.preventDefault();
            choice.field.current?.focus();
          }}
        >
          <SelectItem value={NONE} className={TOUCH}>
            {TEAM.none}
          </SelectItem>
          {teams.map((t) => (
            <SelectItem key={t.id} value={teamValue(t.id)} className={TOUCH}>
              {t.name}
            </SelectItem>
          ))}
          <SelectItem value={NEW} className={TOUCH}>
            {TEAM.newTeam}
          </SelectItem>
        </SelectContent>
      </Select>
      {value === NEW && (
        <div className="grid gap-1.5 px-(--group-pad) pb-2.5">
          <Input
            ref={choice.field}
            aria-label={TEAM.newName}
            aria-describedby={`${id}-leads`}
            placeholder={TEAM.newName}
            autoComplete="off"
            maxLength={NAME_MAX}
            value={choice.name}
            onChange={(event) => choice.setName(event.target.value)}
            className={TEXT_FIELD}
          />
          <p id={`${id}-leads`} className="text-muted-foreground text-xs">
            {TEAM.newLeads}
          </p>
        </div>
      )}
    </div>
  );
}
