// The Plan limits screen, `/usage/limits` (docs/usage.md, "The screen"): how every Claude
// subscription known on this computer stands. On top which of them can be used now, by name, and all
// of them in one line, with Read now; then a card each, the active one first: its state in a word with its mark, the 5-hour window and the week
// with a full-width bar and their resets, each model's week, what they come to at this rate, and
// where the figures come from and how old they are. Made for a phone first: one column until two
// cards fit side by side.
import type { PlanLimitSeverity, PlanLimitsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RotateCw } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { forgetPlanLimitsAccount, planLimitsQuery, refreshPlanLimits } from '@/api/queries';
import { BACK_LOOK, BackFace } from '@/components/bar-back';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP_NOTE } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { isPairedDevice } from '@/features/remote/caller';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { USAGE } from '@/lib/glossary-usage';
import {
  askedLine,
  fromLine,
  heldNote,
  type LimitRow,
  missingLine,
  overviewLine,
  type Subscription,
  subscriptionsOf,
  togetherLines,
  usableLines,
} from '@/lib/plan-limits';
import { cn } from '@/lib/utils';
import { LIMIT_INK } from './limits-ink';

const BAR: Record<PlanLimitSeverity, string> = {
  normal: '[&_[data-slot=progress-indicator]]:bg-mark-quiet',
  warning: '[&_[data-slot=progress-indicator]]:bg-foreground',
  critical: '[&_[data-slot=progress-indicator]]:bg-destructive',
};
/** The settings about limits are in this group. */
const SETTINGS_SEARCH = { group: 'usage' };

export function LimitsPage(): ReactNode {
  const words = USAGE.limits;
  useDocumentTitle(words.title);
  const client = useQueryClient();
  const now = useNow();
  const { data, error, isFetching, refetch } = useQuery(planLimitsQuery);
  const [busy, setBusy] = useState(false);
  const readNow = async () => {
    setBusy(true);
    try {
      client.setQueryData(planLimitsQuery.queryKey, await refreshPlanLimits());
    } catch {
      // The minute's own look shows what the server has.
    } finally {
      setBusy(false);
    }
  };
  // The page's clock, not the answer's: what is left counts down between two answers.
  const shown = data ? { ...data, now } : null;
  const off = data?.reason === 'off';
  const waits = data != null && data.nextReadAt !== null && data.nextReadAt > now;

  return (
    <PageFrame
      ground="grouped"
      crumb={words.title}
      underBoard={false}
      parents={[
        <Link key="usage" to="/usage">
          {USAGE.title}
        </Link>,
      ]}
      back={
        <Button asChild variant="ghost" size="sm" data-bar-back="" className={BACK_LOOK}>
          <Link to="/usage">
            <BackFace name={USAGE.title} />
          </Link>
        </Button>
      }
      actions={
        !off && (
          <Button
            variant="outline"
            size="sm"
            disabled={!data || busy || waits}
            aria-describedby="limits-asked"
            onClick={() => void readNow()}
          >
            <RotateCw
              aria-hidden="true"
              className={cn(busy && 'animate-spin motion-reduce:animate-none')}
            />
            {busy ? words.reading : words.readNow}
          </Button>
        )
      }
    >
      <PageTitle>{words.title}</PageTitle>
      {shown ? (
        <Limits data={shown} />
      ) : error ? (
        <InlineError
          error={error}
          title={words.failed}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
          className="max-w-3xl"
        />
      ) : (
        <div role="status" aria-label={words.loading} className="grid gap-3">
          <Skeleton className="h-5 w-72 max-w-full rounded-md" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      )}
    </PageFrame>
  );
}

/** What is known, as of the page's clock. */
function Limits({ data }: { data: PlanLimitsResponse }) {
  const words = USAGE.limits;
  const all = subscriptionsOf(data);
  const usable = usableLines(data);
  const overview = overviewLine(data, undefined, usable.length > 0);
  const together = togetherLines(data);
  const asked = askedLine(data);
  const from = fromLine(data);
  const held = heldNote(data);
  const missing = missingLine(data);
  return (
    <div data-plan-limits={data.reason ?? 'known'} className="@container/limits grid gap-3">
      <div className="grid gap-1 px-3">
        {usable.length > 0 && (
          <div data-limits-usable="" className="break-words font-semibold text-base">
            {usable.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {overview && (
          <p
            data-limits-overview=""
            className={
              usable.length > 0 ? 'text-muted-foreground text-sm' : 'font-semibold text-base'
            }
          >
            {overview}
          </p>
        )}
        {missing && <p className="text-sm">{missing}</p>}
        {asked && (
          <p id="limits-asked" className="text-muted-foreground text-xs">
            {asked}
          </p>
        )}
      </div>
      {all.length > 0 && <Cards all={all} />}
      {together.length > 0 && (
        <div className={GROUP_NOTE}>
          {together.map((line) => (
            <p key={line} data-plan-limits-together="">
              {line}
            </p>
          ))}
        </div>
      )}
      {held && (
        <p className={GROUP_NOTE} data-plan-held="">
          {held}
        </p>
      )}
      <p className={cn(GROUP_NOTE, 'max-w-3xl break-words')} data-limits-from="">
        {from && `${from} `}
        <Link to="/settings" search={SETTINGS_SEARCH} data-touch="" className="text-link">
          {words.from.settings}
        </Link>
        {'\u00a0·\u00a0'}
        <Link
          to="/guide"
          search={{ page: 'usage/plan-limits' }}
          data-touch=""
          className="whitespace-nowrap text-link"
        >
          {words.from.guide}
        </Link>
      </p>
    </div>
  );
}

/** A card per subscription, and the question before one's reading is forgotten. */
function Cards({ all }: { all: readonly Subscription[] }) {
  const words = USAGE.limits.accounts;
  const client = useQueryClient();
  const [asking, setAsking] = useState<Subscription | null>(null);
  const [forgetting, setForgetting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const forget = async (key: string) => {
    setForgetting(true);
    setFailed(null);
    try {
      client.setQueryData(planLimitsQuery.queryKey, await forgetPlanLimitsAccount(key));
    } catch {
      setFailed(key);
    } finally {
      setForgetting(false);
    }
  };
  return (
    <>
      <ul className="grid gap-3 @min-[44rem]/limits:grid-cols-2">
        {all.map((s) => (
          <li key={s.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
            <Card
              of={s}
              failed={failed === s.key}
              onForget={
                s.forgettable && !isPairedDevice() && !forgetting ? () => setAsking(s) : null
              }
            />
          </li>
        ))}
      </ul>
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{words.forgetTitle(asking?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>
              {words.forgetQuestion(asking?.name ?? '')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{words.forgetCancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (asking) void forget(asking.key);
              }}
            >
              {words.forget}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Card({
  of: s,
  failed,
  onForget,
}: {
  of: Subscription;
  failed: boolean;
  onForget: (() => void) | null;
}) {
  const words = USAGE.limits.accounts;
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-limit-account={s.key}
      data-active={s.active ? 'true' : undefined}
      data-state={s.state.name}
      // Two side by side are of one height, each with its source at the foot.
      className="card flex flex-col gap-3 p-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 id={id} className="min-w-0 break-words font-semibold text-sm">
          {s.name}
        </h2>
        {s.plan && <span className="text-muted-foreground text-xs">{s.plan}</span>}
        {s.active && <span className="ml-auto text-xs">{s.active}</span>}
      </div>
      <div>
        <p className="flex items-center gap-1.5 font-semibold text-lg" data-limit-state="">
          <StateShape shape={s.shape} />
          <span className={LIMIT_INK[s.tone]}>{s.word}</span>
        </p>
        {s.why && <p className="text-muted-foreground text-sm">{s.why}</p>}
      </div>
      {s.rows.length > 0 && (
        <ul className="grid gap-3">
          {s.rows.map((row) => (
            <Window key={row.key} row={row} />
          ))}
        </ul>
      )}
      <div className={cn('flex items-center gap-x-3', s.rows.length > 0 && 'mt-auto')}>
        <p className="min-w-0 grow text-muted-foreground text-xs" data-limit-source="">
          {s.source}
        </p>
        {onForget && (
          <Button
            variant="ghost"
            size="xs"
            className="-my-1 -mr-2 shrink-0 pointer-coarse:-my-3 pointer-coarse:h-11"
            aria-label={words.forgetLabel(s.name)}
            onClick={onForget}
          >
            {words.forget}
          </Button>
        )}
      </div>
      {failed && (
        <p role="alert" className="text-destructive text-xs">
          {words.forgetFailed}
        </p>
      )}
    </section>
  );
}

/** A window: its name, its reset and its share over a full-width bar, what it comes to under it. */
function Window({ row: r }: { row: LimitRow }) {
  const words = USAGE.limits;
  return (
    <li data-limit-window={r.key} data-tone={r.tone} className="grid gap-1">
      <div className="flex items-baseline gap-2 text-sm">
        {/* On a phone the reset is always under the name: by its length it stood beside some. */}
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 phone:flex-col">
          <span className="min-w-0 break-words">{r.label}</span>
          {r.reset && (
            <span className="whitespace-nowrap text-muted-foreground text-xs">{r.reset}</span>
          )}
        </span>
        <span className={cn('ml-auto shrink-0 font-semibold tabular-nums', LIMIT_INK[r.tone])}>
          {r.percent}%
          {r.tone !== 'normal' && <span className="sr-only">, {words.tones[r.tone]}</span>}
        </span>
      </div>
      <span className="relative flex h-3 items-center">
        <Progress
          value={r.percent}
          aria-label={`${r.label}: ${words.used(r.percent)}`}
          className={cn('h-1.5 bg-fill-strong', BAR[r.tone])}
        />
        {r.even !== null && (
          // Where an even use would stand: a bar past it runs ahead.
          <span
            role="img"
            aria-label={words.even(r.even)}
            title={words.even(r.even)}
            data-limit-even={r.even}
            className="absolute h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${r.even}%` }}
          />
        )}
      </span>
      {r.forecast && (
        <p data-limit-forecast="" className="text-muted-foreground text-xs">
          {r.forecast}
        </p>
      )}
    </li>
  );
}
