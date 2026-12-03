import type { ActivityResponse, TimelineEntry } from '@shared/types';
import { type PointerEvent, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { KIND_LABEL } from '@/lib/kinds';
import { duration, layoutTimeline, nearestMark, type TimelineMark } from '@/lib/timeline';
import { cn } from '@/lib/utils';

const LANE_Y = [8, 22, 36];

const WHAT: Record<string, string> = {
  prompt: 'You',
  commit: 'Commit',
  pr: 'Pull request',
  test: 'Test',
  build: 'Build',
  check: 'Check',
  item: 'Published',
};

/** One mark: the owner's prompts in blue, commits and pull requests in ink, checks by result. */
function Mark({ mark }: { mark: TimelineMark }) {
  const left = `${mark.x * 100}%`;
  const top = LANE_Y[mark.lane];
  const { kind, entry } = mark;
  if (kind === 'prompt') {
    return (
      <span
        className="absolute size-2.5 -translate-1/2 rounded-full bg-primary ring-2 ring-card"
        style={{ left, top }}
      />
    );
  }
  if (kind === 'pr') {
    return (
      <span
        className="absolute size-3 -translate-1/2 rotate-45 rounded-[3px] bg-foreground ring-2 ring-card"
        style={{ left, top }}
      />
    );
  }
  if (kind === 'commit') {
    return (
      <span
        className="absolute h-3 w-[3px] -translate-1/2 rounded-full bg-foreground/70"
        style={{ left, top }}
      />
    );
  }
  if (kind === 'item') {
    return (
      <span
        className="absolute size-2 -translate-1/2 rounded-[2px] bg-muted-foreground/60"
        style={{ left, top }}
      />
    );
  }
  // test, build, check
  return (
    <span
      className={cn(
        'absolute size-2 -translate-1/2 rounded-full',
        entry.status === 'failed'
          ? 'bg-destructive'
          : entry.status === 'passed'
            ? 'bg-busy'
            : 'bg-muted-foreground/40',
      )}
      style={{ left, top }}
    />
  );
}

function describe(entry: TimelineEntry): string {
  const what =
    entry.kind === 'item' && entry.itemKind
      ? `Published a ${KIND_LABEL[entry.itemKind].toLowerCase()}`
      : WHAT[entry.kind];
  const result = entry.status && entry.status !== 'unknown' ? ` (${entry.status})` : '';
  const runs = entry.runs > 1 ? `, ${entry.runs} runs` : '';
  return `${what ?? entry.kind}${result}${runs}${entry.text ? `: ${entry.text}` : ''}`;
}

/**
 * The session's work at a glance: prompts, commits and pull requests, checks
 * and published items on one track, the long pauses folded into narrow breaks.
 * The Activity row below lists every entry.
 */
export function TimelineStrip({ activity }: { activity: ActivityResponse | undefined }) {
  const now = useNow();
  const [hover, setHover] = useState<TimelineMark | null>(null);
  const layout = activity ? layoutTimeline(activity.timeline) : null;

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!layout) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    setHover(nearestMark(layout.marks, x, 12 / rect.width));
  };

  // A fixed height whatever arrives, so nothing below moves.
  if (!activity) {
    return (
      <div className="mt-5 h-[4.25rem]" role="status" aria-label="Reading the timeline">
        <Skeleton className="h-11 w-full rounded-xl" />
      </div>
    );
  }
  if (!layout || layout.marks.length === 0) {
    return (
      <p className="mt-5 flex h-[4.25rem] items-center rounded-xl bg-fill px-4 text-muted-foreground text-sm">
        {activity.state === 'missing'
          ? 'No transcript of this session on this machine, so no timeline.'
          : activity.state === 'indexing'
            ? 'Reading the transcript…'
            : 'Nothing on the timeline yet.'}
      </p>
    );
  }
  const counts = {
    prompts: layout.marks.filter((m) => m.kind === 'prompt').length,
    commits: layout.marks.filter((m) => m.kind === 'commit').length,
  };
  return (
    <figure className="mt-5 h-[4.25rem]" aria-label="Timeline">
      <div
        role="img"
        aria-label={`Timeline from ${stamp(layout.start, now)} to ${stamp(layout.end, now)}: ${counts.prompts} prompts and ${counts.commits} commits; ${layout.breaks.length} long pauses folded.`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        className="relative h-11 rounded-xl bg-fill px-2"
      >
        <div className="relative h-full">
          {/* The lanes: the owner's prompts on top, the work in the middle, checks and items below. */}
          {LANE_Y.map((y) => (
            <span
              key={y}
              aria-hidden="true"
              className="absolute inset-x-0 h-px bg-border"
              style={{ top: y }}
            />
          ))}
          {layout.breaks.map((b) => (
            <span
              key={b.x}
              aria-hidden="true"
              title={`${duration(b.ms)} without activity`}
              className="absolute inset-y-0 w-1.5 -translate-x-1/2 bg-card"
              style={{ left: `${b.x * 100}%` }}
            />
          ))}
          {layout.marks.map((mark, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: marks never reorder; several share a moment
            <Mark key={i} mark={mark} />
          ))}
          {hover && (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 w-px bg-ring"
              style={{ left: `${hover.x * 100}%` }}
            />
          )}
        </div>
      </div>
      <figcaption className="mt-1.5 flex items-center gap-4 text-muted-foreground text-xs">
        <span className="shrink-0 tabular-nums">{stamp(layout.start, now)}</span>
        <span className="min-w-0 flex-1 truncate text-center text-foreground" aria-live="polite">
          {hover ? (
            <>
              <span className="text-muted-foreground">{stamp(hover.entry.at, now)} · </span>
              {describe(hover.entry)}
            </>
          ) : (
            <span className="text-muted-foreground max-lg:hidden">
              <Key className="bg-primary" /> your prompts{' '}
              <Key className="h-2.5 w-[3px] bg-foreground/70" /> commits{' '}
              <Key className="rotate-45 rounded-[2px] bg-foreground" /> pull requests{' '}
              <Key className="bg-busy" /> checks passed <Key className="bg-destructive" /> failed
            </span>
          )}
        </span>
        <span className="shrink-0 tabular-nums">{stamp(layout.end, now)}</span>
      </figcaption>
    </figure>
  );
}

function Key({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('ml-2 inline-block size-2 rounded-full align-middle', className)}
    />
  );
}
