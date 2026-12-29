// What the owner answered a session, on its page: one line to open, then each question with the
// answer that stands, where and when it was given, the answers before it, and Change answer or why
// there is none; a search once there are more than a few.
import type { AnswerTarget } from '@shared/answers';
import type { GivenAnswer } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { givenQuery } from '@/api/answers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useNow } from '@/hooks/use-now';
import { filterGiven, givenWhere } from '@/lib/change-answer';
import { ago, stamp } from '@/lib/format';
import { CHANGE, GIVEN } from '@/lib/glossary-todo';
import { cn } from '@/lib/utils';
import { ChangeAnswer } from './change-answer';
import { useWantedChange } from './change-wanted';

/** How many show before Show all, and from how many on there is a search. */
const SHOWN = 5;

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
    <li data-given={given.id} className="grid min-w-0 gap-1 py-2.5 text-sm">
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
export function SessionAnswered({
  sessionId,
  className,
}: {
  sessionId: string;
  className?: string;
}) {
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
    <section data-session-answered="" aria-label={GIVEN.title} className={cn('min-w-0', className)}>
      <h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          className="-ml-2 px-2 phone:h-11"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('transition-transform', !open && '-rotate-90')}
          />
          {GIVEN.title}
          <span className="font-normal text-muted-foreground">{GIVEN.count(items.length)}</span>
        </Button>
      </h3>
      <div id={panelId} hidden={!open}>
        {open && (
          <>
            {items.length > SHOWN && (
              <Input
                type="search"
                value={query}
                aria-label={GIVEN.search}
                placeholder={GIVEN.search}
                onChange={(event) => setQuery(event.target.value)}
                className="my-1.5 h-8 max-w-xs bg-background phone:h-11 phone:max-w-none"
              />
            )}
            {found.length === 0 ? (
              <p className="py-2 text-muted-foreground text-sm">{GIVEN.none}</p>
            ) : (
              <ul aria-label={GIVEN.title} className="grid divide-y">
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
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setAll(!all)}
                className="mb-1 phone:h-11"
              >
                {all ? GIVEN.fewer : GIVEN.all(items.length)}
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
