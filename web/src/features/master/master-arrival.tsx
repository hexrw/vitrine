// What the Master page shows before its first message: the sessions that wait and the ones that
// work, as lines, the waiting first and the longest wait on top; then the box. A line opens its
// session.
import type { HostedSession } from '@shared/types';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Line, lineClass } from '@/components/line';
import { StateMark } from '@/features/terminal/state-mark';
import { ago } from '@/lib/format';
import { MASTER_TEXT } from '@/lib/glossary-master';
import { arrivalSessions } from '@/lib/master';
import { rowLine, secondLine } from '@/lib/session-row';
import { activeAtOf, stateOf } from '@/lib/terminal-list';
import { pickable } from './master-state';

export function MasterArrival({
  sessions,
  now,
}: {
  /** Vitrine's sessions; undefined until they are known. */
  sessions: readonly HostedSession[] | undefined;
  now: number;
}): ReactNode {
  if (!sessions) return null;
  const { shown, more } = arrivalSessions(sessions);
  return (
    <div className="grid gap-1" data-master-arrival="">
      {shown.length === 0 ? (
        <p className="pl-[var(--chat-gutter,1.75rem)] text-muted-foreground">{MASTER_TEXT.quiet}</p>
      ) : (
        <ul aria-label={MASTER_TEXT.arrival}>
          {shown.map((s) => {
            const second = secondLine(s, rowLine(s, null, true, now), now);
            const named = pickable(s);
            return (
              <li key={s.id}>
                <Link
                  to="/sessions/{-$id}"
                  params={{ id: s.id }}
                  className={lineClass({ two: second !== null })}
                >
                  <Line
                    mark={<StateMark state={stateOf(s)} />}
                    facts={
                      <>
                        {named.project && <span className="max-sm:hidden">{named.project}</span>}
                        <time dateTime={new Date(activeAtOf(s)).toISOString()}>
                          {ago(activeAtOf(s), now)}
                        </time>
                      </>
                    }
                    second={second?.text}
                    tone={second?.tone}
                  >
                    {named.title}
                  </Line>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 && (
        <p className="fact pl-[var(--chat-gutter,1.75rem)]">{MASTER_TEXT.moreSessions(more)}</p>
      )}
    </div>
  );
}
