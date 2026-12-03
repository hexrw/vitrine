import type { AskedQuestion, NeedsBrief, NeedsYou } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { decisionsQuery } from '@/api/queries';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { stamp } from '@/lib/format';
import { NEEDS_TITLE, needsLine, toolName, waitedFor } from '@/lib/needs';

const Markdown = lazy(loadMarkdown);

const QUESTIONS_SHOWN = 2;

function Question({ q }: { q: AskedQuestion }) {
  return (
    <li className="grid gap-1.5">
      <p className="leading-5">
        {q.header && <span className="mr-1.5 font-semibold">{q.header}</span>}
        {q.question}
        {q.multiSelect && <span className="text-xs opacity-80"> (any number)</span>}
      </p>
      {q.options.length > 0 && (
        <ul className="grid gap-1 sm:grid-cols-2" aria-label="Its options">
          {q.options.map((o) => (
            <li
              key={o.label}
              className="rounded-lg bg-white/65 px-2.5 py-1.5 text-foreground text-sm leading-5 dark:bg-black/25"
            >
              <span className="font-medium">{o.label}</span>
              {o.description && (
                <span className="line-clamp-2 text-muted-foreground text-xs leading-4">
                  {o.description}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Detail({ needs }: { needs: NeedsYou }) {
  const [all, setAll] = useState(false);
  const [plan, setPlan] = useState(false);
  if (needs.kind === 'question' && needs.questions.length > 0) {
    const shown = all ? needs.questions : needs.questions.slice(0, QUESTIONS_SHOWN);
    const more = needs.questions.length - shown.length;
    return (
      <>
        <ol className="grid gap-3">
          {shown.map((q) => (
            <Question key={q.question} q={q} />
          ))}
        </ol>
        {(more > 0 || all) && (
          <button
            type="button"
            onClick={() => setAll((a) => !a)}
            className="justify-self-start rounded-sm font-medium text-sm underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {all ? 'Fewer questions' : `${more} more ${more === 1 ? 'question' : 'questions'}`}
          </button>
        )}
      </>
    );
  }
  if (needs.kind === 'permission' && (needs.tool || needs.action)) {
    return (
      <div className="grid gap-1">
        {needs.tool && <p className="font-medium">{toolName(needs.tool)}</p>}
        {needs.action && (
          <code className="block whitespace-pre-wrap rounded-lg bg-white/65 px-2.5 py-1.5 font-mono text-foreground text-xs leading-5 [overflow-wrap:anywhere] dark:bg-black/25">
            {needs.action}
          </code>
        )}
      </div>
    );
  }
  if (needs.kind === 'plan' && needs.plan) {
    return (
      <div className="grid gap-2">
        <p className="leading-5">{needs.text}</p>
        <button
          type="button"
          aria-expanded={plan}
          onClick={() => setPlan((p) => !p)}
          className="justify-self-start rounded-sm font-medium text-sm underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {plan ? 'Hide the plan' : 'Read the plan'}
        </button>
        {plan && (
          <Suspense fallback={null}>
            <Markdown
              text={needs.plan}
              className="max-h-[60vh] overflow-y-auto rounded-xl bg-white/65 px-4 py-3 text-foreground text-sm dark:bg-black/25"
            />
          </Suspense>
        )}
      </div>
    );
  }
  return needs.kind === 'input' ? null : <p className="leading-5">{needs.text}</p>;
}

/**
 * What a waiting session asks, in the overview: the badge says what kind of
 * wait it is and since when; the questions with their options, the permission
 * asked for, or the plan to approve, under it. A wait Claude Code gave no
 * detail for says plainly that it waits for input.
 */
export function NeedsYouOverview({
  sessionId,
  brief,
  waitingFor,
}: {
  sessionId: string;
  /** The board's one line, shown until the full request arrives. */
  brief: NeedsBrief | null;
  waitingFor: string | null;
}) {
  const now = useNow();
  const { data } = useQuery(decisionsQuery(sessionId));
  const needs = data?.needs ?? null;
  const kind = needs?.kind ?? brief?.kind ?? null;
  const since = needs?.since ?? brief?.since ?? null;
  const waited = waitedFor(since, now);
  const title = kind ? NEEDS_TITLE[kind] : needsLine(null, waitingFor);
  const detail = needs && needs.kind !== 'input' ? <Detail needs={needs} /> : null;
  return (
    <>
      <Badge variant="waiting" className="gap-1.5 whitespace-normal text-left text-[13px]">
        <StatusDot status="waiting" className="size-2" />
        {title}
        {waited && (
          <span className="font-normal" title={since ? `Since ${stamp(since, now)}` : undefined}>
            · {waited}
          </span>
        )}
      </Badge>
      {detail && (
        <section
          aria-label="What it asks you"
          className="order-last grid w-full gap-2.5 rounded-xl bg-waiting-wash px-4 py-3 text-sm text-waiting-ink"
        >
          {detail}
        </section>
      )}
    </>
  );
}
