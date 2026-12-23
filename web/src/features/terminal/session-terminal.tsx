// The Terminal section of a session's page: when Vitrine hosts the session, its terminal (shown
// here on request, or opened on the Sessions page); when the session has ended and nothing
// hosts it, a way to resume it in Vitrine (the Sessions page's new session dialog, on Resume,
// with this session chosen); when it runs somewhere else, where (when its process shows it) and
// why it cannot be.
import type { LiveWhere, Session } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronDown, History, SquareTerminal } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { Phrase } from '@/components/empty-state';
import { StartOptionsLine } from '@/components/start-badge';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedFor, hostedLook, shortPath } from '@/lib/hosted';
import { titleText } from '@/lib/names';
import { kindOffer } from '@/lib/session-kind';
import { cn } from '@/lib/utils';
import { whereFull } from '@/lib/where-running';

const TerminalView = lazy(() => import('./terminal-view'));

export function SessionTerminal({
  session,
  liveWhere,
}: {
  session: Session;
  /** Where its Claude session runs, when it runs on this machine (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
}) {
  const navigate = useNavigate();
  const list = useQuery({ ...hostedSessionsQuery, retry: false });
  const host = useQuery({ ...boardQuery, select: (b) => b.host }).data;
  const [shown, setShown] = useState(false);

  // Sessions are off on this server, or it cannot be asked: the page says nothing of them.
  if (!list.data) return null;
  const record = hostedFor(list.data.sessions, session.id);
  const elsewhere = session.host && host && session.host !== host;
  if (!record && elsewhere) return null;

  const resume = () =>
    void navigate({
      to: '/sessions/{-$id}',
      params: { id: undefined },
      search: {
        new: true,
        resume: session.id,
        title: titleText(session),
        ...(session.cwd ? { folder: session.cwd } : {}),
        ...(session.projectId ? { project: session.projectId } : {}),
      },
    });

  const look = record ? hostedLook(record) : null;
  // Vitrine has a record but does not run it: its Claude session runs in another process.
  const away = record && record.state !== 'running' && record.liveElsewhere;
  // Through the Agent SDK it has no terminal to show here (lib/session-kind.ts).
  const terminal = kindOffer(record).terminal;
  return (
    <section aria-labelledby="session-terminal" className="card mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <SquareTerminal aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className="grid min-w-0 flex-1 gap-0.5">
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
          ) : session.status === 'ended' ? (
            <p className="text-muted-foreground text-sm">{TERMINAL.resumeInVitrineNote}</p>
          ) : (
            <p className="text-muted-foreground text-sm">
              {TERMINAL.liveElsewhere(whereFull(liveWhere))}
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
          ) : session.status === 'ended' && session.cwd ? (
            <Button size="sm" disabled={!list.data.daemon} onClick={resume}>
              <History aria-hidden="true" />
              {TERMINAL.resumeInVitrine}
            </Button>
          ) : null}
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
