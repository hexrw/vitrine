// One session's part of the Usage page (?session=, where its heavy-use notice links): what it and
// its subagents used so far, against what is usual, why, and by model. From
// GET /api/sessions/:id/spend, which includes what its transcripts hold past the indexer.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { sessionSpendQuery } from '@/api/page-queries';
import { HeavyMark } from '@/components/heavy-mark';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { USAGE } from '@/lib/glossary-usage';
import { displayTitle } from '@/lib/names';
import { duration } from '@/lib/timeline';
import {
  allTokens,
  figure,
  measure,
  money,
  percentOf,
  priced,
  reasonWords,
  tokensShort,
} from '@/lib/usage-history';
import { cn } from '@/lib/utils';
import { inksOf } from './colours';
import { Key, ShareBar } from './share-bar';
import { UnpricedNote } from './unpriced-note';

const SHOWN_AGENTS = 8;

/** What the session cost so far, with a mark where a session of its kind usually ends. */
function UsualBar({ own, usual }: { own: number; usual: number }) {
  const whole = Math.max(own, usual) * 1.05;
  const mark = (usual / whole) * 100;
  return (
    <div aria-hidden="true" className="relative mb-4 max-w-xl">
      <span className="relative flex h-5 items-center">
        <ShareBar share={own / whole} ink="var(--measure-cost)" className="h-3 w-full" />
        <span
          className="absolute h-5 w-[3px] -translate-x-1/2 rounded-full bg-foreground ring-2 ring-(--card)"
          style={{ left: `${mark}%` }}
        />
      </span>
      <span
        className={cn(
          'absolute top-full whitespace-nowrap text-muted-foreground text-xs',
          mark > 85 ? '-translate-x-full' : '-translate-x-1/2',
        )}
        style={{ left: `${mark}%` }}
      >
        {USAGE.sessionUsualMark} {money(usual)}
      </span>
    </div>
  );
}

interface ShareLine {
  key: string;
  name: ReactNode;
  ink: string;
  value: number;
  figure: string;
  mark?: ReactNode;
}

/** What a part of the session used, each with its colour and its share of the whole. */
function Shares({
  title,
  whole,
  rows,
}: {
  title: string;
  whole: number;
  rows: readonly ShareLine[];
}) {
  return (
    <div className="min-w-0">
      <h3 className="font-semibold text-muted-foreground text-xs">{title}</h3>
      <ul className="mt-1 grid gap-1 text-sm">
        {rows.map((r) => {
          const share = whole > 0 ? r.value / whole : 0;
          return (
            <li key={r.key} className="grid min-w-0 gap-1 py-1">
              <span className="flex min-w-0 items-center gap-2">
                <Key ink={r.ink} />
                <span className="min-w-0 truncate">{r.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-3">
                  {r.mark}
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {percentOf(share)}
                  </span>
                  <span className="min-w-14 text-right font-semibold tabular-nums">{r.figure}</span>
                </span>
              </span>
              <ShareBar share={share} ink={r.ink} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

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
  // The colours the page's own chart has for the same kinds and models.
  const kindInk = inksOf('kind', ['', ...(data?.agents.map((a) => a.kind) ?? [])]);
  const modelInk = inksOf('model', data?.byModel.map((m) => m.key) ?? []);
  return (
    <section
      aria-labelledby="usage-session"
      data-usage-session={sessionId}
      className="card @container/session min-w-0 p-3 @min-[40rem]/usage:p-4"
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
          <Skeleton className="mt-3 h-24 w-full" />
        )
      ) : data.removed ? (
        <p className="mt-3 text-sm" data-usage-removed="">
          {USAGE.removedNote}
        </p>
      ) : (
        <div className="mt-3 grid gap-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-2xl tabular-nums leading-8">
              {figure(data.total, cost)}
            </span>
            {cost && priced(data.total) && (
              <span className="text-muted-foreground">{USAGE.listPrice}</span>
            )}
            <span className="fact">{USAGE.tokens(tokensShort(allTokens(data.total)))}</span>
            <span className="fact">{duration(data.total.workMs)}</span>
            {data.agents.length > 0 && (
              <span className="fact">{USAGE.agents(data.agents.length)}</span>
            )}
            <HeavyMark heavy={data.heavy} />
          </p>
          <UnpricedNote byModel={data.byModel} cost={cost} />
          {cost && data.usual && data.usual.cost > 0 && (
            <UsualBar own={data.total.cost} usual={data.usual.cost} />
          )}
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
              <h3 className="font-semibold text-muted-foreground text-xs">{USAGE.sessionWhy}</h3>
              <ul className="mt-1 grid list-disc gap-0.5 pl-5 text-sm">
                {data.reasons.map((r) => (
                  <li key={r.kind}>{reasonWords(r, cost)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-x-8 gap-y-4 @min-[44rem]/session:grid-cols-2">
            <Shares
              title={USAGE.sessionAgents}
              whole={measure(data.total, cost)}
              rows={[
                {
                  key: 'own',
                  name: USAGE.sessionOwn,
                  ink: kindInk(''),
                  value: measure(data.main, cost),
                  figure: figure(data.main, cost),
                },
                ...data.agents.slice(0, SHOWN_AGENTS).map((a) => ({
                  key: a.agentId,
                  name: (
                    <>
                      {a.kind}
                      {a.label && <span className="text-muted-foreground"> · {a.label}</span>}
                    </>
                  ),
                  ink: kindInk(a.kind),
                  value: measure(a.total, cost),
                  figure: figure(a.total, cost),
                  mark: <HeavyMark heavy={a.heavy} />,
                })),
              ]}
            />
            <Shares
              title={USAGE.sessionModels}
              whole={measure(data.total, cost)}
              rows={data.byModel.map((m) => ({
                key: m.key,
                name: m.label ?? m.key,
                ink: modelInk(m.key),
                value: measure(m.total, cost),
                figure: figure(m.total, cost),
              }))}
            />
          </div>
        </div>
      )}
    </section>
  );
}
