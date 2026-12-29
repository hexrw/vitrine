// What the Improvements page and a session page's Suggestions block share: a suggestion's state in
// a word, its row's menu, its details and Withdraw (docs/improvements.md, "The pages").
import type { SuggestionEntry, SuggestionState } from '@shared/types';
import { Link } from '@tanstack/react-router';
import {
  Copy,
  Layers,
  ListTree,
  PanelTopOpen,
  SquareArrowOutUpRight,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Fragment } from 'react';
import { toast } from 'sonner';
import { useDeleteSuggestion, useWithdrawSuggestion } from '@/api/suggestions';
import { MenuEntries, RowMenu, type RowMenuControl } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { copyText } from '@/features/terminal/clipboard';
import { ago } from '@/lib/format';
import { DECIDE, IMPROVE } from '@/lib/glossary-improvements';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  canDelete,
  canWithdraw,
  decisionWords,
  detailFields,
  type ImprovementAction,
  type ImprovementRow,
  improvementMenu,
  stateWord,
  verdictLine,
} from '@/lib/improvements';
import { cn } from '@/lib/utils';

/** A suggestion's state in a word; ink while it waits on the owner's decision. */
export function StateChip({ state, className }: { state: SuggestionState; className?: string }) {
  return (
    <span
      data-suggestion-state={state}
      className={cn(
        'shrink-0 text-xs',
        state === 'proposed' ? 'font-semibold text-foreground' : 'text-muted-foreground',
        className,
      )}
    >
      {stateWord(state)}
    </span>
  );
}

/** Withdraw, from a row's menu, its key or the details' button: one function. */
export function useWithdraw() {
  const withdraw = useWithdrawSuggestion();
  return {
    pending: withdraw.isPending ? withdraw.variables : null,
    run: (e: SuggestionEntry) =>
      withdraw.mutate(e.id, {
        onSuccess: () => toast.success(IMPROVE.withdrawn, { description: e.text, id: 'improve' }),
        onError: (error) => toastFailure(IMPROVE.withdrawFailed, error),
      }),
  };
}

/** Delete, once confirmed, from a row's menu, its key or the details' button: one function. */
export function useDelete() {
  const remove = useDeleteSuggestion();
  return {
    pending: remove.isPending ? remove.variables : null,
    run: (e: SuggestionEntry) =>
      remove.mutate(e.id, {
        onSuccess: () => toast.success(IMPROVE.deleted, { description: e.text, id: 'improve' }),
        onError: (error) => toastFailure(IMPROVE.deleteFailed, error),
      }),
  };
}

export const copyChange = (e: SuggestionEntry) => copyText(e.text, IMPROVE.copied);

const ICONS = {
  open: PanelTopOpen,
  session: SquareArrowOutUpRight,
  first: ListTree,
  copy: Copy,
  withdraw: Undo2,
  delete: Trash2,
};

/** The one menu of a suggestion's row: the page's and the session block's. */
export function SuggestionMenu({
  menu,
  isOpen,
  onSessionPage,
  run,
}: {
  menu: RowMenuControl<SuggestionEntry>;
  isOpen: (e: SuggestionEntry) => boolean;
  onSessionPage?: boolean;
  run: (e: SuggestionEntry, id: ImprovementAction) => void;
}) {
  return (
    <RowMenu menu={menu} label={(e) => ROW_MENU.menuFor(e.text.slice(0, 60))}>
      {(e) => (
        <MenuEntries<ImprovementAction>
          entries={improvementMenu(e, { open: isOpen(e), onSessionPage })}
          run={(id) => run(e, id)}
          icons={ICONS}
        />
      )}
    </RowMenu>
  );
}

/** A row's details: the change, its evidence and origin; Withdraw and Delete as buttons. */
export function SuggestionDetails({
  entry,
  row,
  now,
  onSessionPage,
  withdrawing,
  onWithdraw,
  deleting,
  onDelete,
  onFirst,
}: {
  entry: SuggestionEntry;
  row: ImprovementRow;
  now: number;
  onSessionPage?: boolean;
  withdrawing: boolean;
  onWithdraw: () => void;
  /** The Improvements page's Delete (a session's block has none). */
  deleting?: boolean;
  onDelete?: () => void;
  onFirst?: () => void;
}) {
  return (
    <div className="grid max-w-[80ch] gap-3 text-sm">
      <div>
        <h3 className="mb-1 text-muted-foreground text-xs">{IMPROVE.field.change}</h3>
        <p className="whitespace-pre-wrap break-words text-base">{entry.text}</p>
      </div>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5">
        {detailFields(entry).map((f) => (
          <Fragment key={f.label}>
            <dt className="text-muted-foreground">{f.label}</dt>
            <dd className={cn('whitespace-pre-wrap break-words', f.code && 'font-mono text-xs')}>
              {f.value}
            </dd>
          </Fragment>
        ))}
        {row.session && !onSessionPage && (
          <>
            <dt className="text-muted-foreground">{IMPROVE.field.session}</dt>
            <dd className="min-w-0">
              <Link
                to="/s/$id"
                params={{ id: row.session.id }}
                className="break-words text-link no-underline hover:underline"
              >
                {row.session.name}
              </Link>
            </dd>
          </>
        )}
        {row.project && (
          <>
            <dt className="text-muted-foreground">{IMPROVE.field.project}</dt>
            <dd className="min-w-0">
              <Link
                to="/p/$id"
                params={{ id: row.project.id }}
                className="break-words text-link no-underline hover:underline"
              >
                {row.project.name}
              </Link>
            </dd>
          </>
        )}
      </dl>
      <p className="text-muted-foreground text-xs">
        {IMPROVE.stateBy(row.state, row.stateBy)}
        {row.stateAt ? `, ${ago(row.stateAt, now)}` : ''}
      </p>
      {verdictLine(entry) && (
        <p data-verdict-line="" className="text-sm">
          {verdictLine(entry)}
          {decisionWords(entry) ? ` · ${decisionWords(entry)}` : ''}{' '}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {/* A proposed one is decided in its batch, where its drafted change is. */}
        {entry.batchId && (
          <Button asChild size="sm" variant={entry.state === 'proposed' ? 'default' : 'outline'}>
            <Link
              to="/improvements"
              search={{ view: 'batches', batch: entry.batchId }}
              className="no-underline"
            >
              <Layers aria-hidden="true" />
              {DECIDE.openBatch}
            </Link>
          </Button>
        )}
        {canWithdraw(entry.state) && (
          <Button size="sm" variant="outline" disabled={withdrawing} onClick={onWithdraw}>
            <Undo2 aria-hidden="true" />
            {IMPROVE.withdraw}
          </Button>
        )}
        {canDelete(entry.state) && onDelete && (
          <Button size="sm" variant="outline" disabled={deleting} onClick={onDelete}>
            <Trash2 aria-hidden="true" />
            {IMPROVE.delete}
          </Button>
        )}
        {row.duplicateOf && onFirst && (
          <Button size="sm" variant="ghost" onClick={onFirst}>
            <ListTree aria-hidden="true" />
            {IMPROVE.showFirst}
          </Button>
        )}
      </div>
    </div>
  );
}
