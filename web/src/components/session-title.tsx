import type { DisplayTitle } from '@/lib/names';
import { cn } from '@/lib/utils';

/** The ticket in bold, then the name; the ticket is never repeated inside the name. */
export function SessionTitle({
  title,
  ticketClassName,
}: {
  title: DisplayTitle;
  ticketClassName?: string;
}) {
  return (
    <>
      {title.ticket && (
        <>
          <span className={cn('mr-0.5 font-semibold', ticketClassName)}>{title.ticket}</span>{' '}
        </>
      )}
      {title.name}
    </>
  );
}
