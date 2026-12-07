import { useQuery } from '@tanstack/react-query';
import { recordVersionsQuery } from '@/api/todo';
import { Skeleton } from '@/components/ui/skeleton';
import { RowError } from '@/features/session/insights/parts';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { DRAFT } from '@/lib/glossary-todo';
import { AUTHOR, historyOf } from '@/lib/todo';

/** A field's value, or a dash for none; long text keeps its lines. */
function Value({ text, field }: { text: string | null; field: string }) {
  if (text === null) return <span className="text-muted-foreground">none</span>;
  if (field === DRAFT || text.includes('\n')) {
    return (
      <span className="block max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-fill px-2 py-1">
        {text}
      </span>
    );
  }
  return <span className="break-words">{text}</span>;
}

/** Every version of an item, newest first, each with what it changed, who and when. */
export function TodoHistory({ recordId }: { recordId: string }) {
  const now = useNow();
  const { data, error, refetch } = useQuery(recordVersionsQuery(recordId));
  if (error) {
    return <RowError what="the history" error={error} onRetry={() => void refetch()} />;
  }
  if (!data) {
    return (
      <div role="status" aria-label="Loading the history" className="grid gap-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  return (
    <ol aria-label="Versions" className="grid gap-3 border-l-2 pl-3 text-sm">
      {historyOf(data.versions).map(({ version, changes }) => (
        <li key={version.n} className="grid gap-1">
          <p className="text-muted-foreground text-xs">
            <span className="font-medium text-foreground">Version {version.n}</span>,{' '}
            {AUTHOR[version.by] ?? version.by}, {ago(version.at, now)}
          </p>
          {changes.length === 0 ? (
            <p className="text-muted-foreground text-xs">Nothing it shows changed.</p>
          ) : (
            <dl className="grid gap-1">
              {changes.map((c) => (
                <div key={c.field} className="grid gap-0.5 sm:grid-cols-[8rem_1fr] sm:gap-3">
                  <dt className="text-muted-foreground">{c.field}</dt>
                  <dd className="min-w-0">
                    {version.n > 1 && c.before !== null && c.field !== DRAFT && (
                      <>
                        <del className="text-muted-foreground">{c.before}</del>{' '}
                        <span aria-hidden="true" className="text-muted-foreground">
                          to
                        </span>{' '}
                      </>
                    )}
                    <Value text={c.after} field={c.field} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </li>
      ))}
    </ol>
  );
}
