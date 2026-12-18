// The Improvements page's Batches view (docs/improvements.md, "Deciding"): the reviewer's batches,
// those with changes waiting first, each change a card the owner approves, edits, rejects or
// leaves for later, "Approve the rest" per batch, and an approved change's final text with Copy.
// Nothing here writes a file: applying comes later.
import {
  type ImproveBatch,
  type ImproveChange,
  type ImproveDecision,
  SUGGESTION_QUICK_REJECTS,
  type SuggestionEntry,
  type SuggestionQuickReject,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  Layers,
  Pencil,
  SquareArrowOutUpRight,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { improveBatchesQuery, useApproveRest, useDecideChange } from '@/api/suggestions';
import { EmptyState } from '@/components/empty-state';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import { useShortcuts } from '@/features/shortcuts/registry';
import { copyText } from '@/features/terminal/clipboard';
import { ago } from '@/lib/format';
import { DECIDE, IMPROVE } from '@/lib/glossary-improvements';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  batchHead,
  type ChangeAction,
  changeLines,
  changeMenu,
  changeText,
  decisionWords,
  draftTargetWords,
  type Names,
  nextWaiting,
  targetWords,
  verdictCounts,
  verdictLine,
} from '@/lib/improvements';
import { stepTo } from '@/lib/inbox';
import { cn } from '@/lib/utils';
import { StateChip } from './suggestion-parts';

const ICONS = {
  approve: Check,
  edit: Pencil,
  reject: X,
  later: Clock,
  undo: Undo2,
  copy: Copy,
  session: SquareArrowOutUpRight,
};

const focusCard = (id: string | null) =>
  requestAnimationFrame(() => {
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-change-focus="${CSS.escape(id)}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest' });
  });

const focusedCard = (): string | null =>
  document.activeElement?.closest('[data-change]')?.getAttribute('data-change') ?? null;

type Mode = { id: string; kind: 'edit' | 'reject' } | null;

const sessionLabel = (id: string, names: Names) =>
  names.sessions.get(id) ?? IMPROVE.sessionShort(id);

/** The drafted change as removed and added lines. */
function ChangeDiff({ entry }: { entry: SuggestionEntry }) {
  const lines = changeLines(entry.draft?.replaces, changeText(entry));
  return (
    <pre
      data-change-diff=""
      className="overflow-x-auto rounded-lg border border-black/[0.06] bg-fill py-1.5 font-mono text-xs leading-5 dark:border-white/[0.08]"
    >
      {lines.map((l, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a line's place is its identity
          key={i}
          data-line={l.kind}
          className={cn(
            'whitespace-pre-wrap break-words px-3',
            l.kind === 'removed'
              ? 'bg-destructive/10 text-destructive'
              : 'bg-busy/10 text-[#1c6b33] dark:text-[#7ee2a0]',
          )}
        >
          <span aria-hidden="true">{l.kind === 'removed' ? '− ' : '+ '}</span>
          <span className="sr-only">{l.kind === 'removed' ? DECIDE.removed : DECIDE.added}: </span>
          {l.text}
        </div>
      ))}
    </pre>
  );
}

function EditForm({
  entry,
  pending,
  onSave,
  onCancel,
}: {
  entry: SuggestionEntry;
  pending: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(changeText(entry));
  return (
    <form
      data-change-edit=""
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onSave(text);
      }}
    >
      <Label htmlFor={id}>{DECIDE.editLabel}</Label>
      <Textarea
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={Math.min(12, Math.max(3, text.split('\n').length + 1))}
        className="font-mono text-xs"
        autoFocus
      />
      <div className="flex flex-wrap gap-1.5">
        <Button type="submit" size="sm" disabled={pending || !text.trim()}>
          <Check aria-hidden="true" />
          {DECIDE.save}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {DECIDE.cancel}
        </Button>
      </div>
    </form>
  );
}

function RejectForm({
  pending,
  onReject,
  onCancel,
}: {
  pending: boolean;
  onReject: (reason: string, quick: SuggestionQuickReject | null) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [quick, setQuick] = useState<SuggestionQuickReject | null>(null);
  const ready = quick !== null || reason.trim() !== '';
  return (
    <form
      data-change-reject=""
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onReject(reason, quick);
      }}
    >
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label={DECIDE.quickLabel}
        value={quick ?? ''}
        onValueChange={(v) => setQuick(SUGGESTION_QUICK_REJECTS.find((q) => q === v) ?? null)}
        className="flex-wrap"
      >
        {SUGGESTION_QUICK_REJECTS.map((q) => (
          <ToggleGroupItem key={q} value={q} data-quick={q} className="px-2.5">
            {DECIDE.quick[q]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Label htmlFor={id}>{DECIDE.reason}</Label>
      <Input
        id={id}
        value={reason}
        maxLength={200}
        onChange={(event) => setReason(event.target.value)}
        placeholder={DECIDE.reasonPlaceholder}
        className="h-8 text-sm"
        autoFocus
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="submit" size="sm" variant="destructive" disabled={pending || !ready}>
          <X aria-hidden="true" />
          {DECIDE.reject}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {DECIDE.cancel}
        </Button>
        {!ready && <span className="text-muted-foreground text-xs">{DECIDE.rejectNeeds}</span>}
      </div>
    </form>
  );
}

function ChangeCard({
  change,
  names,
  now,
  mode,
  pending,
  menu,
  run,
  onSave,
  onReject,
  onCancel,
}: {
  change: ImproveChange;
  names: Names;
  now: number;
  mode: Mode;
  pending: boolean;
  menu: RowMenuControl<SuggestionEntry>;
  run: (e: SuggestionEntry, id: ChangeAction) => void;
  onSave: (text: string) => void;
  onReject: (reason: string, quick: SuggestionQuickReject | null) => void;
  onCancel: () => void;
}) {
  const e = change.suggestion;
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const draft = e.draft;
  const target = draft ? draftTargetWords(draft.target) : targetWords(e.target, e.scope);
  const verdict = verdictLine(e);
  const decided = decisionWords(e);
  const waiting = e.state === 'proposed';
  const editing = mode?.id === e.id && mode.kind === 'edit';
  const rejecting = mode?.id === e.id && mode.kind === 'reject';
  return (
    <li
      data-change={e.id}
      data-change-state={e.state}
      className="group/row relative grid gap-2 px-3 py-3 sm:px-4"
      {...menu.triggers(e)}
    >
      <div className="flex items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-1">
          <button
            type="button"
            data-change-focus={e.id}
            data-row-focus=""
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((o) => !o)}
            className="-mx-1 flex min-w-0 items-center gap-2 rounded-md px-1 text-left font-medium leading-6 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="truncate">
              {target}
              {draft?.heading ? ` ${DECIDE.under(draft.heading)}` : ''}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-180')}
            />
          </button>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
            <StateChip state={e.state} />
            {change.flags.map((f) => (
              <span
                key={f}
                data-flag={f}
                className={cn(
                  'inline-flex items-center gap-1',
                  (f === 'weakens' || f === 'suspicious') && 'text-destructive',
                )}
              >
                {(f === 'weakens' || f === 'suspicious') && (
                  <TriangleAlert aria-hidden="true" className="size-3.5" />
                )}
                {DECIDE.flag[f]}
              </span>
            ))}
            {draft?.tokens ? <span>{DECIDE.tokens(draft.tokens)}</span> : null}
          </p>
        </div>
        <MoreButton
          name={target}
          expanded={menu.isOpenFor(e)}
          onOpen={(button) => menu.openAt(e, button, 'button')}
          className="pointer-coarse:size-11"
        />
      </div>

      {editing ? (
        <EditForm entry={e} pending={pending} onSave={onSave} onCancel={onCancel} />
      ) : (
        <ChangeDiff entry={e} />
      )}

      {verdict && <p className="text-sm">{verdict}</p>}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
        {change.sessions.length > 0 && <span>{DECIDE.askedBy(change.sessions.length)}</span>}
        {change.sessions.map((id) => (
          <Link
            key={id}
            to="/s/$id"
            params={{ id }}
            className="min-w-0 max-w-[16rem] truncate text-link no-underline hover:underline"
          >
            {sessionLabel(id, names)}
          </Link>
        ))}
        {change.merged.length > 0 && <span>{DECIDE.merged(change.merged.length)}</span>}
      </div>

      <div id={bodyId} hidden={!open} className="grid gap-2 text-sm">
        {open && change.excerpt && (
          <div>
            <h4 className="mb-1 font-medium text-muted-foreground text-xs">{DECIDE.excerpt}</h4>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-fill px-3 py-2 text-xs">
              {change.excerpt}
            </p>
          </div>
        )}
        {open &&
          [e, ...change.merged].map((s) => (
            <p key={s.id} className="text-xs">
              <span className="text-muted-foreground">{IMPROVE.field.what}: </span>
              {s.what}
            </p>
          ))}
      </div>

      {decided && (
        <p data-decision="" className="text-sm">
          {e.decidedAt
            ? DECIDE.decided(decided, IMPROVE.by.owner ?? '', ago(e.decidedAt, now))
            : decided}
        </p>
      )}

      {e.state === 'approved' && (
        <div data-approved-text="" className="grid gap-1.5">
          <h4 className="font-medium text-muted-foreground text-xs">{DECIDE.finalText}</h4>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-fill px-3 py-2 font-mono text-xs">
            {changeText(e)}
          </pre>
          <p className="text-muted-foreground text-xs">{DECIDE.applyLater}</p>
        </div>
      )}

      {rejecting ? (
        <RejectForm pending={pending} onReject={onReject} onCancel={onCancel} />
      ) : (
        !editing && (
          <div className="flex flex-wrap gap-1.5">
            {waiting ? (
              <>
                <Button size="sm" disabled={pending} onClick={() => run(e, 'approve')}>
                  <Check aria-hidden="true" />
                  {DECIDE.approve}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => run(e, 'edit')}>
                  <Pencil aria-hidden="true" />
                  {DECIDE.edit}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => run(e, 'reject')}>
                  <X aria-hidden="true" />
                  {DECIDE.reject}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => run(e, 'later')}>
                  <Clock aria-hidden="true" />
                  {DECIDE.later}
                </Button>
              </>
            ) : (
              <>
                {e.state === 'approved' && (
                  <Button size="sm" variant="secondary" onClick={() => run(e, 'copy')}>
                    <Copy aria-hidden="true" />
                    {DECIDE.copy}
                  </Button>
                )}
                {changeMenu(e).some((m) => m.id === 'undo') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => run(e, 'undo')}
                  >
                    <Undo2 aria-hidden="true" />
                    {DECIDE.undo}
                  </Button>
                )}
              </>
            )}
          </div>
        )
      )}
    </li>
  );
}

function ApproveRest({ batch, ask }: { batch: ImproveBatch; ask: boolean }) {
  const approve = useApproveRest();
  // The palette's Approve the rest opens the first waiting batch's confirm.
  const [open, setOpen] = useState(ask);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline" data-approve-rest={batch.run.id}>
          <Check aria-hidden="true" />
          {DECIDE.approveRest}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{DECIDE.approveRestAsk(batch.waiting)}</AlertDialogTitle>
          <AlertDialogDescription>{DECIDE.approveRestAbout}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              approve.mutate(batch.run.id, {
                onSuccess: (r) => toast.success(DECIDE.approvedRest(r.approved), { id: 'improve' }),
                onError: (error) => toastFailure(DECIDE.decideFailed, error),
              })
            }
          >
            {DECIDE.approveRest}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Others({ entries, now }: { entries: SuggestionEntry[]; now: number }) {
  if (entries.length === 0) return null;
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button size="sm" variant="ghost" className="text-muted-foreground">
          <ChevronDown aria-hidden="true" />
          {DECIDE.others(entries.length)}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="grid gap-1.5 px-3 py-2 text-sm">
          {entries.map((s) => (
            <li key={s.id} data-other={s.id} className="grid gap-0.5">
              <span className="break-words">{s.text}</span>
              <span className="text-muted-foreground text-xs">
                {verdictLine(s)}
                {s.stateAt ? `, ${ago(s.stateAt, now)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The Batches view; `first` is the run whose batch an address named (To do's entry). */
export function BatchesView({
  names,
  now,
  first,
  ask = false,
}: {
  names: Names;
  now: number;
  first?: string;
  /** Open the first waiting batch's Approve the rest confirm (the palette). */
  ask?: boolean;
}) {
  const router = useRouter();
  const query = useQuery(improveBatchesQuery);
  const decide = useDecideChange();
  const menu = useRowMenu<SuggestionEntry>((a, b) => a.id === b.id);
  const [mode, setMode] = useState<Mode>(null);
  const batches = query.data?.batches ?? [];
  const firstWaiting = batches.findIndex((b) => b.waiting > 0 && b.run.outcome !== 'running');
  const changes = batches.flatMap((b) => b.changes);
  const ids = changes.map((c) => c.suggestion.id);
  const waiting = new Set(
    changes.filter((c) => c.suggestion.state === 'proposed').map((c) => c.suggestion.id),
  );

  // To do's entry names a batch: it is brought into view once the batches are in.
  const loaded = query.data !== undefined;
  useEffect(() => {
    if (!loaded || !first) return;
    document
      .querySelector(`[data-batch="${CSS.escape(first)}"]`)
      ?.scrollIntoView({ block: 'start' });
  }, [loaded, first]);

  const send = (e: SuggestionEntry, decision: ImproveDecision) => {
    const next = decision.decision === 'later' ? null : nextWaiting(ids, waiting, e.id);
    decide.mutate(
      { id: e.id, decision },
      {
        onSuccess: () => {
          setMode(null);
          if (next) focusCard(next);
        },
        onError: (error) => toastFailure(DECIDE.decideFailed, error),
      },
    );
  };

  const run = (e: SuggestionEntry, id: ChangeAction) => {
    switch (id) {
      case 'approve':
        if (e.state === 'proposed') send(e, { decision: 'approve' });
        return;
      case 'edit':
        if (e.state === 'proposed') setMode({ id: e.id, kind: 'edit' });
        return;
      case 'reject':
        if (e.state === 'proposed') setMode({ id: e.id, kind: 'reject' });
        return;
      case 'later':
        // Nothing moves: the change waits, and the focus goes on to the next one waiting.
        setMode(null);
        focusCard(nextWaiting(ids, waiting, e.id));
        return;
      case 'undo':
        send(e, { decision: 'later' });
        return;
      case 'copy':
        copyText(changeText(e), e.state === 'approved' ? DECIDE.copied : DECIDE.copiedDraft);
        return;
      case 'session':
        if (e.sessionId) void router.navigate({ to: '/s/$id', params: { id: e.sessionId } });
        return;
    }
  };

  const withCard = (action: ChangeAction) => () => {
    const id = focusedCard();
    const c = id ? changes.find((x) => x.suggestion.id === id) : undefined;
    if (!c) return false;
    run(c.suggestion, action);
  };
  useShortcuts('improvements', {
    'improvements.next': () => focusCard(stepTo(ids, focusedCard(), 1)),
    'improvements.prev': () => focusCard(stepTo(ids, focusedCard(), -1)),
    'improvements.approve': withCard('approve'),
    'improvements.edit': withCard('edit'),
    'improvements.reject': withCard('reject'),
    'improvements.later': withCard('later'),
  });

  if (query.isError) return <p className="mt-4 text-destructive text-sm">{DECIDE.batchesFailed}</p>;
  if (!query.data) return null;
  if (batches.length === 0) {
    return (
      <EmptyState icon={Layers} title={DECIDE.noBatches}>
        <p>{DECIDE.noBatchesAbout}</p>
      </EmptyState>
    );
  }
  return (
    <div className="mt-4 grid gap-6">
      <RowMenu menu={menu} label={(e) => ROW_MENU.menuFor((e.draft?.text ?? e.text).slice(0, 60))}>
        {(e) => (
          <MenuEntries<ChangeAction>
            entries={changeMenu(e)}
            run={(id) => run(e, id)}
            icons={ICONS}
          />
        )}
      </RowMenu>
      {batches.map((b, i) => {
        const head = batchHead(b);
        return (
          <section
            key={b.run.id}
            data-batch={b.run.id}
            aria-label={DECIDE.batch(ago(b.run.startedAt, now))}
            className="grid gap-2"
          >
            <header className="flex flex-wrap items-end gap-x-3 gap-y-1 px-1">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <h2 className="font-semibold" data-batch-head="">
                  {head.title}
                  {head.targets && (
                    <span className="font-normal text-muted-foreground">: {head.targets}</span>
                  )}
                </h2>
                <p className="text-muted-foreground text-xs">
                  {DECIDE.batch(ago(b.run.startedAt, now))}
                  {verdictCounts(b.verdicts)
                    ? ` · ${DECIDE.verdicts}: ${verdictCounts(b.verdicts)}`
                    : ''}
                </p>
              </div>
              {b.waiting > 0 && b.run.outcome !== 'running' && (
                <ApproveRest batch={b} ask={ask && i === firstWaiting} />
              )}
            </header>
            {b.changes.length === 0 ? (
              <p className="px-1 text-muted-foreground text-sm">{DECIDE.noChanges}</p>
            ) : (
              <ul className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
                {b.changes.map((c) => (
                  <ChangeCard
                    key={c.suggestion.id}
                    change={c}
                    names={names}
                    now={now}
                    mode={mode}
                    pending={decide.isPending && decide.variables?.id === c.suggestion.id}
                    menu={menu}
                    run={run}
                    onSave={(text) => send(c.suggestion, { decision: 'approve', text })}
                    onReject={(reason, quick) =>
                      send(c.suggestion, {
                        decision: 'reject',
                        ...(reason.trim() ? { reason: reason.trim() } : {}),
                        ...(quick ? { quick } : {}),
                      })
                    }
                    onCancel={() => setMode(null)}
                  />
                ))}
              </ul>
            )}
            <Others entries={b.others} now={now} />
          </section>
        );
      })}
    </div>
  );
}
