import { lazy, Suspense } from 'react';
import { loadTeamDialogs, useTeamAsk } from './team-store';

const TeamDialogs = lazy(() => loadTeamDialogs().then((m) => ({ default: m.TeamDialogs })));

/** New team… and Add to a team?, loaded the first time something opens one. */
export function TeamHost() {
  const { ask } = useTeamAsk();
  if (!ask) return null;
  return (
    <Suspense fallback={null}>
      <TeamDialogs />
    </Suspense>
  );
}
