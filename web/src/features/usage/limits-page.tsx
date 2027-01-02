// The Plan limits screen, `/usage/limits` (docs/usage.md, "The screen"): how every Claude
// subscription known on this computer stands. On top the one Claude Code uses and how it stands,
// always; then which can be used now where not all can, and all of them in one line, with Read now.
// Then a card each, the active one first, in the subscription's own colour: its state in a word
// with its mark, the 5-hour window and the week as thick meters with the even pace marked on them,
// their resets, each model's week in a line, what they come to at this rate, and where the figures
// come from and how old they are. Made for a phone first: one column until two cards fit side by
// side, and two of them on a phone's screen.
import type { PlanLimitsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RotateCw } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { forgetPlanLimitsAccount, planLimitsQuery, refreshPlanLimits } from '@/api/queries';
import { BACK_LOOK, BackFace } from '@/components/bar-back';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP_NOTE } from '@/components/page-group';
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
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { isPairedDevice } from '@/features/remote/caller';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { USAGE } from '@/lib/glossary-usage';
import {
  activeLine,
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
import { inksOf } from './colours';
import { LEVEL_TEXT, LevelWord, Meter } from './meter';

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
          <Skeleton className="h-16 w-full rounded-xl" />
          <div className="grid gap-3 md:grid-cols-2">
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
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
  const active = activeLine(data);
  const ink = inksOf(
    'account',
    all.map((s) => s.key),
  );
  const marked = all.some((s) => s.rows.some((r) => r.even !== null));
  return (
    <div data-plan-limits={data.reason ?? 'known'} className="@container/limits grid gap-3">
      <div className="grid gap-1 px-3">
        {active && (
          <p
            data-limits-active={active.of.key}
            className="flex min-w-0 flex-wrap items-center gap-x-2 font-semibold text-base"
          >
            <span className="min-w-0 break-words">{active.title}</span>
            <span className={cn('font-normal', active.of.level && LEVEL_TEXT[active.of.level])}>
              {active.stands}
            </span>
          </p>
        )}
        {usable.length > 0 && (
          <div
            data-limits-usable=""
            className={cn('break-words', active ? 'text-sm' : 'font-semibold text-base')}
          >
            {usable.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {overview && (
          <p
            data-limits-overview=""
            className={
              active || usable.length > 0
                ? 'text-muted-foreground text-sm'
                : 'font-semibold text-base'
            }
          >
            {overview}
          </p>
        )}
        {missing && <p className="text-sm">{missing}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
          {asked && <p id="limits-asked">{asked}</p>}
          {marked && (
            <p data-limits-key="" className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3.5 w-[3px] rounded-full bg-foreground" />
              {words.evenKey}
            </p>
          )}
        </div>
      </div>
      {all.length > 0 && <Cards all={all} ink={ink} />}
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
function Cards({
  all,
  ink,
}: {
  all: readonly Subscription[];
  /** A subscription's own colour. */
  ink: (key: string) => string;
}) {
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
      <ul className="grid gap-3 @min-[44rem]/limits:grid-cols-2 @min-[44rem]/limits:gap-4">
        {all.map((s) => (
          <li key={s.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
            <Card
              of={s}
              ink={ink(s.key)}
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

/** The subscription's first letter on its colour: which one it is before its name is read. */
function Badge({ name, ink }: { name: string; ink: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-lg font-semibold text-base"
      style={{
        background: `color-mix(in oklab, ${ink} 20%, var(--card))`,
        // The letter in the page's ink with a part of the colour: it holds on its own wash.
        color: `color-mix(in oklab, ${ink} 45%, var(--foreground))`,
      }}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function Card({
  of: s,
  ink,
  failed,
  onForget,
}: {
  of: Subscription;
  ink: string;
  failed: boolean;
  onForget: (() => void) | null;
}) {
  const words = USAGE.limits.accounts;
  const id = useId();
  const main = s.rows.filter((r) => r.kind !== 'weekly-model');
  const models = s.rows.filter((r) => r.kind === 'weekly-model');
  return (
    <section
      aria-labelledby={id}
      data-limit-account={s.key}
      data-active={s.active ? 'true' : undefined}
      data-state={s.state.name}
      // Two side by side are of one height, each with its source at the foot.
      className="card flex flex-col gap-3 p-3 @min-[44rem]/limits:p-4"
      // The one in use wears its own colour.
      style={s.active ? { borderColor: ink, boxShadow: `inset 0 0 0 1px ${ink}` } : undefined}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Badge name={s.name} ink={ink} />
        <div className="grid min-w-0">
          <h2 id={id} className="min-w-0 truncate font-semibold text-sm" title={s.name}>
            {s.name}
          </h2>
          <p className="truncate text-muted-foreground text-xs">
            {[s.plan, s.active].filter(Boolean).join(' · ')}
          </p>
        </div>
        <LevelWord data-limit-state="" level={s.level} shape={s.shape} className="ml-auto">
          {s.word}
        </LevelWord>
      </div>
      {s.why && <p className="text-muted-foreground text-sm">{s.why}</p>}
      {main.length > 0 && (
        <ul className="grid gap-3">
          {main.map((row) => (
            <Window key={row.key} row={row} />
          ))}
        </ul>
      )}
      {models.length > 0 && (
        <ul className="grid gap-1 border-t pt-2.5">
          {models.map((row) => (
            <ModelWeek key={row.key} row={row} />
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

/** A window's share as its figure, in its step's ink; its step said where the colour says it. */
function Share({ row: r, className }: { row: LimitRow; className?: string }) {
  return (
    <span
      className={cn(
        'shrink-0 font-semibold tabular-nums',
        r.level && LEVEL_TEXT[r.level],
        className,
      )}
    >
      {r.percent}%
      {r.tone !== 'normal' && <span className="sr-only">, {USAGE.limits.tones[r.tone]}</span>}
    </span>
  );
}

/** The 5-hour window or the week: its share large over a thick meter, its reset, what it comes to. */
function Window({ row: r }: { row: LimitRow }) {
  const words = USAGE.limits;
  return (
    <li data-limit-window={r.key} data-tone={r.tone} className="grid gap-0.5">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 break-words">{r.label}</span>
        <Share row={r} className="ml-auto text-lg leading-6" />
      </div>
      <Meter
        percent={r.percent}
        level={r.level}
        label={`${r.label}: ${words.used(r.percent)}`}
        even={r.even}
        evenLabel={r.even === null ? undefined : words.even(r.even)}
      />
      {(r.reset || r.forecast) && (
        <p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          {r.reset && <span className="whitespace-nowrap">{r.reset}</span>}
          {r.forecast && <span data-limit-forecast="">{r.forecast}</span>}
        </p>
      )}
    </li>
  );
}

/** A model's own week, which holds up that model alone: one line. */
function ModelWeek({ row: r }: { row: LimitRow }) {
  const words = USAGE.limits;
  return (
    <li
      data-limit-window={r.key}
      data-tone={r.tone}
      title={[r.reset, r.forecast].filter(Boolean).join('. ') || undefined}
      className="flex min-h-6 items-center gap-3 text-xs"
    >
      <span className="w-28 shrink-0 truncate">{r.label}</span>
      <Meter
        thin
        percent={r.percent}
        level={r.level}
        label={`${r.label}: ${words.used(r.percent)}`}
        even={r.even}
        evenLabel={r.even === null ? undefined : words.even(r.even)}
        className="min-w-0 flex-1"
      />
      <Share row={r} className="w-10 text-right" />
    </li>
  );
}
