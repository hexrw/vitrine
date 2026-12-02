import { StatusDot } from '@/components/status-dot';
import { VirtualStack } from '@/components/virtual-stack';
import { type BoardEntry, byStatus, STATUS_LABEL, STATUSES } from '@/lib/board';
import { EntryCard } from './entry-card';

// Card body without pictures, and the picture frame's share of the width (16:10).
const BODY_HEIGHT = 96;
const COVER_RATIO = 10 / 16;

const estimate = (entry: BoardEntry, width: number) =>
  BODY_HEIGHT + (entry.covers.length > 0 ? width * COVER_RATIO : 0) + (entry.waitingFor ? 22 : 0);

const keyOf = (entry: BoardEntry) => entry.key;

/** One column per status; long columns render only what is in view. */
export function BoardColumns({ entries, now }: { entries: BoardEntry[]; now: number }) {
  const columns = byStatus(entries);
  return (
    <div className="grid items-start gap-x-[18px] gap-y-8 px-4 pt-5 pb-16 sm:px-6 md:grid-cols-2 xl:grid-cols-4">
      {STATUSES.map((status) => {
        const list = columns[status];
        const headingId = `column-${status}`;
        return (
          <section key={status} aria-labelledby={headingId} className="min-w-0">
            <h2 id={headingId} className="mb-3 flex items-baseline gap-2 font-semibold text-base">
              <StatusDot status={status} className="self-center" />
              {STATUS_LABEL[status]}
              <span className="font-normal text-muted-foreground">{list.length}</span>
            </h2>
            {list.length === 0 ? (
              <p className="text-muted-foreground">None</p>
            ) : (
              <VirtualStack
                items={list}
                getKey={keyOf}
                estimateSize={estimate}
                renderItem={(entry) => <EntryCard entry={entry} now={now} />}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
