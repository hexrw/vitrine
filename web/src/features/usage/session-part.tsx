// One session's part of the Usage page (?session=, where its heavy-use notice links): what it and
// its subagents used so far, against what is usual, why, and by model. From
// GET /api/sessions/:id/spend, which includes what its transcripts hold past the indexer.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { sessionSpendQuery } from '@/api/page-queries';
import { HeavyMark } from '@/components/heavy-mark';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { USAGE } from '@/lib/glossary-usage';
import { displayTitle } from '@/lib/names';
import { duration } from '@/lib/timeline';
import { allTokens, figure, money, reasonWords, tokensShort } from '@/lib/usage-history';

const SHOWN_AGENTS = 8;

export function SessionPart({
  sessionId,
  cost,
  onClose,
}: {
  sessionId: string;
  cost: boolean;
  onClose: () => void;
}) {
  const { data, error, refetch, isFetching } = useQuery(sessionSpendQuery(sessionId));
  return (
    <section
      aria-labelledby="usage-session"
      data-usage-session={sessionId}
      className="mt-6 rounded-2xl border border-primary/25 bg-card p-4 sm:p-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-xs">{USAGE.sessionPart}</p>
          <h2 id="usage-session" className="truncate type-section">
            {data?.removed ? (
              USAGE.removedSession(sessionId.slice(0, 8))
            ) : data ? (
              <Link
                to="/s/$id"
                params={{ id: sessionId }}
                className="text-foreground no-underline hover:underline"
                title={USAGE.openSession}
              >
                {(() => {
                  const t = displayTitle({ id: sessionId, ...data.session });
                  return t.ticket ? `${t.ticket} ${t.name}` : t.name;
                })()}
              </Link>
            ) : (
              sessionId.slice(0, 8)
            )}
          </h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="shrink-0 pointer-coarse:min-h-11"
        >
          <X aria-hidden="true" />
          {USAGE.sessionBack}
        </Button>
      </div>
      {!data ? (
        error ? (
          <InlineError
            error={error}
            title={USAGE.failed}
            onTryAgain={() => void refetch()}
            retrying={isFetching}
            className="mt-3"
          />
        ) : (
          <Skeleton className="mt-3 h-24 w-full rounded-xl" />
        )
      ) : data.removed ? (
        <p className="mt-3 text-sm" data-usage-removed="">
          {USAGE.removedNote}
        </p>
      ) : (
        <div className="mt-3 grid gap-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-[1.125rem] tabular-nums">
              {figure(data.total, cost)}
            </span>
            {cost && <span className="text-muted-foreground">{USAGE.listPrice}</span>}
            <span className="text-muted-foreground tabular-nums">
              {USAGE.tokens(tokensShort(allTokens(data.total)))}
            </span>
            <span className="text-muted-foreground">{duration(data.total.workMs)}</span>
            {data.agents.length > 0 && (
              <span className="text-muted-foreground">{USAGE.agents(data.agents.length)}</span>
            )}
            <HeavyMark heavy={data.heavy} />
          </p>
          {cost && (
            <p className="text-muted-foreground text-sm">
              {data.usual
                ? USAGE.sessionUsual(money(data.usual.cost), data.usual.sessions, data.usual.of)
                : USAGE.sessionNoUsual}
              {data.usual?.perHour && data.total.workMs >= 600_000
                ? ` ${USAGE.sessionRate(
                    money(data.total.cost / (data.total.workMs / 3_600_000)),
                    money(data.usual.perHour),
                  )}`
                : ''}
            </p>
          )}
          {data.reasons.length > 0 && (
            <div>
              <h3 className="font-medium text-sm">{USAGE.sessionWhy}</h3>
              <ul className="mt-1 grid list-disc gap-0.5 pl-5 text-sm">
                {data.reasons.map((r) => (
                  <li key={r.kind}>{reasonWords(r, cost)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="font-medium text-sm">{USAGE.sessionAgents}</h3>
              <ul className="mt-1 grid gap-1.5 text-sm">
                <li className="flex min-w-0 items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate">{USAGE.sessionOwn}</span>
                  <span className="shrink-0 tabular-nums">{figure(data.main, cost)}</span>
                </li>
                {data.agents.slice(0, SHOWN_AGENTS).map((a) => (
                  <li key={a.agentId} className="flex min-w-0 items-baseline gap-3">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{a.kind}</span>
                      {a.label && <span className="text-muted-foreground"> · {a.label}</span>}
                    </span>
                    <HeavyMark heavy={a.heavy} />
                    <span className="shrink-0 tabular-nums">{figure(a.total, cost)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-medium text-sm">{USAGE.sessionModels}</h3>
              <ul className="mt-1 grid gap-1.5 text-sm">
                {data.byModel.map((m) => (
                  <li key={m.key} className="flex min-w-0 items-baseline gap-3">
                    <span className="min-w-0 flex-1 truncate">{m.label ?? m.key}</span>
                    <span className="shrink-0 tabular-nums">{figure(m.total, cost)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
