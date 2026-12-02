import { KindCounts } from '@/components/kind-counts';
import { SessionTitle } from '@/components/session-title';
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
      className="block overflow-hidden rounded-md border bg-card text-card-foreground no-underline hover:border-border-strong motion-safe:transition-colors"
    >
      <Covers keys={entry.covers} />
      <div className="grid gap-1 px-3 pt-2.5 pb-[11px]">
        <h3
          className={cn(
            'line-clamp-3 break-words leading-[1.3]',
            hasPictures ? 'font-semibold' : 'font-medium',
          )}
        >
          <SessionTitle title={entryTitle(entry)} />
        </h3>
        {entry.status === 'waiting' && entry.waitingFor && (
          <p className="justify-self-start rounded-sm bg-waiting-wash px-2 text-foreground text-sm">
            {entry.waitingFor}
          </p>
        )}
        <KindCounts counts={entry.counts} />
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-sm">
          {entry.kind === 'ticket' && <span>{sessionsLabel(entry.sessions.length)}</span>}
          {entry.project && <span>{entry.project}</span>}
          <span>{ago(entry.lastActive, now)}</span>
          {entry.archived && <span>Hidden</span>}
        </p>
      </div>
    </EntryLink>
  );
}
