import { StatusDot } from '@/components/status-dot';
import { VirtualStack } from '@/components/virtual-stack';
import { type BoardEntry, byStatus, STATUS_LABEL, STATUSES } from '@/lib/board';
import { EntryCard } from './entry-card';

// Card body without pictures, and the picture frame's share of the width (16:10).
const BODY_HEIGHT = 92;
const COVER_RATIO = 10 / 16;

const estimate = (entry: BoardEntry, width: number) =>
  BODY_HEIGHT + (entry.covers.length > 0 ? width * COVER_RATIO : 0) + (entry.waitingFor ? 26 : 0);

const keyOf = (entry: BoardEntry) => entry.key;

const EMPTY: Record<BoardEntry['status'], string> = {
  waiting: 'Nothing waits on you.',
  busy: 'No session is working.',
  idle: 'No idle session.',
  ended: 'No ended session.',
};

/** Ways to scroll a lane's row into view, by lane: a status, or "list". */
export type Reveal = Map<string, (index: number) => void>;

/** One column per status, what waits on you first; long columns render only what is in view. */
export function BoardColumns({
  entries,
  now,
  reveal,
}: {
  entries: BoardEntry[];
  now: number;
  reveal: Reveal;
}) {
  const columns = byStatus(entries);
  return (
    <div className="grid items-start gap-6 md:grid-cols-2 xl:grid-cols-4">
      {STATUSES.map((status) => {
        const list = columns[status];
        const headingId = `column-${status}`;
        return (
          <section key={status} aria-labelledby={headingId} data-lane={status} className="min-w-0">
            <h2 id={headingId} className="mb-3 flex h-6 items-center gap-2 font-semibold text-sm">
              <StatusDot status={status} />
              {STATUS_LABEL[status]}
              <span className="font-normal text-muted-foreground">{list.length}</span>
            </h2>
            {list.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-2.5 text-muted-foreground">
                {EMPTY[status]}
              </p>
            ) : (
              <VirtualStack
                items={list}
                getKey={keyOf}
                estimateSize={estimate}
                gap={12}
                renderItem={(entry) => <EntryCard entry={entry} now={now} />}
                register={(scroll) => {
                  if (scroll) reveal.set(status, scroll);
                  else reveal.delete(status);
                }}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
