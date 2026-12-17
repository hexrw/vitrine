import type { AskedQuestion, NeedsBrief, NeedsYou, TodoDialog } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { decisionsQuery } from '@/api/page-queries';
import { StatusDot } from '@/components/status-dot';
import { Badge } from '@/components/ui/badge';
import { WaitingDialogBox } from '@/features/answers/waiting-dialog';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { toolName } from '@/lib/decisions';
import { stamp } from '@/lib/format';
import { ANSWER } from '@/lib/glossary-todo';
import { NEEDS_TITLE, needsLine, waitedFor } from '@/lib/needs';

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

function Detail({ needs, notHere }: { needs: NeedsYou; notHere: boolean }) {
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
        {/* Why its options are plain text: only the session's own terminal can answer it. */}
        {notHere && <p className="text-xs opacity-85">{ANSWER.dialogNotHere}</p>}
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
 * The state of a waiting session in the overview's first line: what kind of wait it is and
 * since when. The request itself is in the "Needs you" block (NeedsDetail).
 */
export function NeedsBadge({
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
  return (
    <Badge variant="waiting" className="gap-1.5 whitespace-normal text-left text-[0.8125rem]">
      <StatusDot status="waiting" className="size-2" />
      {title}
      {waited && (
        <span className="font-normal" title={since ? `Since ${stamp(since, now)}` : undefined}>
          · {waited}
        </span>
      )}
    </Badge>
  );
}

/**
 * What a waiting session asks, with To do's control for it (WaitingDialogBox): the chat view's
 * held request, the question dialog's answer box, or why only the session can answer it. Where
 * the board has no control, it says in full what is asked: the questions with their options,
 * the permission asked for, or the plan to approve; plainly that it waits when Claude Code gave
 * no detail.
 */
export function NeedsDetail({
  sessionId,
  dialog = null,
  hostedId,
}: {
  sessionId: string;
  /** The dialog as To do lists it (TodoResponse.dialogs); null while unknown or not listed. */
  dialog?: TodoDialog | null;
  /** The hosted session that runs it; null when Vitrine does not; undefined until known. */
  hostedId?: string | null;
}) {
  const { data } = useQuery(decisionsQuery(sessionId));
  const needs = data?.needs ?? null;
  const detail =
    !needs || needs.kind === 'input' ? (
      <p className="leading-5">It waits for your answer in Claude Code.</p>
    ) : (
      <Detail needs={needs} notHere={hostedId === null} />
    );
  if (!dialog) return detail;
  return (
    <WaitingDialogBox
      dialog={dialog}
      wait={detail}
      className="rounded-lg bg-card px-3 py-2.5 text-foreground"
    />
  );
}
