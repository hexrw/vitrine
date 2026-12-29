// The Improvements page's Batches view (docs/improvements.md, "Deciding"): the reviewer's batches,
// those with changes waiting first, each change a line whose detail the owner approves, edits,
// rejects or leaves for later, "Approve the rest" per batch, and an approved change's final text with Copy.
// While improveApply is on ("Applying"): Apply on an approved card and Apply all approved per
// batch, each behind a confirmation listing the files to be written (the server writes them, after
// its checks); each change's result; Undo the apply, with the result shown first when the file
// changed since; a repository's file as a start card opening New session with its prompt.
import {
  type ImproveApplyResult,
  type ImproveBatch,
  type ImproveChange,
  type ImproveDecision,
  type ImproveStartCard,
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
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import {
  improveBatchesQuery,
  improveStatusQuery,
  useApplyChanges,
  useApproveRest,
  useDecideChange,
  useUndoApply,
  useUndoBatch,
} from '@/api/suggestions';
import { EmptyState } from '@/components/empty-state';
import { GROUP_PAD, GROUP_ROWS, UNDER_ROW } from '@/components/group-list';
import { ListDetail } from '@/components/list-detail';
import { oneTabStop } from '@/components/one-tab-stop';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { SkipTarget } from '@/components/skip-links';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useShortcuts } from '@/features/shortcuts/registry';
import { copyText } from '@/features/terminal/clipboard';
import { useMarks } from '@/hooks/use-marks';
import { loadNewSessionDialog } from '@/lazy';
import { ago } from '@/lib/format';
import { DECIDE, IMPROVE } from '@/lib/glossary-improvements';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  type ApplyFacts,
  type ApplyPlan,
  type ApplyState,
  applyFacts,
  applyFiles,
  applyPlan,
  applyRequest,
  applyState,
  batchHead,
  type ChangeAction,
  canApply,
  cardLines,
  changeLines,
  changeMenu,
  changeText,
  decisionWords,
  draftTargetWords,
  type Names,
  nextWaiting,
  offersApply,
  resultLine,
  suggestionOwner,
  targetWords,
  verdictCounts,
  verdictLine,
} from '@/lib/improvements';
import { stepTo } from '@/lib/inbox';
import { cn } from '@/lib/utils';
import { DetailPane, detailBeside, ImprovementLine } from './improvement-line';
import { StateChip } from './suggestion-parts';

const NewSessionDialog = lazy(() =>
  loadNewSessionDialog().then((m) => ({ default: m.NewSessionDialog })),
);
const NO_CONTEXT = { current: null, filterKeys: [] };

const ICONS = {
  approve: Check,
  edit: Pencil,
  reject: X,
  later: Clock,
  undo: Undo2,
  apply: Check,
  undoApply: Undo2,
  copy: Copy,
  session: SquareArrowOutUpRight,
};

/** The changes of every batch are one Tab stop; the arrows move between them. */
const ROW_KEYS = oneTabStop({
  items: '[data-change-focus]',
  current: ['[data-change-focus][aria-current="true"]', '[data-change-focus]'],
  keepTab: '[data-change-line]',
});

const focusCard = (id: string | null) =>
  requestAnimationFrame(() => {
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-change-focus="${CSS.escape(id)}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest' });
  });

const focusedCard = (): string | null => {
  const at = document.activeElement?.closest('[data-change-line], [data-change]');
  return at?.getAttribute('data-change-line') ?? at?.getAttribute('data-change') ?? null;
};

type Mode = { id: string; kind: 'edit' | 'reject' } | null;

const sessionLabel = (id: string, names: Names) =>
  names.sessions.get(id) ?? IMPROVE.sessionShort(id);

/** The drafted change as removed and added lines. */
function ChangeDiff({ entry }: { entry: SuggestionEntry }) {
  const lines = changeLines(entry.draft?.replaces, changeText(entry));
  return (
    <pre
      data-change-diff=""
      className="overflow-x-auto rounded-md bg-(--code-bg) py-1.5 font-mono text-xs leading-5"
    >
      {lines.map((l, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a line's place is its identity
          key={i}
          data-line={l.kind}
          className={cn(
            'whitespace-pre-wrap break-words px-3',
            l.kind === 'removed'
              ? 'bg-destructive/12 text-(--code-deleted)'
              : 'bg-mark-busy/12 text-(--code-inserted)',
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
        className="text-sm"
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
  apply,
  applyLine,
  result,
  hasCard,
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
  /** What applying offers on this card, and its line. */
  apply: ApplyFacts;
  applyLine: ApplyState | null;
  /** The last Apply's result for this change, in words; a refused one replaces the state line. */
  result: { text: string; refused: boolean } | null;
  /** A start card came back for it: its session can be started. */
  hasCard: boolean;
  onSave: (text: string) => void;
  onReject: (reason: string, quick: SuggestionQuickReject | null) => void;
  onCancel: () => void;
}) {
  const e = change.suggestion;
  const draft = e.draft;
  const target = draft ? draftTargetWords(draft.target) : targetWords(e.target, e.scope);
  const verdict = verdictLine(e);
  const decided = decisionWords(e);
  const waiting = e.state === 'proposed';
  const editing = mode?.id === e.id && mode.kind === 'edit';
  const rejecting = mode?.id === e.id && mode.kind === 'reject';
  return (
    <article
      data-change={e.id}
      data-change-state={e.state}
      aria-label={target}
      className="grid max-w-[80ch] gap-3 text-sm"
    >
      <div className="flex items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-1">
          <h3 className="break-words font-semibold text-base">
            {target}
            {draft?.heading ? ` ${DECIDE.under(draft.heading)}` : ''}
          </h3>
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

      {[e, ...change.merged].map((s) => (
        <p key={s.id} className="text-xs">
          <span className="text-muted-foreground">{IMPROVE.field.what}: </span>
          {s.what}
        </p>
      ))}
      {change.excerpt && (
        <div>
          <h4 className="mb-1 text-muted-foreground text-xs">{DECIDE.excerpt}</h4>
          <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 text-xs">
            {change.excerpt}
          </p>
        </div>
      )}

      {decided && (
        <p data-decision="" className="text-sm">
          {e.decidedAt
            ? DECIDE.decided(decided, IMPROVE.by.owner ?? '', ago(e.decidedAt, now))
            : decided}
        </p>
      )}

      {(e.state === 'approved' || e.state === 'applied') && (
        <div data-approved-text="" className="grid gap-1.5">
          <h4 className="text-muted-foreground text-xs">{DECIDE.finalText}</h4>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 font-mono text-xs">
            {changeText(e)}
          </pre>
          {applyLine && (
            <p
              data-apply-state={applyLine.kind}
              className={cn(
                'text-xs',
                applyLine.kind === 'refused' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {applyWords(applyLine, now)}
            </p>
          )}
          {result && (
            <p data-apply-result="" className={cn('text-xs', result.refused && 'text-destructive')}>
              {result.text}
            </p>
          )}
        </div>
      )}

      {rejecting ? (
        <RejectForm pending={pending} onReject={onReject} onCancel={onCancel} />
      ) : (
        !editing && (
          <div className="flex flex-wrap gap-2">
            {waiting ? (
              <>
                <Button size="sm" disabled={pending} onClick={() => run(e, 'approve')}>
                  <Check aria-hidden="true" />
                  {DECIDE.approve}
                </Button>
                <Button size="sm" variant="outline" onClick={() => run(e, 'edit')}>
                  <Pencil aria-hidden="true" />
                  {DECIDE.edit}
                </Button>
                <Button size="sm" variant="outline" onClick={() => run(e, 'reject')}>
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
                {(offersApply(e, apply) || hasCard) && (
                  <OnMac>
                    <Button
                      size="sm"
                      data-apply={e.id}
                      disabled={pending}
                      onClick={() => run(e, 'apply')}
                    >
                      <Check aria-hidden="true" />
                      {apply.how === 'card' || hasCard ? DECIDE.startSession : DECIDE.apply}
                    </Button>
                  </OnMac>
                )}
                {apply.applied && (
                  <OnMac>
                    <Button
                      size="sm"
                      variant="ghost"
                      data-undo-apply={e.id}
                      disabled={pending}
                      onClick={() => run(e, 'undoApply')}
                    >
                      <Undo2 aria-hidden="true" />
                      {DECIDE.undoApply}
                    </Button>
                  </OnMac>
                )}
                {(e.state === 'approved' || e.state === 'applied') && (
                  <Button size="sm" variant="outline" onClick={() => run(e, 'copy')}>
                    <Copy aria-hidden="true" />
                    {DECIDE.copy}
                  </Button>
                )}
                {changeMenu(e, apply).some((m) => m.id === 'undo') && (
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
    </article>
  );
}

/** The card's line about applying, in words. */
function applyWords(a: ApplyState, now: number): string {
  switch (a.kind) {
    case 'off':
      return DECIDE.applyLater;
    case 'ready':
      return DECIDE.writesTo(a.target);
    case 'applied':
      return `${DECIDE.applied(ago(a.at, now))} · ${DECIDE.appliedTo(a.target)}`;
    case 'undone':
      return DECIDE.undone(ago(a.at, now), a.how);
    default:
      return a.why;
  }
}

/**
 * Apply's confirmation, for one change or all approved: each file to be written, a tick for a
 * change that weakens a rule, the repository files that become sessions and those only copied.
 */
function ApplyConfirm({
  plan,
  open,
  onOpenChange,
  onApply,
}: {
  plan: ApplyPlan;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (body: { ids: string[]; agree: string[] }) => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tick = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const none = plan.write.length === 0;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {none ? DECIDE.applyNothing : DECIDE.applyAsk(plan.write.length)}
          </AlertDialogTitle>
          <AlertDialogDescription>{DECIDE.applyAbout}</AlertDialogDescription>
        </AlertDialogHeader>
        {!none && (
          <div className="grid gap-1.5 text-sm">
            <p className="font-semibold">{DECIDE.applyFiles}</p>
            <ul data-apply-files="" className="grid gap-2">
              {applyFiles(plan).map((f) => (
                <li key={f.key} data-apply-file={f.ids[0]} className="grid gap-1">
                  <span className="break-all font-mono text-xs">
                    {f.label}
                    <span data-apply-count="" className="font-sans text-muted-foreground">
                      {' '}
                      · {DECIDE.applyCount(f.count)}
                    </span>
                  </span>
                  {f.ticks.map((id) => (
                    <Label key={id} className="flex items-center gap-2 font-normal text-xs">
                      <Checkbox
                        checked={ticked.has(id)}
                        onCheckedChange={(v) => tick(id, v === true)}
                      />
                      <span>
                        {DECIDE.applyTick}
                        <span className="text-muted-foreground"> ({DECIDE.applyTickWhy})</span>
                      </span>
                    </Label>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan.cards.length > 0 && (
          <p className="text-muted-foreground text-xs">
            {DECIDE.applyCards} {plan.cards.map((c) => c.label).join(', ')}
          </p>
        )}
        {plan.copy.length > 0 && (
          <p className="text-muted-foreground text-xs">
            {DECIDE.applyCopy} {plan.copy.map((c) => c.label).join(', ')}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
          {!none && (
            <AlertDialogAction onClick={() => onApply(applyRequest(plan, ticked))}>
              {DECIDE.apply}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type UndoView =
  | { id: string; preview: string; base: string }
  | { id: string; refused: string; backupText: string | null };

/** Undo's second step: the result to write when the file changed since, or the backup to copy. */
function UndoDialog({
  view,
  onClose,
  onWrite,
}: {
  view: UndoView | null;
  onClose: () => void;
  onWrite: (id: string, base: string) => void;
}) {
  if (!view) return null;
  const preview = 'preview' in view ? view : null;
  const text = preview ? preview.preview : 'backupText' in view ? (view.backupText ?? '') : '';
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{preview ? DECIDE.previewTitle : DECIDE.backupTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {preview ? DECIDE.previewAbout : 'refused' in view ? view.refused : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {text && (
          <pre
            data-undo-text=""
            className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-3 py-2 font-mono text-xs"
          >
            {text}
          </pre>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{preview ? DECIDE.cancel : DECIDE.close}</AlertDialogCancel>
          {preview ? (
            <AlertDialogAction onClick={() => onWrite(view.id, preview.base)}>
              {DECIDE.previewWrite}
            </AlertDialogAction>
          ) : (
            text && (
              <AlertDialogAction onClick={() => copyText(text, DECIDE.copiedBackup)}>
                {DECIDE.copyBackup}
              </AlertDialogAction>
            )
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Undo of every change an Apply wrote in this batch, newest first, behind a confirm. */
function UndoApplies({ batches }: { batches: string[] }) {
  const undo = useUndoBatch();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="ghost" data-undo-batch="">
          <Undo2 aria-hidden="true" />
          {DECIDE.undoBatch}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{DECIDE.undoBatchAsk}</AlertDialogTitle>
          <AlertDialogDescription>{DECIDE.undoBatchAbout}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{DECIDE.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              void (async () => {
                let n = 0;
                for (const b of batches) {
                  try {
                    const r = await undo.mutateAsync(b);
                    n += r.results.filter((x) => x.undone).length;
                    const left = r.results.find((x) => !x.undone);
                    if (left?.why) toast.message(left.why);
                  } catch (error) {
                    toastFailure(DECIDE.undoApplyFailed, error);
                  }
                }
                toast.success(DECIDE.undoneToast(n), { id: 'improve' });
              })()
            }
          >
            {DECIDE.undoBatch}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
  askApply = false,
  onDetail,
}: {
  names: Names;
  now: number;
  /** Told whether a change is open. */
  onDetail: (open: boolean) => void;
  first?: string;
  /** Open the first waiting batch's Approve the rest confirm (the palette). */
  ask?: boolean;
  /** Open Apply all approved's confirmation of the first batch with approved changes (the palette). */
  askApply?: boolean;
}) {
  const router = useRouter();
  const marks = useMarks();
  const query = useQuery(improveBatchesQuery);
  const status = useQuery(improveStatusQuery);
  const applyOn = status.data?.apply === true;
  // Applying and its Undo write on the Mac: a paired device is told so (src/server/mac-only.ts).
  const away = isPairedDevice();
  const decide = useDecideChange();
  const applyChanges = useApplyChanges();
  const undoApply = useUndoApply();
  // Apply's confirmation: the plan of one change or of a batch's approved ones.
  const [confirm, setConfirm] = useState<ApplyPlan | null>(null);
  const [results, setResults] = useState<ReadonlyMap<string, ImproveApplyResult>>(new Map());
  const [start, setStart] = useState<ImproveStartCard | null>(null);
  const [wantStart, setWantStart] = useState(false);
  const [undoView, setUndoView] = useState<UndoView | null>(null);
  const menu = useRowMenu<SuggestionEntry>((a, b) => a.id === b.id);
  const [mode, setMode] = useState<Mode>(null);
  // The change picked; beside the list the first one, of the batch an address named, until another is.
  const [picked, setPicked] = useState<string | null>(null);
  const isOpen = picked !== null;
  useEffect(() => {
    onDetail(isOpen);
    return () => onDetail(false);
  }, [isOpen, onDetail]);
  const batches = query.data?.batches ?? [];
  const firstWaiting = batches.findIndex((b) => b.waiting > 0 && b.run.outcome !== 'running');
  const changes = batches.flatMap((b) => b.changes);
  const ids = changes.map((c) => c.suggestion.id);
  const named = batches.find((b) => b.run.id === first)?.changes[0] ?? changes[0] ?? null;
  const current = changes.find((c) => c.suggestion.id === picked) ?? named;
  const factsOf = (id: string): ApplyFacts => {
    const c = changes.find((x) => x.suggestion.id === id);
    return c ? applyFacts(c, applyOn, away) : { on: applyOn, away };
  };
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

  const sendApply = (body: { ids: string[]; agree: string[] }) => {
    setConfirm(null);
    applyChanges.mutate(body, {
      onSuccess: (r) => {
        setResults((m) => {
          const next = new Map(m);
          for (const x of r.results) next.set(x.suggestionId, x);
          return next;
        });
        const applied = r.results.filter((x) => x.outcome === 'applied').length;
        if (applied > 0) toast.success(DECIDE.appliedToast(applied), { id: 'improve' });
        const refused = r.results.find(
          (x) => x.outcome === 'refused' && !r.refitting?.includes(x.suggestionId),
        );
        if (refused) toast.error(resultLine(refused), { id: 'improve-refused' });
        if (r.refitting?.length) toast.message(DECIDE.refitting(r.refitting.length));
        // A repository's file: its session waits for the owner's start, never started by itself.
        const card = r.results.find((x) => x.card)?.card;
        if (card && body.ids.length === 1) {
          setWantStart(true);
          setStart(card);
        }
      },
      onError: (error) => toastFailure(DECIDE.applyingFailed, error),
    });
  };

  const sendUndo = (id: string, base?: string) => {
    undoApply.mutate(
      { id, ...(base ? { confirm: base } : {}) },
      {
        onSuccess: (r) => {
          if (r.preview && r.base) setUndoView({ id, preview: r.preview, base: r.base });
          else if (r.refused) {
            setUndoView({ id, refused: r.refused, backupText: r.backupText ?? null });
          } else {
            setUndoView(null);
            toast.success(DECIDE.undoneToast(1), { id: 'improve' });
          }
        },
        onError: (error) => toastFailure(DECIDE.undoApplyFailed, error),
      },
    );
  };

  /** Edit's or Reject's form, in the change's detail, whichever line's menu or key asked for it. */
  const openIn = (id: string, kind: 'edit' | 'reject') => {
    setPicked(id);
    setMode({ id, kind });
  };

  /** The next change: its line takes the focus, its detail the place of the one before. */
  const goTo = (id: string | null) => {
    if (!id) return;
    setPicked(id);
    focusCard(id);
  };

  const send = (e: SuggestionEntry, decision: ImproveDecision) => {
    const next = decision.decision === 'later' ? null : nextWaiting(ids, waiting, e.id);
    decide.mutate(
      { id: e.id, decision },
      {
        onSuccess: () => {
          setMode(null);
          if (next) goTo(next);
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
        if (e.state === 'proposed') openIn(e.id, 'edit');
        return;
      case 'reject':
        if (e.state === 'proposed') openIn(e.id, 'reject');
        return;
      case 'later':
        // Nothing moves: the change waits, and the focus goes on to the next one waiting.
        setMode(null);
        goTo(nextWaiting(ids, waiting, e.id));
        return;
      case 'undo':
        send(e, { decision: 'later' });
        return;
      case 'apply': {
        const c = changes.find((x) => x.suggestion.id === e.id);
        const card = results.get(e.id)?.card;
        if (card) {
          setWantStart(true);
          setStart(card);
          return;
        }
        if (!c || !canApply(e, applyFacts(c, applyOn, away))) return;
        // A repository's file writes nothing: its card comes back at once. A file is confirmed.
        if (c.applyTo?.how === 'card') sendApply({ ids: [e.id], agree: [] });
        else setConfirm(applyPlan([c]));
        return;
      }
      case 'undoApply': {
        const c = changes.find((x) => x.suggestion.id === e.id);
        if (!away && c?.applied && !c.applied.undoneAt) sendUndo(c.applied.id);
        return;
      }
      case 'copy':
        copyText(
          changeText(e),
          e.state === 'approved' || e.state === 'applied' ? DECIDE.copied : DECIDE.copiedDraft,
        );
        return;
      case 'session':
        if (e.sessionId) void router.navigate({ to: '/s/$id', params: { id: e.sessionId } });
        return;
    }
  };

  const withCard = (action: ChangeAction) => () => {
    const id = focusedCard() ?? (detailBeside() ? current?.suggestion.id : null);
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
    'improvements.apply': withCard('apply'),
  });

  // The palette's Apply all approved: the first batch with approved changes, once loaded.
  const firstApproved = batches.find((b) => applyPlan(b.changes).write.length > 0);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!askApply || asked || !firstApproved || !applyOn || away) return;
    setAsked(true);
    setConfirm(applyPlan(firstApproved.changes));
  }, [askApply, asked, firstApproved, applyOn, away]);

  if (query.isError) {
    return (
      <p className="bg-(--group-ground) flex-1 px-3 py-3 text-destructive text-sm">
        {DECIDE.batchesFailed}
      </p>
    );
  }
  if (!query.data) return null;
  if (batches.length === 0) {
    return (
      <div className="bg-(--group-ground) flex min-w-0 flex-1">
        <EmptyState icon={Layers} title={DECIDE.noBatches} className="mx-auto">
          <p>{DECIDE.noBatchesAbout}</p>
        </EmptyState>
      </div>
    );
  }
  const detail = (c: ImproveChange) => (
    <ChangeCard
      key={c.suggestion.id}
      change={c}
      names={names}
      now={now}
      mode={mode}
      pending={
        (decide.isPending && decide.variables?.id === c.suggestion.id) ||
        applyChanges.isPending ||
        undoApply.isPending
      }
      menu={menu}
      run={run}
      apply={applyFacts(c, applyOn, away)}
      applyLine={cardLines(applyState(c, applyOn), results.get(c.suggestion.id)).state}
      result={cardLines(applyState(c, applyOn), results.get(c.suggestion.id)).result}
      hasCard={!!results.get(c.suggestion.id)?.card}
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
  );

  const line = (c: ImproveChange, inline: boolean) => {
    const e = c.suggestion;
    const draft = e.draft;
    const open = inline ? picked === e.id : current?.suggestion.id === e.id;
    const words = changeText(e).replace(/\s+/g, ' ').trim();
    const warns = c.flags.filter((f) => f === 'weakens' || f === 'suspicious');
    return (
      <li key={e.id} data-change-line={e.id} data-change-state={e.state} {...menu.triggers(e)}>
        <ImprovementLine
          owner={suggestionOwner(e, names, marks, c.sessions[0] ?? e.sessionId)}
          state={e.state}
          words={words}
          second={[
            ...warns.map((f) => DECIDE.flag[f]),
            `${draft ? draftTargetWords(draft.target) : targetWords(e.target, e.scope)}${
              draft?.heading ? ` ${DECIDE.under(draft.heading)}` : ''
            }`,
            ...c.sessions.slice(0, 1).map((id) => sessionLabel(id, names)),
          ].join(' · ')}
          tone={warns.length > 0 ? 'failed' : 'plain'}
          when={e.createdAt}
          now={now}
          open={open}
          inline={inline}
          onPick={(press) => {
            const beside = detailBeside();
            if (!press && !beside) return;
            if (picked !== e.id) setMode(null);
            setPicked((before) => (press && !beside && before === e.id ? null : e.id));
          }}
          menuOpen={menu.isOpenFor(e)}
          onMenu={(button) => menu.openAt(e, button, 'button')}
          button={{ 'data-change-focus': e.id }}
        >
          {inline && open && <div className={UNDER_ROW}>{detail(c)}</div>}
        </ImprovementLine>
      </li>
    );
  };

  const list = (inline: boolean) => (
    <div
      className={cn(
        'bg-(--group-ground) relative grid w-full min-w-0 content-start gap-4 overflow-y-auto pt-2',
        GROUP_PAD,
      )}
      data-page-list='[data-change-focus][aria-current="true"]'
      {...ROW_KEYS}
    >
      <SkipTarget />
      {batches.map((b, i) => {
        const head = batchHead(b);
        const plan = applyPlan(b.changes);
        const live = [
          ...new Set(
            b.changes.flatMap((c) =>
              c.applied && !c.applied.undoneAt && c.suggestion.state === 'applied'
                ? [c.applied.batch]
                : [],
            ),
          ),
        ];
        return (
          <section
            key={b.run.id}
            data-batch={b.run.id}
            aria-label={DECIDE.batch(ago(b.run.startedAt, now))}
            className="grid min-w-0 gap-1.5"
          >
            <header className="grid gap-1 px-(--group-heading-pad)">
              <div className="grid min-w-0">
                <h2 className="type-section" data-batch-head="">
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
              <div className="flex flex-wrap gap-2 empty:hidden">
                {b.waiting > 0 && b.run.outcome !== 'running' && (
                  <ApproveRest batch={b} ask={ask && i === firstWaiting} />
                )}
                {applyOn && plan.write.length > 0 && (
                  <OnMac>
                    <Button
                      size="sm"
                      variant="outline"
                      data-apply-all={b.run.id}
                      disabled={applyChanges.isPending}
                      onClick={() => setConfirm(plan)}
                    >
                      <Check aria-hidden="true" />
                      {DECIDE.applyAll}
                    </Button>
                  </OnMac>
                )}
                {live.length > 0 && !away && <UndoApplies batches={live} />}
              </div>
            </header>
            {b.changes.length === 0 ? (
              <p className="px-(--group-heading-pad) text-muted-foreground text-sm">
                {DECIDE.noChanges}
              </p>
            ) : (
              <ul aria-label={DECIDE.changes} className={GROUP_ROWS}>
                {b.changes.map((c) => line(c, inline))}
              </ul>
            )}
            <Others entries={b.others} now={now} />
          </section>
        );
      })}
    </div>
  );

  return (
    <>
      <RowMenu menu={menu} label={(e) => ROW_MENU.menuFor((e.draft?.text ?? e.text).slice(0, 60))}>
        {(e) => (
          <MenuEntries<ChangeAction>
            entries={changeMenu(e, factsOf(e.id))}
            run={(id) => run(e, id)}
            icons={ICONS}
          />
        )}
      </RowMenu>
      <ApplyConfirm
        key={confirm ? confirm.write.map((w) => w.id).join() : 'none'}
        plan={confirm ?? { write: [], cards: [], copy: [] }}
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) setConfirm(null);
        }}
        onApply={sendApply}
      />
      <UndoDialog
        view={undoView}
        onClose={() => setUndoView(null)}
        onWrite={(id, base) => sendUndo(id, base)}
      />
      {wantStart && (
        <Suspense fallback={null}>
          <NewSessionDialog
            open={start !== null}
            onOpenChange={(o) => {
              if (!o) setStart(null);
            }}
            seed={
              start
                ? {
                    project: start.projectId ?? null,
                    folder: start.folder ?? null,
                    prompt: start.prompt,
                  }
                : {}
            }
            context={NO_CONTEXT}
            returnFocus={() => null}
            onStarted={(session) => {
              setStart(null);
              void router.history.push(`/sessions/${session.id}`);
            }}
          />
        </Suspense>
      )}
      <ListDetail
        list={list}
        detail={
          <DetailPane back={IMPROVE.back} onBack={() => setPicked(null)}>
            {current && detail(current)}
          </DetailPane>
        }
        open={isOpen}
        keep="vitrine.improvements.listWidth"
        under
      />
    </>
  );
}
