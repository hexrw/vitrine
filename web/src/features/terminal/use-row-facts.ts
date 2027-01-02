// What a row of the Sessions list knows about its session (lib/session-row.ts), read once for its
// three places: the row itself (its tooltip on hover and under the keyboard's focus, its
// description for a screen reader) and, under a finger, the first lines of its menu.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { type Doing, useNowData } from '@/api/now';
import { todoQuery } from '@/api/queries';
import { useSessionInbox } from '@/features/inbox/inbox-mark';
import { usePhoneLayout } from '@/hooks/use-phone';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook } from '@/lib/hosted';
import type { LifecycleLimits } from '@/lib/lifecycle';
import {
  asksNow,
  doesNow,
  factWords,
  quietLine,
  type RowWarning,
  rowDetails,
  rowLine,
  rowWarning,
  secondLine,
} from '@/lib/session-row';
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
  /** Its state in words. */
  line: RowDetail;
  /** The second line, when it has something to say. */
  second: ReturnType<typeof secondLine>;
  /** What stands there in a list that gives every row two lines, when it has not. */
  quiet: string;
  /** The one number shown before its age. */
  warning: RowWarning | null;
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
  const asking = hostedLook(session).needsYou;
  // To do's own answer, asked once for every row that waits.
  const todo = useQuery({ ...todoQuery('open'), enabled: asking }).data;
  const dialog = asking
    ? todo?.dialogs?.find((d) => d.session.id === session.claudeSessionId)
    : undefined;
  // While it works, line 2 says what it does now; what it asks comes first when it asks.
  const busy =
    asking || !doing
      ? null
      : { ...doing, words: doesNow(nowData, session.claudeSessionId) ?? doing.words };
  const line = rowLine(session, busy, byProject, now, limits, phone);
  const live = session.state === 'running' ? session.claudeSessionId : null;
  const marks = rowMarks(live ? nowData?.sessions[live]?.marks : null, nowData?.now ?? 0);
  const world = { now, limits, remindAt, slot, marks: marks.map((m) => m.label), inbox };
  const known = factWords(session, world);
  const warning = rowWarning(session, known, world, byCache);
  const second = secondLine(session, line, now, asksNow(dialog));
  const details = rowDetails(session, known, busy, byProject, now, limits);
  // Its last words say themselves; the row's line is no second telling of them.
  const words = session.lastWords;
  const saidLast = words && second?.text === words ? TERMINAL.saidLast(words) : null;
  const said = [second?.text ?? line.text, saidLast, warning && known[warning]];
  return {
    line,
    second,
    quiet: quietLine(session, byProject, now, limits),
    warning,
    details,
    described: details.filter((w) => !said.includes(w)),
  };
}
