// What the owner answered a session, on its page: one line to open, then each question with the
// answer that stands, where and when it was given, the answers before it, and Change answer or why
// there is none; a search once there are more than a few.
import type { AnswerTarget } from '@shared/answers';
import type { GivenAnswer } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { givenQuery } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ROW_BODY, ROW_TRIGGER } from '@/features/session/row-look';
import { useNow } from '@/hooks/use-now';
import { filterGiven, givenWhere } from '@/lib/change-answer';
import { ago, stamp } from '@/lib/format';
import { CHANGE, GIVEN } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';
import { ChangeAnswer } from './change-answer';
import { useWantedChange } from './change-wanted';

/** How many show before Show all, and from how many on there is a search. */
const SHOWN = 5;

/** A row of the open list: its words under the name's. */
const ROW = cn(ROW_BODY, 'py-2.5');

function GivenRow({
  given,
  target,
  now,
}: {
  given: GivenAnswer;
  target: AnswerTarget;
  now: number;
}) {
  const { question: q, kind, ref, at, fixed } = given;
  const where = givenWhere(q);
  return (
    <li data-given={given.id} className={cn(ROW, 'grid min-w-0 gap-1 text-sm')}>
      <p className="font-medium [overflow-wrap:anywhere]">{q.text}</p>
      {q.answer && (
        <p className="line-clamp-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{q.answer}</p>
      )}
      <p className="text-muted-foreground text-xs">
        {[ref, GIVEN.kind[kind], q.change ? CHANGE.changed : null, where]
          .filter(Boolean)
          .join(' · ')}
        {' · '}
        <time title={stamp(at, now)}>{ago(at, now)}</time>
      </p>
      {q.closedWhy && <p className="text-muted-foreground text-xs">{q.closedWhy}</p>}
      <ChangeAnswer question={q} target={target} fixed={fixed} />
    </li>
  );
}

/** The answers the owner gave this session; nothing while there are none. */
export function SessionAnswered({ sessionId }: { sessionId: string }) {
  const now = useNow();
  const { data } = useQuery(givenQuery(sessionId));
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const panelId = useId();
  const items = data?.items ?? [];
  // Change answer chosen in a menu of this page, or of another: the answer's row shows its form.
  const wanted = useWantedChange();
  const here = wanted !== null && items.some((g) => g.id === wanted);
  useEffect(() => {
    if (!here) return;
    setQuery('');
    setAll(true);
    setOpen(true);
  }, [here]);
  if (items.length === 0) return null;
  const found = filterGiven(items, query);
  const shown = all || query.trim() ? found : found.slice(0, SHOWN);
  return (
    <section data-session-answered="" aria-label={GIVEN.title} className="grouped grouped-rows">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          className={ROW_TRIGGER}
        >
          <ChevronRight
            aria-hidden="true"
            className="size-3 shrink-0 text-muted-foreground group-aria-expanded/row:rotate-90"
          />
          <span className="shrink-0 type-section">{GIVEN.title}</span>
          <span className="ml-auto min-w-0 truncate text-muted-foreground text-xs">
            {GIVEN.count(items.length)}
          </span>
        </button>
      </h3>
      <div id={panelId} hidden={!open} className="grouped-rows">
        {open && (
          <>
            {items.length > SHOWN && (
              <div className={ROW}>
                <Input
                  type="search"
                  value={query}
                  aria-label={GIVEN.search}
                  placeholder={GIVEN.search}
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-8 max-w-xs phone:h-11 phone:max-w-none"
                />
              </div>
            )}
            {found.length === 0 ? (
              <p className={cn(ROW, 'text-muted-foreground text-sm')}>{GIVEN.none}</p>
            ) : (
              <ul
                aria-label={GIVEN.title}
                className="grouped-rows sm:[--group-line-start:calc(var(--group-pad)+1.25rem)]"
              >
                {shown.map((given) => (
                  <GivenRow
                    key={given.id}
                    given={given}
                    target={data?.session ?? { hostedId: null }}
                    now={now}
                  />
                ))}
              </ul>
            )}
            {!query.trim() && items.length > SHOWN && (
              <div className={cn(ROW, 'py-1.5')}>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setAll(!all)}
                  className="-ml-2 phone:h-11"
                >
                  {all ? GIVEN.fewer : GIVEN.all(items.length)}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
