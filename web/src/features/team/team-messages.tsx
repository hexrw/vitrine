// What the owner and the sessions of a team wrote to one another, on its page (docs/teams.md,
// "Messages, tasks and reports"): the newest first, one press as one row, who wrote to whom, the
// text, and in words what became of it (lib/team-messages.ts).
import type { TeamMessage } from '@shared/types';
import { type ReactNode, useState } from 'react';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { stamp } from '@/lib/format';
import { TEAM_MESSAGE } from '@/lib/glossary-team-messages';
import { FIRST_ROWS, isLongText, type MessageRow, messageRows } from '@/lib/team-messages';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

export function TeamMessages({
  messages,
  now,
}: {
  messages: readonly TeamMessage[];
  now: number;
}): ReactNode {
  const [all, setAll] = useState(false);
  const rows = messageRows(messages);
  const earlier = rows.length - FIRST_ROWS;
  return (
    <section aria-labelledby="team-messages" data-team-section="messages" className="mt-6">
      <h2 id="team-messages" className={GROUP_HEADING}>
        {TEAM_MESSAGE.title}
      </h2>
      {rows.length === 0 ? (
        <p className={GROUP_NOTE}>{TEAM_MESSAGE.none}</p>
      ) : (
        <ul className={GROUP}>
          {(all ? rows : rows.slice(0, FIRST_ROWS)).map((row) => (
            <li key={row.id}>
              <Message row={row} now={now} />
            </li>
          ))}
        </ul>
      )}
      {earlier > 0 && (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={all}
          className="mt-1 text-muted-foreground pointer-coarse:h-11"
          onClick={() => setAll(!all)}
        >
          {all ? TEAM_MESSAGE.less : TEAM_MESSAGE.earlier(earlier)}
        </Button>
      )}
    </section>
  );
}

function Message({ row, now }: { row: MessageRow; now: number }) {
  const [whole, setWhole] = useState(false);
  const long = isLongText(row.text);
  return (
    <article
      data-team-message={row.kind}
      // Its mark and its words stand under the cards' own.
      className="grid grid-cols-[var(--session-icon)_minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 px-[calc(var(--session-pad)-var(--group-inset))] py-2 text-sm"
    >
      <span className="grid h-5 place-items-center">
        {row.shape && <StateShape shape={row.shape} />}
      </span>
      <h3 className="min-w-0 break-words text-muted-foreground">
        <span className="font-medium text-foreground">{row.from}</span>{' '}
        {TEAM_MESSAGE.said[row.kind]} <span className="font-medium text-foreground">{row.to}</span>
      </h3>
      <time
        dateTime={new Date(row.at).toISOString()}
        title={stamp(row.at, now)}
        className="fact leading-5"
      >
        {shortAgo(row.at, now)}
      </time>
      <div className="col-start-2 col-end-4 grid min-w-0 max-w-prose justify-items-start gap-0.5">
        <p
          className={cn(
            'w-full whitespace-pre-wrap [overflow-wrap:anywhere]',
            long && !whole && 'line-clamp-4',
          )}
        >
          {row.text}
        </p>
        {long && (
          <button
            type="button"
            aria-expanded={whole}
            data-touch=""
            onClick={() => setWhole(!whole)}
            className="rounded-sm text-link text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring phone:text-sm"
          >
            {whole ? TEAM_MESSAGE.less : TEAM_MESSAGE.more}
          </button>
        )}
        {row.outcomes.map((words) => (
          <p
            key={words}
            data-team-outcome=""
            className="text-muted-foreground text-xs [overflow-wrap:anywhere] phone:text-sm"
          >
            {words}
          </p>
        ))}
      </div>
    </article>
  );
}
