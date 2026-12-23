import { useQuery } from '@tanstack/react-query';
import { remindersQuery } from '@/api/reminders';
import { EmptyLine } from '@/components/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { groupAgenda } from '@/lib/agenda';
import { weekStart } from '@/lib/format-when';
import { REMINDERS } from '@/lib/glossary-reminders';
import { ReminderList } from './reminder-rows';

/**
 * The agenda, the Calendar's first view: what is coming, overdue first, then today, tomorrow, this
 * week and later, with Done, Snooze, Edit and Cancel on each row.
 */
export function AgendaView({ now }: { now: number }) {
  const { data, isPending } = useQuery(remindersQuery);
  const groups = groupAgenda(data?.items ?? [], now, weekStart());
  return (
    <>
      <div className="grid gap-4" data-page-list="">
        {isPending ? (
          <Skeleton className="h-24 rounded-2xl" />
        ) : groups.length === 0 ? (
          <EmptyLine>{REMINDERS.empty}</EmptyLine>
        ) : (
          groups.map((g) => (
            <ReminderList key={g.key} items={g.items} now={now} label={REMINDERS.groups[g.key]} />
          ))
        )}
      </div>
      <p className="mt-4 text-muted-foreground text-xs">{REMINDERS.keys}</p>
    </>
  );
}
