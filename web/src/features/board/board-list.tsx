import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useRef } from 'react';
import { KindCounts } from '@/components/kind-counts';
import { SessionTitle } from '@/components/session-title';
import { StatusDot } from '@/components/status-dot';
import { useScrollMargin } from '@/hooks/use-scroll-margin';
import { type BoardEntry, STATUS_LABEL } from '@/lib/board';
import { ago } from '@/lib/format';
import { EntryLink } from './entry-link';
import { entryTitle, sessionsLabel } from './entry-title';

const ROW_HEIGHT = 41;
const cell = 'border-b px-3 py-2 align-top';

/** Every entry as a table row; only the rows near the viewport are rendered. */
export function BoardList({ entries, now }: { entries: BoardEntry[]; now: number }) {
  // TanStack Virtual hands back a mutable instance; the compiler must not memoize around it.
  'use no memo';
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const scrollMargin = useScrollMargin(bodyRef);
  const virtualizer = useWindowVirtualizer({
    count: entries.length,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => entries[index]?.key ?? index,
    overscan: 12,
    scrollMargin,
  });
  const rows = virtualizer.getVirtualItems();
  const first = rows[0];
  const last = rows[rows.length - 1];
  const padTop = first ? first.start - scrollMargin : 0;
  const padBottom = last ? virtualizer.getTotalSize() - (last.end - scrollMargin) : 0;

  return (
    <div className="px-4 pt-3 pb-16 sm:px-6">
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-muted-foreground text-sm">
              <th scope="col" className={`${cell} font-semibold`}>
                Status
              </th>
              <th scope="col" className={`${cell} font-semibold`}>
                Session
              </th>
              <th scope="col" className={`${cell} font-semibold max-sm:hidden`}>
                Project
              </th>
              <th scope="col" className={`${cell} font-semibold`}>
                Shown
              </th>
              <th scope="col" className={`${cell} font-semibold`}>
                Last active
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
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
                  className="[&:last-child>td]:border-b-0"
                >
                  <td className={`${cell} whitespace-nowrap`}>
                    <span className="inline-flex items-center gap-1.5">
                      <StatusDot status={entry.status} />
                      {STATUS_LABEL[entry.status]}
                    </span>
                  </td>
                  <td className={`${cell} min-w-[14rem]`}>
                    <EntryLink
                      entry={entry}
                      className="font-medium text-foreground no-underline hover:underline"
                    >
                      <SessionTitle title={entryTitle(entry)} />
                    </EntryLink>
                    {entry.kind === 'ticket' && (
                      <span className="ml-2 text-muted-foreground text-sm">
                        {sessionsLabel(entry.sessions.length)}
                      </span>
                    )}
                    {entry.status === 'waiting' && entry.waitingFor && (
                      <span className="ml-2 rounded-sm bg-waiting-wash px-1.5 text-sm">
                        {entry.waitingFor}
                      </span>
                    )}
                  </td>
                  <td className={`${cell} text-muted-foreground max-sm:hidden`}>{entry.project}</td>
                  <td className={`${cell} whitespace-nowrap text-muted-foreground`}>
                    <KindCounts counts={entry.counts} className="flex-nowrap" />
                  </td>
                  <td className={`${cell} whitespace-nowrap text-muted-foreground`}>
                    {ago(entry.lastActive, now)}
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
