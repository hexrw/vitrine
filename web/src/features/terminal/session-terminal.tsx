// The Terminal section of a session's page: when Vitrine hosts the session, its terminal (shown
// here on request, or opened on the Terminals page); when the session has ended and nothing
// hosts it, a way to resume it in Vitrine; when it runs somewhere else, why it cannot be.
import type { Session } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronDown, History, SquareTerminal } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { hostedSessionsQuery, useCreateHosted } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { Phrase } from '@/components/empty-state';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedFor, hostedLook, shortPath } from '@/lib/hosted';
import { titleText } from '@/lib/names';
import { cn } from '@/lib/utils';

const TerminalView = lazy(() => import('./terminal-view'));

export function SessionTerminal({ session }: { session: Session }) {
  const navigate = useNavigate();
  const list = useQuery({ ...hostedSessionsQuery, retry: false });
  const host = useQuery({ ...boardQuery, select: (b) => b.host }).data;
  const create = useCreateHosted();
  const [shown, setShown] = useState(false);

  // Terminals are off on this server, or it cannot be asked: the page says nothing of them.
  if (!list.data) return null;
  const record = hostedFor(list.data.sessions, session.id);
  const elsewhere = session.host && host && session.host !== host;
  if (!record && elsewhere) return null;

  const resume = () =>
    create.mutate(
      {
        cwd: session.cwd ?? '',
        resume: session.id,
        title: titleText(session),
      },
      {
        onSuccess: (s) => void navigate({ to: '/terminals/{-$id}', params: { id: s.id } }),
      },
    );

  const look = record ? hostedLook(record) : null;
  return (
    <section
      aria-labelledby="session-terminal"
      className="mt-6 overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <SquareTerminal aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="session-terminal" className="font-semibold text-[15px] tracking-[-0.01em]">
            {TERMINAL.one}
          </h2>
          {record && look ? (
            <p className="flex min-w-0 items-center gap-2 text-muted-foreground text-sm">
              <StatusDot status={look.dot} />
              <span className="truncate">
                {TERMINAL.hostedHere}: {look.label} · {shortPath(record.cwd)}
              </span>
            </p>
          ) : session.status === 'ended' ? (
            <p className="text-muted-foreground text-sm">{TERMINAL.resumeInVitrineNote}</p>
          ) : (
            <p className="text-muted-foreground text-sm">{TERMINAL.liveElsewhere}</p>
          )}
          {!list.data.daemon && (
            <p className="text-sm text-waiting-ink">
              {TERMINAL.daemonTitle}: <Phrase>{TERMINAL.daemonCommand}</Phrase>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {record ? (
            <>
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
              <Button asChild size="sm">
                <Link to="/terminals/{-$id}" params={{ id: record.id }}>
                  {TERMINAL.openInTerminals}
                </Link>
              </Button>
            </>
          ) : session.status === 'ended' && session.cwd ? (
            <Button size="sm" disabled={create.isPending || !list.data.daemon} onClick={resume}>
              {create.isPending ? <Spinner /> : <History aria-hidden="true" />}
              {TERMINAL.resumeInVitrine}
            </Button>
          ) : null}
        </div>
        {create.error && (
          <p role="alert" className="basis-full text-destructive text-sm">
            {create.error.message}
          </p>
        )}
      </div>
      {record && shown && (
        <div className="flex h-[min(34rem,70dvh)] flex-col border-t">
          <Suspense
            fallback={
              <div className="grid flex-1 place-items-center">
                <Spinner />
              </div>
            }
          >
            <TerminalView sessionId={record.id} autoFocus />
          </Suspense>
        </div>
      )}
    </section>
  );
}
