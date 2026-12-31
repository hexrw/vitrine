// The open session's team in its bar (docs/teams.md): a chip with the team's name, and "lead" when
// this session leads it, that lists who is in it with their state marks, a way to each, and the
// team's page. On a phone the same stands in the session's sheet. For a session in no team, nothing.
import type { HostedSession, TeamBrief } from '@shared/types';
import { Link, useNavigate } from '@tanstack/react-router';
import { Users } from 'lucide-react';
import { SheetEntries } from '@/components/sheet-menu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TEAM } from '@/lib/glossary-team';
import { hostedLook, hostedTitle } from '@/lib/hosted';
import type { MenuEntry } from '@/lib/row-menu';
import { blockedWords, chipWords, isLead, teamHead, teammates } from '@/lib/team';
import { stateOf } from '@/lib/terminal-list';
import { TeamIcon } from '../team/team-icon';
import { StateMark } from './state-mark';
import { TOUCH_ITEM } from './touch';

interface TeamProps {
  session: HostedSession;
  /** Every session here: its teammates are found among them. */
  sessions: readonly HostedSession[];
  /** Absent while teams are off. */
  teams: readonly TeamBrief[] | undefined;
}

/** "3 of 4 working, 1 blocked", over the teammates. */
function countWords(brief: TeamBrief, members: readonly HostedSession[]): string {
  const { working, shown, blocked } = teamHead(brief, members);
  return [TEAM.working(working, shown), blocked > 0 ? TEAM.blocked(blocked) : null]
    .filter((w) => w !== null)
    .join(', ');
}

export function TeamMark({ session, sessions, teams }: TeamProps) {
  const team = teammates(session, sessions, teams);
  if (!team) return null;
  const { brief, members } = team;
  const words = chipWords(team);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          data-team-mark={brief.id}
          aria-label={TEAM.menuFor(words)}
          title={brief.goal ? `${words}\n${brief.goal}` : words}
          className="min-w-0 shrink-0 px-2 text-muted-foreground pointer-coarse:h-11 max-sm:hidden"
        >
          <TeamIcon team={brief} />
          <span className="max-w-40 truncate @max-3xl/pane:hidden">{words}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60 max-w-80">
        <DropdownMenuLabel className="grid">
          <span className="truncate">{brief.name}</span>
          <span className="font-normal text-muted-foreground text-xs">
            {countWords(brief, members)}
          </span>
        </DropdownMenuLabel>
        {members.map((s) => (
          <DropdownMenuItem key={s.id} asChild className={TOUCH_ITEM}>
            <Link
              to="/sessions/{-$id}"
              params={{ id: s.id }}
              data-teammate={s.id}
              aria-current={s.id === session.id ? 'page' : undefined}
              title={blockedWords(s) ?? undefined}
              className="text-foreground no-underline aria-[current]:bg-fill"
            >
              <StateMark state={stateOf(s)} label={hostedLook(s).label} />
              <span className="min-w-0 flex-1 truncate">{hostedTitle(s)}</span>
              <span className="sr-only">{hostedLook(s).label}</span>
              {s.team?.word === 'blocked' && (
                <span className="shrink-0 font-medium text-xs">{TEAM.word.blocked}</span>
              )}
              {isLead(s) && (
                <span className="shrink-0 text-muted-foreground text-xs">{TEAM.lead}</span>
              )}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={TOUCH_ITEM}>
          <Link to="/team/$id" params={{ id: brief.id }} className="text-foreground no-underline">
            <Users aria-hidden="true" />
            {TEAM.open}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same in a phone's sheet for the session, whose bar has no room for the chip. */
export function TeamSheet({ session, sessions, teams }: TeamProps) {
  const navigate = useNavigate();
  const team = teammates(session, sessions, teams);
  if (!team) return null;
  const others = team.members.filter((s) => s.id !== session.id);
  const byId = new Map(others.map((s) => [s.id, s]));
  const entries: MenuEntry<'teammate' | 'openTeam'>[] = [
    ...others.map((s) => ({
      id: 'teammate' as const,
      arg: s.id,
      label: hostedTitle(s),
      group: 'open' as const,
      note: [isLead(s) ? TEAM.leadAbout : null, blockedWords(s) ?? hostedLook(s).label]
        .filter((w) => w !== null)
        .join(', '),
    })),
    { id: 'openTeam', label: TEAM.open, group: 'open' },
  ];
  return (
    <SheetEntries
      heading={TEAM.menuFor(chipWords(team))}
      entries={entries}
      icons={{ openTeam: Users }}
      mark={(entry) => {
        const s = entry.arg ? byId.get(entry.arg) : undefined;
        return s ? <StateMark state={stateOf(s)} /> : null;
      }}
      run={(id, arg) => {
        if (id === 'openTeam') void navigate({ to: '/team/$id', params: { id: team.brief.id } });
        else if (arg) void navigate({ to: '/sessions/{-$id}', params: { id: arg } });
      }}
    />
  );
}
