// What a row of the Sessions list knows about its session (lib/session-row.ts), read once for its
// three places: the row itself (its tooltip on hover and under the keyboard's focus, its
// description for a screen reader) and, under a finger, the first lines of its menu.
import type { HostedSession } from '@shared/types';
import { type Doing, useNowData } from '@/api/now';
import { useSessionInbox } from '@/features/inbox/inbox-mark';
import { usePhoneLayout } from '@/hooks/use-phone';
import { hostedLook } from '@/lib/hosted';
import type { LifecycleLimits } from '@/lib/lifecycle';
import { factWords, type RowFact, rowDetails, rowLine, shownFacts } from '@/lib/session-row';
import { rowMarks } from '@/lib/session-state';
import type { SlotRole } from '@/lib/slot';
import type { RowDetail } from '@/lib/terminal-list';
import { useRemindAt } from './context-meter';

/** How the list shows the row, besides the session. */
export interface RowView {
  slot: SlotRole;
  doing: Doing | null;
  byProject: boolean;
  /** The list is ordered by cache: each row shows its own. */
  byCache: boolean;
  now: number;
  limits?: LifecycleLimits;
}

export interface RowFacts {
  /** What it does now; null while it asks something. */
  busy: Doing | null;
  /** Line 2's words. */
  line: RowDetail;
  /** The marks beside them, two at most. */
  facts: RowFact[];
  /** Everything known, one line each. */
  details: string[];
  /** The same without what the row says already. */
  described: string[];
}

export function useRowFacts(session: HostedSession, view: RowView): RowFacts {
  const { slot, doing, byProject, byCache, now, limits } = view;
  const remindAt = useRemindAt();
  const nowData = useNowData();
  const phone = usePhoneLayout();
  const inbox = useSessionInbox(session.claudeSessionId);
  // While it works, line 2 says what it does now; what it asks comes first when it asks.
  const busy = hostedLook(session).needsYou ? null : doing;
  const line = rowLine(session, busy, byProject, now, limits, phone);
  const live = session.state === 'running' ? session.claudeSessionId : null;
  const marks = rowMarks(live ? nowData?.sessions[live]?.marks : null, nowData?.now ?? 0);
  const world = { now, limits, remindAt, slot, marks: marks.map((m) => m.label), inbox };
  const known = factWords(session, world);
  const facts = shownFacts(session, known, world, { byProject, byCache });
  const details = rowDetails(session, known, busy, byProject, now, limits);
  const said = [line.text, ...facts.map((fact) => known[fact])];
  return { busy, line, facts, details, described: details.filter((w) => !said.includes(w)) };
}
