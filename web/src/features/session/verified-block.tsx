import type {
  CheckLabel,
  CheckRun,
  HumanActionRecord,
  Item,
  OwnerWord,
  VerificationRecord,
  WorkRecord,
} from '@shared/types';
import { Check, ChevronRight, CircleCheck, ExternalLink, X } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useReportAnswer, useVerdict } from '@/api/checks';
import { CopyButton } from '@/components/copy-button';
import { OutLink } from '@/components/out-link';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { CHECK_STATE } from '@/lib/glossary';
import {
  CANCEL,
  CHECK_LABEL,
  CHECK_LABEL_HELP,
  CHECK_RESULT,
  CHECK_YOURSELF,
  CONFIRM,
  COPY_CHECK_YOURSELF,
  DID_NOT_PASS,
  DOES_NOT_APPLY,
  EXPECTED,
  LOOKS_RIGHT,
  NOT_CHECKED,
  NOT_RIGHT,
  NOT_RIGHT_NOTE,
  NOT_WHAT_I_SAID,
  NOTHING_CHECKED,
  REPORTED_THEN_CONFIRMED,
  SEEN_IN_SESSION,
  SEND,
  STEPS,
  VERIFIED,
  WATCHED_FAILING,
  YOU_SAID,
} from '@/lib/glossary-checks';
import { onlyRecorded } from '@/lib/owners-word';
import { cn } from '@/lib/utils';
import { type CheckRow, stateLine, type VerifiedView, verifiedView } from '@/lib/verified';
import { Evidence, TONE_CLASS, type Tone } from './record-list';
import { ROW_BODY, ROW_TRIGGER } from './row-look';

const LABEL_TONE: Record<CheckLabel, Tone> = {
  ran: 'good',
  seen: 'good',
  read: 'plain',
  'not-checked': 'ask',
};

const CHIP = 'inline-flex h-5 shrink-0 items-center text-xs';

function LabelChip({ label }: { label: CheckLabel }) {
  return (
    <span title={CHECK_LABEL_HELP[label]} className={cn(CHIP, TONE_CLASS[LABEL_TONE[label]])}>
      {CHECK_LABEL[label]}
    </span>
  );
}

/** The owner's word on the header: only their own is green, what the session recorded is plain. */
const OWNER_TONE: Record<'checked' | 'recorded' | 'wrong', Tone> = {
  checked: 'good',
  recorded: 'plain',
  wrong: 'bad',
};

const isUrl = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

/** Where it was checked: a link when it is a web address. */
function Place({ at }: { at: string }) {
  return isUrl(at) ? (
    <OutLink
      url={at.trim()}
      className="inline-flex min-w-0 max-w-full items-center gap-1 break-all"
      linkClassName="text-link no-underline hover:underline"
      icon={<ExternalLink aria-hidden="true" className="size-3 shrink-0" />}
    >
      {at.trim()}
    </OutLink>
  ) : (
    <code className="break-all font-mono text-xs">{at}</code>
  );
}

/** What the owner can do in a minute to see it, with a button that copies it. */
function CheckYourself({ text }: { text: string }) {
  const id = useId();
  return (
    <figure
      aria-labelledby={id}
      data-check-yourself=""
      className="grid min-w-0 gap-0.5 rounded-sm bg-tint px-3 pt-1 pb-2 text-foreground"
    >
      <figcaption className="flex items-center justify-between gap-2">
        <span id={id} className="font-semibold text-tint-ink text-xs">
          {CHECK_YOURSELF}
        </span>
        <CopyButton
          text={text}
          what="how to check it"
          label={COPY_CHECK_YOURSELF}
          className="-mr-1.5"
        />
      </figcaption>
      <p className="whitespace-pre-line break-words leading-5">{text}</p>
    </figure>
  );
}

function CheckItem({ row, items }: { row: CheckRow; items: ReadonlyMap<number, Item> }) {
  const c = row.record;
  const steps = c.steps ?? [];
  return (
    <li
      data-record={c.id}
      tabIndex={-1}
      className="grid scroll-mt-24 gap-2 rounded-md bg-(--card-nested) px-3.5 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start gap-2">
        <LabelChip label={row.label} />
        {c.state !== 'passed' && (
          <span className={cn(CHIP, TONE_CLASS[c.state === 'partial' ? 'ask' : 'bad'])}>
            {CHECK_RESULT[c.state] ?? c.state}
          </span>
        )}
        <p className="min-w-0 flex-1 break-words font-semibold text-base">{c.text}</p>
      </div>
      {(c.command || c.at || (row.failedFirst && !row.red)) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
          {c.command && (
            <code className="min-w-0 break-all rounded-md bg-fill px-1.5 py-0.5 font-mono text-foreground">
              {c.command}
            </code>
          )}
          {row.run && (
            <span
              title={`${row.run.command}${row.run.passed !== null ? `: ${row.run.passed} passed` : ''}`}
              className="inline-flex items-center gap-1 text-[#1c6b33] dark:text-[#7ee2a0]"
            >
              <CircleCheck aria-hidden="true" className="size-3.5" />
              {SEEN_IN_SESSION}
            </span>
          )}
          {c.at && <Place at={c.at} />}
          {row.failedFirst && !row.red && <span>{WATCHED_FAILING}</span>}
        </div>
      )}
      {row.red && (
        <p className="break-words leading-5">
          <span className="text-muted-foreground">{WATCHED_FAILING}: </span>
          {row.red}
        </p>
      )}
      {c.notes && <p className="break-words text-muted-foreground leading-5">{c.notes}</p>}
      {steps.length > 0 && (
        <div className="grid gap-1">
          <p aria-hidden="true" className="text-muted-foreground text-xs">
            {STEPS}
          </p>
          <ol
            aria-label={STEPS}
            className="grid list-decimal gap-0.5 pl-5 leading-5 marker:text-muted-foreground"
          >
            {steps.map((step, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered text; the same words may come twice
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>
      )}
      {c.expect && (
        <p className="leading-5">
          <span className="text-muted-foreground">{EXPECTED}: </span>
          {c.expect}
        </p>
      )}
      <Evidence ids={c.evidence} items={items} />
      {c.checkYourself && <CheckYourself text={c.checkYourself} />}
      {c.na && (
        <p className="text-muted-foreground text-xs">
          {DOES_NOT_APPLY}: {c.na}
        </p>
      )}
    </li>
  );
}

function NotChecked({ checks }: { checks: readonly VerificationRecord[] }) {
  return (
    <section aria-label={NOT_CHECKED} className="grid gap-2">
      <h3 className="font-semibold text-muted-foreground text-xs">{NOT_CHECKED}</h3>
      <ul className="grid gap-2">
        {checks.map((c) => (
          <li
            key={c.id}
            data-record={c.id}
            tabIndex={-1}
            className="grid gap-1.5 rounded-md border border-dashed px-3.5 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <p className="break-words font-semibold text-base">{c.text}</p>
            {c.why && <p className="break-words text-muted-foreground leading-5">{c.why}</p>}
            {c.checkYourself && <CheckYourself text={c.checkYourself} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The owner's answer to a check the session reports they did: theirs with one press, or not. */
function ReportAnswer({ sessionId, report }: { sessionId: string; report: HumanActionRecord }) {
  const answer = useReportAnswer(sessionId);
  const say = (word: OwnerWord) =>
    answer.mutate(
      { id: report.id, word },
      {
        onSuccess: () =>
          toast.success(word === 'confirmed' ? YOU_SAID.checked : NOT_WHAT_I_SAID, {
            description: 'The session hears it at its next prompt.',
          }),
        onError: (error) => toastFailure('Could not save it', error),
      },
    );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant="secondary"
        disabled={answer.isPending}
        onClick={() => say('confirmed')}
      >
        <Check aria-hidden="true" />
        {CONFIRM}
      </Button>
      <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => say('disputed')}>
        {NOT_WHAT_I_SAID}
      </Button>
    </div>
  );
}

/**
 * The owner's word: what they said last, and the two buttons that say it again. A check only the
 * session reports has the answers to it beside it; while it stands, Confirm says what Looks right
 * would, so that one is left out.
 */
function OwnerBar({ sessionId, view }: { sessionId: string; view: VerifiedView }) {
  const now = useNow();
  const verdict = useVerdict(sessionId);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const noteId = useId();
  const said = view.verdict;
  const report = said && onlyRecorded(said) ? said : null;
  const send = (right: boolean) =>
    verdict.mutate(
      {
        right,
        note: right ? undefined : note,
        relatesTo: view.latestPass?.id ?? null,
        asked: view.asksOwner,
      },
      {
        onSuccess: () => {
          toast.success(right ? LOOKS_RIGHT : NOT_RIGHT, {
            description: 'The session hears it at its next prompt.',
          });
          setNoting(false);
          setNote('');
        },
        onError: (error) => toastFailure('Could not save it', error),
      },
    );
  return (
    <div className="grid gap-2.5 border-t pt-3">
      {said && (
        <p className="text-sm" data-verdict={said.category}>
          <span
            className={cn(
              'font-semibold',
              said.category === 'rejected' && 'text-destructive',
              said.category === 'checked' &&
                !onlyRecorded(said) &&
                'text-[#1c6b33] dark:text-[#7ee2a0]',
            )}
          >
            {said.category === 'rejected'
              ? YOU_SAID.wrong
              : onlyRecorded(said)
                ? YOU_SAID.recorded
                : YOU_SAID.checked}
          </span>
          <span className="text-muted-foreground">
            , {ago(said.createdAt, now)}
            {!view.verdictStands && ', before the newest check'}
          </span>
          {said.category === 'rejected' && said.text !== 'Not right' && (
            <span className="mt-0.5 block break-words">
              {said.text.replace(/^Not right: /, '')}
            </span>
          )}
          {(report || said.ownerWord) && (
            <span className="mt-0.5 block break-words">{said.text}</span>
          )}
          {said.ownerWord?.word === 'confirmed' && (
            <span className="mt-0.5 block text-muted-foreground text-xs">
              {REPORTED_THEN_CONFIRMED(ago(said.createdAt, now), ago(said.ownerWord.at, now))}
            </span>
          )}
        </p>
      )}
      {report && <ReportAnswer sessionId={sessionId} report={report} />}
      {view.disputed && (
        <p className="text-sm" data-disputed="">
          <span className="text-muted-foreground">
            {YOU_SAID.disputed}, {ago(view.disputed.ownerWord?.at ?? 0, now)}
          </span>
          <span className="mt-0.5 block break-words">{view.disputed.text}</span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {!(report && view.verdictStands) && (
          <Button
            size="sm"
            variant="secondary"
            disabled={verdict.isPending}
            onClick={() => send(true)}
          >
            <Check aria-hidden="true" />
            {LOOKS_RIGHT}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={verdict.isPending}
          aria-expanded={noting}
          onClick={() => setNoting((on) => !on)}
        >
          <X aria-hidden="true" />
          {NOT_RIGHT}
        </Button>
      </div>
      {noting && (
        <form
          className="grid max-w-xl gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            send(false);
          }}
        >
          <Label htmlFor={noteId}>{NOT_RIGHT_NOTE}</Label>
          <Textarea
            id={noteId}
            value={note}
            maxLength={1900}
            onChange={(event) => setNote(event.target.value)}
            placeholder="The total still reads 42.00 on a phone"
          />
          <div className="flex gap-1.5">
            <Button type="submit" size="sm" variant="destructive" disabled={verdict.isPending}>
              {SEND}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNoting(false)}>
              {CANCEL}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * How the session's work was confirmed, on top of its page: collapsed to one line (what was
 * confirmed and how, what did not pass, what was not checked, and the owner's word), open to
 * each check with how it was confirmed, its command or place, its steps and expected result,
 * its capture and the line for the owner to check it themselves; then what was not checked
 * and why, and the owner's two buttons.
 */
export function VerifiedBlock({
  id,
  sessionId,
  records,
  items,
  runs,
  open,
  onOpenChange,
}: {
  /** The block's anchor. */
  id: string;
  sessionId: string;
  records: readonly WorkRecord[];
  items: ReadonlyMap<number, Item>;
  /** The transcript's test and check runs, to mark a check's command seen running. */
  runs: readonly CheckRun[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const view = verifiedView(records, runs);
  if (!view) return null;
  const line = stateLine(view, {
    label: CHECK_LABEL,
    didNotPass: DID_NOT_PASS,
    none: NOTHING_CHECKED,
  });
  const stands = view.verdictStands ? view.verdict : null;
  const owner = !stands
    ? null
    : stands.category !== 'checked'
      ? 'wrong'
      : onlyRecorded(stands)
        ? 'recorded'
        : 'checked';
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section
        id={id}
        data-row={id}
        aria-label={VERIFIED}
        className="grouped grouped-rows scroll-mt-20"
      >
        <h2>
          <CollapsibleTrigger data-row-trigger="" className={ROW_TRIGGER}>
            <ChevronRight
              aria-hidden="true"
              className="size-3 shrink-0 text-muted-foreground group-aria-expanded/row:rotate-90"
            />
            <span className="shrink-0 type-section">{VERIFIED}</span>
            <span
              data-verified-line=""
              className={cn(
                'ml-auto min-w-0 truncate text-xs',
                view.open > 0 ? 'text-waiting-ink' : 'text-muted-foreground',
              )}
            >
              {line}
            </span>
            {owner && (
              <span className={cn(CHIP, TONE_CLASS[OWNER_TONE[owner]])}>{CHECK_STATE[owner]}</span>
            )}
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className={cn(ROW_BODY, 'grid gap-4 pt-3')}>
          {view.rows.length > 0 && (
            <ol className="grid max-w-[80ch] gap-3">
              {view.rows.map((row) => (
                <CheckItem key={row.record.id} row={row} items={items} />
              ))}
            </ol>
          )}
          {view.notChecked.length > 0 && (
            <div className="max-w-[80ch]">
              <NotChecked checks={view.notChecked} />
            </div>
          )}
          <div className="max-w-[80ch]">
            <OwnerBar sessionId={sessionId} view={view} />
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
