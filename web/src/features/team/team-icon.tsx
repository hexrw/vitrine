import type { TeamBrief } from '@shared/types';
import { Users } from 'lucide-react';
import { IconMark } from '@/components/icon-mark';
import { teamMark } from '@/lib/team';

/** A team's icon in a line of words: the one chosen for it, else the sign every team has. */
export function TeamIcon({ team }: { team: Pick<TeamBrief, 'id' | 'name' | 'icon'> }) {
  if (team.icon) return <IconMark {...teamMark(team)} size="line" />;
  return <Users aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />;
}
