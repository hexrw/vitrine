import { KindCounts } from '@/components/kind-counts';
import { SessionTitle } from '@/components/session-title';
import { Badge } from '@/components/ui/badge';
import type { BoardEntry } from '@/lib/board';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Covers } from './covers';
import { EntryLink } from './entry-link';
import { entryTitle, sessionsLabel } from './entry-title';

/**
 * One session, or one ticket's sessions, on the board. A card with pictures
 * shows them; a card without stays compact, so size means "something to see".
 */
export function EntryCard({ entry, now }: { entry: BoardEntry; now: number }) {
  const hasPictures = entry.covers.length > 0;
  return (
    <EntryLink
      entry={entry}
      className={cn(
        'press group block overflow-hidden rounded-2xl bg-card text-card-foreground no-underline shadow-card outline-none ring-1 ring-black/[0.05] hover:shadow-lift focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:ring-white/[0.07]',
        entry.status === 'waiting' && 'ring-2 ring-waiting/70 dark:ring-waiting/60',
      )}
    >
      <Covers keys={entry.covers} />
      <div className="grid gap-2 px-3.5 pt-3 pb-3">
        <h3
          className={cn(
            'line-clamp-2 break-words text-sm leading-5',
            hasPictures ? 'font-semibold' : 'font-medium',
          )}
        >
          <SessionTitle title={entryTitle(entry)} />
        </h3>
        {entry.status === 'waiting' && entry.waitingFor && (
          <Badge variant="waiting" className="max-w-full whitespace-normal text-left">
            {entry.waitingFor}
          </Badge>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground text-xs">
          <p className="flex min-w-0 flex-wrap gap-x-3">
            {entry.kind === 'ticket' && <span>{sessionsLabel(entry.sessions.length)}</span>}
            {entry.project && <span className="truncate">{entry.project}</span>}
            <span>{ago(entry.lastActive, now)}</span>
            {entry.archived && <span>Hidden</span>}
          </p>
          <KindCounts counts={entry.counts} className="text-xs" />
        </div>
      </div>
    </EntryLink>
  );
}
