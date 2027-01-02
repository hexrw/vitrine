// The Terminal section of a session's page: when Vitrine hosts the session, its terminal (shown
// here on request, or opened on the Sessions page); when nothing hosts it, what can be done with
// it here and why not the rest (lib/session-can.ts), with Continue in Vitrine: one that ended goes
// on in a hosted session, one that runs somewhere else shows it disabled.
import type { LiveWhere, Session } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, SquareTerminal } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { Phrase } from '@/components/empty-state';
import { StartOptionsLine } from '@/components/start-badge';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ARCHIVED } from '@/lib/glossary';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedFor, hostedLook, shortPath } from '@/lib/hosted';
import { kindOffer } from '@/lib/session-kind';
import { cn } from '@/lib/utils';
import { whereFull } from '@/lib/where-running';
import { ContinueButton } from '../session/continue-button';
import { useHideSession } from '../session/session-actions';
import { useSessionCan } from '../session/use-continue-here';

const TerminalView = lazy(() => import('./terminal-view'));

export function SessionTerminal({
  session,
  liveWhere,
}: {
  session: Session;
  /** Where its Claude session runs, when it runs on this machine (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
}) {
  const list = useQuery({ ...hostedSessionsQuery, retry: false });
  const host = useQuery({ ...boardQuery, select: (b) => b.host }).data;
  const [shown, setShown] = useState(false);
  const { can, cost } = useSessionCan(session, liveWhere);
  const hide = useHideSession(session);

  // Sessions are off on this server, or it cannot be asked: the page says nothing of them.
  if (!list.data) return null;
  const record = hostedFor(list.data.sessions, session.id);
  const elsewhere = session.host && host && session.host !== host;
  if (!record && elsewhere) return null;

  const look = record ? hostedLook(record) : null;
  // Vitrine has a record but does not run it: its Claude session runs in another process.
  const away = record && record.state !== 'running' && record.liveElsewhere;
  // Through the Agent SDK it has no terminal to show here (lib/session-kind.ts).
  const terminal = kindOffer(record).terminal;
  return (
    <section aria-labelledby="session-terminal" className="grouped mt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 px-(--group-pad) py-3">
        <SquareTerminal aria-hidden="true" className="size-5 text-muted-foreground" />
        {/* Less than a line of words beside the button: the button goes under them. */}
        <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
          <h2 id="session-terminal" className="type-section">
            {TERMINAL.one}
          </h2>
          {record && look ? (
            <p className="flex min-w-0 items-center gap-2 text-muted-foreground text-sm">
              <StatusDot status={look.dot} />
              <span className="truncate">
                {away ? whereFull(record.liveWhere) : `${TERMINAL.hostedHere}: ${look.label}`} ·{' '}
                {shortPath(record.cwd)}
              </span>
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">
              {can?.type}
              {cost && <span className="text-waiting-ink"> {cost}</span>}
            </p>
          )}
          <StartOptionsLine options={record?.startOptions} />
          {!list.data.daemon && (
            <p className="text-sm text-waiting-ink">
              {TERMINAL.daemonTitle}: <Phrase>{TERMINAL.daemonCommand}</Phrase>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session.archived && (
            <Button size="sm" variant="outline" disabled={hide.pending} onClick={hide.bringBack}>
              {ARCHIVED.bringBack}
            </Button>
          )}
          {record ? (
            <>
              {terminal && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={shown}
                  onClick={() => setShown((on) => !on)}
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={cn('transition-transform', shown && 'rotate-180')}
                  />
                  {shown ? TERMINAL.hideHere : TERMINAL.showHere}
                </Button>
              )}
              <Button asChild size="sm">
                <Link to="/sessions/{-$id}" params={{ id: record.id }}>
                  {TERMINAL.openInSessions}
                </Link>
              </Button>
            </>
          ) : (
            can && <ContinueButton session={session} can={can} />
          )}
        </div>
      </div>
      {record && shown && terminal && (
        <div className="flex h-[min(34rem,70dvh)] flex-col border-t">
          <Suspense
            fallback={
              <div className="grid flex-1 place-items-center">
                <Spinner />
              </div>
            }
          >
            <TerminalView
              sessionId={record.id}
              autoFocus
              elsewhere={!!away}
              where={record.liveWhere}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}
