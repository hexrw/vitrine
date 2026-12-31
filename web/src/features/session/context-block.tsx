// The Context block of a session's page (docs/sessions.md, "What fills the context"): how full its
// context is, what fills it as Claude Code counts it (a bar, and a legend with every part's name and
// numbers, so that no part is told by its colour alone), how often it was compacted, and Start fresh
// from its handoff. Where nobody can say what fills it, it says why; nothing is estimated.
import type { ContextPartKey, HostedSession, SessionCompactions } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
import { contextPartsQuery } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { openFresh } from '@/features/fresh/fresh-store';
import { useNow } from '@/hooks/use-now';
import { contextFigure } from '@/lib/context';
import { compactedWords, mostWords, type PartRow, partAdvice, partRows } from '@/lib/context-parts';
import { ago } from '@/lib/format';
import { CONTEXT_PARTS as WORDS } from '@/lib/glossary-context-parts';
import { FRESH } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { cn } from '@/lib/utils';

/**
 * The conversation in one hue, what Claude Code starts with in greys, tools in another; neighbours
 * of one hue differ in strength, and a gap stands between any two.
 */
const FILL: Record<ContextPartKey, string> = {
  system: 'bg-(--chart-4)',
  tools: 'bg-(--chart-2)',
  mcp: 'bg-(--chart-2)/60',
  agents: 'bg-(--chart-4)/60',
  skills: 'bg-(--chart-4)',
  memory: 'bg-(--chart-4)/60',
  messages: 'bg-(--chart-1)/60',
  results: 'bg-(--chart-1)',
  other: 'bg-(--chart-5)',
  // Striped: room that is taken, though nothing is in it.
  reserve:
    'bg-[repeating-linear-gradient(135deg,var(--chart-4)_0_1px,transparent_1px_4px)] ring-1 ring-(--chart-4) ring-inset',
  free: 'bg-fill ring-1 ring-(--chart-5) ring-inset',
};

export function ContextBlock({
  hosted,
  compactions,
}: {
  /** Its record; null when Vitrine does not run it: only its compactions are known then. */
  hosted: HostedSession | null;
  compactions?: SessionCompactions | undefined;
}) {
  const now = useNow();
  const compacted = compactedWords(compactions, now);
  if (!hosted && !compacted) return null;
  const figure = hosted ? contextFigure(hosted.context) : null;
  return (
    <section
      aria-labelledby="session-context"
      data-context-block=""
      className="card mt-4 card-pad-compact"
    >
      <h2 id="session-context" className="flex items-center gap-2 type-section">
        <Gauge aria-hidden="true" className="size-5 text-muted-foreground" />
        {WORDS.title}
      </h2>
      <div className="mt-3 grid gap-3 text-sm">
        {figure && <p className="tabular-nums">{figure.long}</p>}
        {hosted && <Parts session={hosted} />}
        {compacted && <p data-compacted="">{compacted}</p>}
        {hosted?.handoffAt ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              size="sm"
              variant="outline"
              data-start-fresh=""
              className="pointer-coarse:min-h-11"
              onClick={() =>
                openFresh({ ref: hosted.id, title: hostedTitle(hosted), session: hosted })
              }
            >
              {FRESH.action}
            </Button>
            <span className="text-muted-foreground text-xs">
              {FRESH.note(ago(hosted.handoffAt, now))}
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Parts({ session }: { session: HostedSession }) {
  const { data, error, isFetching, refetch } = useQuery(contextPartsQuery(session));
  if (!data && !error) {
    return <Skeleton role="status" aria-label={WORDS.asking} className="h-2 w-full" />;
  }
  if (!data?.known) {
    const why = data?.why ?? 'failed';
    const detail = data?.error ?? error?.message;
    return (
      <div data-context-unknown={why} className="grid justify-items-start gap-1">
        <p className="text-muted-foreground">{WORDS.unknown[why]}</p>
        {why === 'failed' && (
          <>
            {detail && <p className="break-words text-muted-foreground text-xs">{detail}</p>}
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-11"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              {WORDS.again}
            </Button>
          </>
        )}
      </div>
    );
  }
  const rows = partRows(data);
  const most = mostWords(rows);
  const advice = partAdvice(rows);
  return (
    <div data-context-parts="" className="grid gap-3">
      <Bar rows={rows} />
      {most && <p>{most}</p>}
      <ul className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        {rows.map((row) => (
          <li
            key={row.key}
            data-part={row.key}
            className="grid grid-cols-[0.75rem_minmax(0,1fr)_auto_2.75rem] items-center gap-2"
          >
            <span aria-hidden="true" className={cn('size-3 rounded-sm', FILL[row.key])} />
            <span className="min-w-0 break-words">{row.name}</span>
            <span className="text-muted-foreground tabular-nums">{row.tokens}</span>
            <span className="text-right tabular-nums">{row.percent}</span>
          </li>
        ))}
      </ul>
      {advice && <p data-context-advice="">{advice}</p>}
      <p className="text-muted-foreground text-xs">{WORDS.ofWindow}</p>
    </div>
  );
}

/** One bar over the whole window; the legend under it says the same in words and numbers. */
function Bar({ rows }: { rows: readonly PartRow[] }) {
  return (
    <div aria-hidden="true" title={WORDS.fills} className="flex h-3 w-full gap-0.5">
      {rows.map((row) => (
        <span
          key={row.key}
          title={WORDS.part(row.name, row.tokens, row.percent)}
          className={cn('h-full min-w-0.5 rounded-xs', FILL[row.key])}
          style={{ flex: `${row.share} 1 0` }}
        />
      ))}
    </div>
  );
}
