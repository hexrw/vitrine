// What was refused, grouped by what was tried, newest first: each group a line that opens onto every
// time it happened, with who refused and why in their own words. On a session's page and on the page
// across sessions, where each line says its session.
import { refuserName } from '@shared/blocked-words';
import type { BlockedEvent } from '@shared/types';
import { useId, useState } from 'react';
import { GROUP_ROWS, UNDER_ROW } from '@/components/group-list';
import { Line, lineClass } from '@/components/line';
import { StateShape } from '@/components/state-shape';
import { type BlockedGroup, groupEvents } from '@/lib/blocked';
import { ago, stamp } from '@/lib/format';
import { REFUSED } from '@/lib/glossary-blocked';
import { shortAgo } from '@/lib/terminal-list';

function Row({
  group: g,
  session,
  now,
}: {
  group: BlockedGroup;
  session: string | null;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const under = useId();
  const second = [session, g.by, g.reason].filter(Boolean).join(' · ');
  return (
    <li data-refused={g.what}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={under}
        title={g.what}
        onClick={() => setOpen((o) => !o)}
        className={lineClass({ two: true, open })}
      >
        <Line
          mark={
            <StateShape
              shape={g.lifted ? 'done' : 'idle'}
              label={g.lifted ? REFUSED.through : REFUSED.stands}
            />
          }
          second={second}
          wrap={open}
          facts={
            <>
              {g.count > 1 && <span>{REFUSED.times(g.count)}</span>}
              <time title={stamp(g.at, now)}>{shortAgo(g.at, now)}</time>
            </>
          }
        >
          <span className="sr-only">{g.lifted ? REFUSED.through : REFUSED.stands}: </span>
          {g.what}
        </Line>
      </button>
      <div id={under} hidden={!open} className={UNDER_ROW}>
        {open && (
          <ol aria-label={REFUSED.details} className="grid gap-2 text-sm">
            {g.events.map((e) => (
              <li key={e.id} className="grid gap-0.5">
                <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
                  <span title={stamp(e.at, now)}>{ago(e.at, now)}</span>
                  <span>{refuserName(e)}</span>
                  {e.liftedAt !== null && (
                    <span>
                      {REFUSED.through} {ago(e.liftedAt, now)}
                    </span>
                  )}
                </p>
                {e.reason && (
                  <p className="max-w-[75ch] whitespace-pre-wrap break-words">{e.reason}</p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </li>
  );
}

export function BlockedGroups({
  events,
  now,
  titles,
}: {
  events: readonly BlockedEvent[];
  now: number;
  /** What each session is called, where the list is of several. */
  titles?: ReadonlyMap<string, string>;
}) {
  const groups = groupEvents(events, { perSession: titles !== undefined });
  return (
    <ul className={GROUP_ROWS}>
      {groups.map((g) => (
        <Row
          key={g.key}
          group={g}
          session={titles?.get(g.events[0]?.sessionId ?? '') ?? null}
          now={now}
        />
      ))}
    </ul>
  );
}
