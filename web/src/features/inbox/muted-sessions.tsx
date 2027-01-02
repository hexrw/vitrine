// Settings: the sessions a setting names, by title, each with Remove: those whose notifications
// arrive read (Inbox), and those whose permission prompts wait however long the owner is away
// (Permission prompts). One that is gone is not listed; the server takes it off the setting itself.
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { hostedSessionsQuery } from '@/api/hosted';
import { boardQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { INBOX } from '@/lib/glossary-inbox';
import { SETTINGS } from '@/lib/glossary-settings';
import { hostedTitle } from '@/lib/hosted';
import { titleText } from '@/lib/names';

interface ChosenProps {
  ids: readonly string[];
  /** The sessions still chosen, and the title of the one taken off. */
  onChange: (ids: string[], title: string) => void;
}

function ChosenSessions({
  sessions,
  ids,
  onChange,
  none,
  remove,
  removeOf,
}: ChosenProps & {
  sessions: readonly { id: string; title: string }[];
  none: string;
  remove: string;
  removeOf: (title: string) => string;
}) {
  const chosen = sessions.filter((s) => ids.includes(s.id));
  if (chosen.length === 0) return <p className="text-muted-foreground">{none}</p>;
  return (
    <ul className="grid w-72 max-w-full gap-1" data-muted-sessions="">
      {chosen.map(({ id, title }) => (
        <li key={id} className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate" title={title}>
            {title}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            aria-label={removeOf(title)}
            title={remove}
            onClick={() =>
              onChange(
                ids.filter((of) => of !== id),
                title,
              )
            }
          >
            <X aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function MutedSessions(props: ChosenProps) {
  const sessions = useQuery({ ...boardQuery, select: (board) => board.sessions }).data ?? [];
  return (
    <ChosenSessions
      {...props}
      sessions={sessions.map((s) => ({ id: s.id, title: titleText(s) }))}
      none={INBOX.noneMuted}
      remove={INBOX.unmuteSession}
      removeOf={INBOX.unmuteOf}
    />
  );
}

/** The sessions Vitrine runs whose prompts are not declined while the owner is away. */
export function LeftWaiting(props: ChosenProps) {
  const sessions = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  return (
    <ChosenSessions
      {...props}
      sessions={sessions.map((s) => ({ id: s.id, title: hostedTitle(s) }))}
      none={SETTINGS.leftWaiting.none}
      remove={SETTINGS.leftWaiting.remove}
      removeOf={SETTINGS.leftWaiting.removeOf}
    />
  );
}
