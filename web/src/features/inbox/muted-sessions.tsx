// Settings, Inbox: the sessions whose notifications arrive read, by title, each with Remove. One
// that is gone from the board is not listed; the server takes it off the setting itself.
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { boardQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { INBOX } from '@/lib/glossary-inbox';
import { titleText } from '@/lib/names';

export function MutedSessions({
  ids,
  onChange,
}: {
  ids: readonly string[];
  /** The sessions still muted, and the title of the one taken off. */
  onChange: (ids: string[], title: string) => void;
}) {
  const sessions = useQuery({ ...boardQuery, select: (board) => board.sessions }).data ?? [];
  const muted = sessions.filter((s) => ids.includes(s.id));
  if (muted.length === 0) return <p className="text-muted-foreground">{INBOX.noneMuted}</p>;
  return (
    <ul className="grid w-72 max-w-full gap-1" data-muted-sessions="">
      {muted.map((s) => {
        const title = titleText(s);
        return (
          <li key={s.id} className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={title}>
              {title}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 text-muted-foreground"
              aria-label={INBOX.unmuteOf(title)}
              title={INBOX.unmuteSession}
              onClick={() =>
                onChange(
                  ids.filter((id) => id !== s.id),
                  title,
                )
              }
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
