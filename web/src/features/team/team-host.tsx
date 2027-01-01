import { lazy, Suspense } from 'react';
import { loadMessageDialog, loadTeamDialogs, useTeamAsk } from './team-store';

const TeamDialogs = lazy(() => loadTeamDialogs().then((m) => ({ default: m.TeamDialogs })));
const MessageDialog = lazy(() => loadMessageDialog().then((m) => ({ default: m.MessageDialog })));

/** New team…, Add to a team? and Message…, each loaded the first time something opens it. */
export function TeamHost() {
  const { ask } = useTeamAsk();
  if (!ask) return null;
  return (
    <Suspense fallback={null}>
      {ask.kind === 'message' ? <MessageDialog /> : <TeamDialogs />}
    </Suspense>
  );
}
