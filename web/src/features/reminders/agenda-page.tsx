import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { remindersQuery } from '@/api/reminders';
import { EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { groupAgenda } from '@/lib/agenda';
import { weekStart } from '@/lib/format-when';
import { TODO_PAGE } from '@/lib/glossary';
import { AGENDA_PAGE, REMINDERS } from '@/lib/glossary-reminders';
import { openRemind } from './remind-store';
import { ReminderList } from './reminder-rows';

/**
 * The agenda: what is coming, overdue first, then today, tomorrow, this week and later, with Done,
 * Snooze, Edit and Cancel on each row. The page the calendar's month, week and day views join.
 */
export function AgendaPage() {
  useDocumentTitle(AGENDA_PAGE);
  const now = useNow();
  const { data, isPending } = useQuery(remindersQuery);
  const groups = groupAgenda(data?.items ?? [], now, weekStart());
  return (
    <PageFrame
      crumb={AGENDA_PAGE}
      underBoard={false}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => openRemind({ kind: 'event' })}>
            {REMINDERS.newEvent}
          </Button>
          <Button size="sm" onClick={() => openRemind()}>
            {REMINDERS.remindMe}
          </Button>
        </div>
      }
    >
      <PageTitle>{AGENDA_PAGE}</PageTitle>
      <p className="mt-1 max-w-[70ch] text-muted-foreground">
        {REMINDERS.description}{' '}
        <Link to="/todo" className="no-underline hover:underline">
          {TODO_PAGE}
        </Link>
      </p>
      <div className="mt-5 grid gap-4" data-page-list="">
        {isPending ? (
          <Skeleton className="h-24 rounded-2xl" />
        ) : groups.length === 0 ? (
          <EmptyState title={REMINDERS.empty} />
        ) : (
          groups.map((g) => (
            <ReminderList key={g.key} items={g.items} now={now} label={REMINDERS.groups[g.key]} />
          ))
        )}
      </div>
      <p className="mt-4 text-muted-foreground text-xs">{REMINDERS.keys}</p>
    </PageFrame>
  );
}
