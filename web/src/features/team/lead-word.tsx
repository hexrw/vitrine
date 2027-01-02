// On the card of the session that leads its team: a word among its facts at the right (`CardFace`,
// `part`), on the Sessions list and on the team's page (docs/teams.md).
import type { ReactNode } from 'react';
import { TEAM } from '@/lib/glossary-team';

export function LeadWord(): ReactNode {
  return (
    <span data-team-lead="" title={TEAM.leadAbout}>
      {TEAM.lead}
    </span>
  );
}
