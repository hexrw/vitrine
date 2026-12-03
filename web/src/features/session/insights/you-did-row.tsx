import type { AskedQuestion, HumanActionRecord, HumanDecision, WorkRecord } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { decisionsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { stamp } from '@/lib/format';
import { decisionVerb, toolName, type YouDidEntry, youDid } from '@/lib/needs';
import { cn } from '@/lib/utils';
import { RowError, RowLoading } from './parts';

const Markdown = lazy(loadMarkdown);

const CATEGORY: Record<HumanActionRecord['category'], string> = {
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  checked: 'Checked it yourself',
  manual: 'Did it by hand',
  supplied: 'Supplied it',
  instructed: 'Changed the plan',
  other: 'Did',
};

const RECORD_KIND: Record<WorkRecord['kind'], string> = {
  goal: 'the goal',
  criterion: 'a criterion',
  decision: 'a decision',
  verification: 'a check',
  untracked: 'a change outside git',
  question: 'a question',
  human: 'something you did',
};

/** Good, bad or neutral: the colour of the verb. */
function tone(decision: HumanDecision): string {
  if (decision.outcome === 'rejected' || decision.outcome === 'interrupted') {
    return 'text-destructive';
  }
  return 'text-foreground';
}

/** A dialog's questions with the answer given; the other options stay in grey. */
function Answers({ questions }: { questions: readonly AskedQuestion[] }) {
  return (
    <ul className="grid gap-2.5">
      {questions.map((q) => (
        <li key={q.question} className="grid gap-1">
          <p className="text-muted-foreground text-sm leading-5">
            {q.header && <span className="mr-1.5 font-medium text-foreground">{q.header}</span>}
            {q.question}
          </p>
          <p className="text-sm leading-5">
            <span className="text-muted-foreground">You chose </span>
            <span className="font-medium">{q.answer ?? 'nothing'}</span>
            {q.notes && <span className="text-muted-foreground"> and added: {q.notes}</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}

function PlanText({ plan }: { plan: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="-ml-2 text-link"
      >
        {open ? 'Hide the plan' : 'Read the plan'}
      </Button>
      {open && (
        <Suspense fallback={<RowLoading lines={4} label="Setting the plan" />}>
          <Markdown
            text={plan}
            className="mt-1 rounded-xl bg-muted/50 px-4 py-3 text-sm dark:bg-white/[0.03]"
          />
        </Suspense>
      )}
    </div>
  );
}

function DecisionEntry({ decision, now }: { decision: HumanDecision; now: number }) {
  const verb = decisionVerb(decision);
  const tool = toolName(decision.tool);
  return (
    <div className="grid gap-1.5">
      <p className="flex flex-wrap items-baseline gap-x-2 leading-5">
        <span className={cn('font-semibold', tone(decision))}>{verb}</span>
        {decision.kind === 'permission' && tool && (
          <span className="text-muted-foreground text-sm">{tool}</span>
        )}
        {decision.bySubagent && (
          <span className="text-muted-foreground text-xs">asked by a subagent</span>
        )}
        <span className="ml-auto text-muted-foreground text-xs tabular-nums">
          {stamp(decision.at ?? decision.askedAt, now)}
        </span>
      </p>
      {decision.kind === 'question' && decision.questions.length > 0 ? (
        <Answers questions={decision.questions} />
      ) : decision.kind === 'permission' && decision.action ? (
        <code className="block overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-muted px-2.5 py-1.5 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
          {decision.action}
        </code>
      ) : decision.kind === 'interrupt' ? (
        <p className="text-muted-foreground text-sm">You stopped the session mid-turn.</p>
      ) : decision.text ? (
        <p className="text-sm leading-5">{decision.text}</p>
      ) : null}
      {decision.kind === 'plan' && decision.plan && <PlanText plan={decision.plan} />}
      {decision.feedback && (
        <p className="text-sm leading-5">
          <span className="text-muted-foreground">
            {decision.kind === 'interrupt' ? 'Then you typed: ' : 'You wrote: '}
          </span>
          {decision.feedback}
        </p>
      )}
    </div>
  );
}

function RecordEntry({
  record,
  about,
  now,
}: {
  record: HumanActionRecord;
  about: WorkRecord | null;
  now: number;
}) {
  return (
    <div className="grid gap-1">
      <p className="flex flex-wrap items-baseline gap-x-2 leading-5">
        <span className="font-semibold">{CATEGORY[record.category] ?? record.category}</span>
        <span className="text-muted-foreground text-xs">
          {record.asked ? 'as the session asked' : 'on your own'}, recorded by the session
        </span>
        <span className="ml-auto text-muted-foreground text-xs tabular-nums">
          {stamp(record.createdAt, now)}
        </span>
      </p>
      <p className="break-words text-sm leading-5">{record.text}</p>
      {about && (
        <p className="text-sm leading-5">
          <a href={`#record-${about.id}`} className="no-underline hover:underline">
            <span className="text-muted-foreground">About {RECORD_KIND[about.kind]}: </span>
            {about.text}
          </a>
        </p>
      )}
    </div>
  );
}

const entryKey = (entry: YouDidEntry) =>
  entry.type === 'decision' ? `d${entry.decision.id}` : `r${entry.record.id}`;

/**
 * What the owner did, newest first: the answers, approvals, refusals and
 * interrupts Claude Code recorded, and what the session recorded they did
 * outside it, each with what it answered or relates to.
 */
export function YouDidBody({
  sessionId,
  humans,
  records,
}: {
  sessionId: string;
  humans: readonly HumanActionRecord[];
  records: readonly WorkRecord[];
}) {
  const now = useNow();
  const { data, error, refetch } = useQuery(decisionsQuery(sessionId));
  if (!data && !error) return <RowLoading lines={4} label="Loading what you did" />;
  const entries = youDid(data?.decisions ?? [], humans, records);
  return (
    <div className="grid gap-3">
      {error && <RowError what="your decisions" error={error} onRetry={() => void refetch()} />}
      {entries.length === 0 && !error ? (
        <p className="text-muted-foreground">Nothing decided or recorded yet.</p>
      ) : (
        <ol className="grid max-w-[80ch] gap-2">
          {entries.map((entry) => (
            <li
              key={entryKey(entry)}
              data-decision={entry.type === 'decision' ? entry.decision.id : undefined}
              data-record={entry.type === 'record' ? entry.record.id : undefined}
              tabIndex={-1}
              className="scroll-mt-24 rounded-xl bg-muted/50 px-4 py-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-white/[0.03]"
            >
              {entry.type === 'decision' ? (
                <DecisionEntry decision={entry.decision} now={now} />
              ) : (
                <RecordEntry record={entry.record} about={entry.about} now={now} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
