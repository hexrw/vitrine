import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Pin } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { KindCounts } from '@/components/kind-counts';
import { SessionTitle } from '@/components/session-title';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { pageVirtualizer } from '@/hooks/page-scroll';
import { useMarks } from '@/hooks/use-marks';
import { useScrollMargin } from '@/hooks/use-scroll-margin';
import { type BoardEntry, STATUS_LABEL } from '@/lib/board';
import { ago } from '@/lib/format';
import { needsLine } from '@/lib/needs';
import type { Reveal } from './card-grid';
import { CardMoreButton } from './card-menu-host';
import { cardTriggers } from './card-menu-store';
import { EntryLink } from './entry-link';
import { entryTitle, sessionsLabel } from './entry-title';
import { OwnMark } from './own-mark';

const ROW_HEIGHT = 41;
const cell = 'border-b px-3 py-2.5 align-top';

/** Every entry as a table row; only the rows near the viewport are rendered. */
export function BoardList({
  entries,
  now,
  reveal,
}: {
  entries: BoardEntry[];
  now: number;
  reveal: Reveal;
}) {
  // TanStack Virtual hands back a mutable instance; the compiler must not memoize around it.
  'use no memo';
  const markOf = useMarks().card;
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const scrollMargin = useScrollMargin(bodyRef);
  const virtualizer = useWindowVirtualizer({
    ...pageVirtualizer(),
    count: entries.length,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => entries[index]?.key ?? index,
    overscan: 12,
    scrollMargin,
  });
  useEffect(() => {
    reveal.set('list', {
      cols: 1,
      scrollTo: (index) => virtualizer.scrollToIndex(index, { align: 'auto' }),
    });
    return () => {
      reveal.delete('list');
    };
  }, [reveal, virtualizer]);
  const rows = virtualizer.getVirtualItems();
  const first = rows[0];
  const last = rows[rows.length - 1];
  const padTop = first ? first.start - scrollMargin : 0;
  const padBottom = last ? virtualizer.getTotalSize() - (last.end - scrollMargin) : 0;

  return (
    <div className="card overflow-x-auto">
      <div>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th scope="col" className={`${cell} font-normal`}>
                Status
              </th>
              <th scope="col" className={`${cell} font-normal`}>
                Session
              </th>
              <th scope="col" className={`${cell} font-normal max-sm:hidden`}>
                Project
              </th>
              <th scope="col" className={`${cell} font-normal`}>
                Shown
              </th>
              <th scope="col" className={`${cell} font-normal`}>
                Last active
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef} data-lane="list">
            {padTop > 0 && (
              <tr>
                <td colSpan={5} style={{ height: padTop, padding: 0 }} />
              </tr>
            )}
            {rows.map((row) => {
              const entry = entries[row.index];
              if (!entry) return null;
              return (
                <tr
                  key={row.key}
                  data-index={row.index}
                  ref={virtualizer.measureElement}
                  className="group hover:bg-fill [&:last-child>td]:border-b-0"
                  {...cardTriggers(entry)}
                >
                  <td className={`${cell} whitespace-nowrap`}>
                    <span className="inline-flex items-center gap-1.5">
                      <StatusDot status={entry.status} />
                      {STATUS_LABEL[entry.status]}
                    </span>
                  </td>
                  <td className={`${cell} min-w-[14rem]`}>
                    {entry.kind === 'session' && (
                      <span className="mr-2 inline-block align-[-3px]">
                        <OwnMark mark={markOf(entry.session)} className="size-4" />
                      </span>
                    )}
                    {entry.pinned && (
                      <Pin
                        aria-label="Pinned"
                        className="mr-1.5 inline size-3.5 fill-current align-[-2px] text-muted-foreground"
                      />
                    )}
                    {entry.unread && (
                      <span
                        role="img"
                        aria-label={entry.newItems > 0 ? `${entry.newItems} new` : 'Something new'}
                        className="mr-1.5 inline-block size-2 rounded-full bg-link align-middle"
                      />
                    )}
                    <EntryLink
                      entry={entry}
                      className="text-foreground no-underline hover:underline"
                    >
                      <SessionTitle title={entryTitle(entry)} />
                    </EntryLink>
                    {entry.kind === 'ticket' && (
                      <span className="ml-2 text-muted-foreground text-sm">
                        {sessionsLabel(entry.sessions.length)}
                      </span>
                    )}
                    {entry.status === 'waiting' && (
                      <Badge
                        variant="waiting"
                        className="ml-2 max-w-[28rem] align-middle"
                        title={needsLine(entry.needs, entry.waitingFor)}
                      >
                        <span className="truncate">{needsLine(entry.needs, entry.waitingFor)}</span>
                      </Badge>
                    )}
                    {entry.progress && entry.progress.total > 0 && (
                      <span
                        className="ml-2 text-muted-foreground text-xs tabular-nums"
                        title={`${entry.progress.done} of ${entry.progress.total} tasks done`}
                      >
                        {entry.progress.done}/{entry.progress.total} tasks
                      </span>
                    )}
                  </td>
                  <td className={`${cell} text-muted-foreground max-sm:hidden`}>{entry.project}</td>
                  <td className={`${cell} whitespace-nowrap text-muted-foreground`}>
                    <KindCounts counts={entry.counts} className="flex-nowrap text-xs" />
                  </td>
                  <td className={`${cell} relative whitespace-nowrap pr-10 text-muted-foreground`}>
                    {ago(entry.lastActive, now)}
                    <CardMoreButton
                      entry={entry}
                      className="top-1/2 right-1.5 -translate-y-1/2 hover:bg-accent pointer-coarse:right-0"
                    />
                  </td>
                </tr>
              );
            })}
            {padBottom > 0 && (
              <tr>
                <td colSpan={5} style={{ height: padBottom, padding: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
