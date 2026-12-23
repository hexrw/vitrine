// What an action item or question's controls do, wherever it shows (To do, its session's page):
// one function behind its buttons, its row's menu and the palette (docs/web.md, "Where an action
// lives"), closing and reopening through To do's own writes and words.
import type { TodoSession } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { useCloseTodo, useReopen } from '@/api/todo';
import { toastFailure } from '@/features/errors/toast-failure';
import { openLink } from '@/features/remote/caller';
import { phoneNow } from '@/hooks/use-phone';
import { ROW_MENU } from '@/lib/glossary-menus';
import { UNDO } from '@/lib/glossary-todo';
import { focusAfter } from '@/lib/row-menu';
import { UNDO_TOAST_MS } from '@/lib/swipe';
import { type TodoAction, type TodoMenuItem, whereLink } from '@/lib/todo-menu';
import { copyText } from '../terminal/clipboard';

/** What running an item's action needs: its record, its session and whether Vitrine runs it. */
export interface TodoRunItem extends TodoMenuItem {
  session: Pick<TodoSession, 'id' | 'hostedId'>;
}

/**
 * Rows that left a list (`ids`, in order) hand the focus on: to the next row's first control, or
 * the one before when they were the last (`focusAfter`).
 */
export function focusNextTodo(ids: readonly string[], gone: readonly string[]): void {
  const next = focusAfter(ids, gone);
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(
        `[data-todo="${CSS.escape(next ?? '')}"] :is(button, a[href], [role="checkbox"])`,
      )
      ?.focus(),
  );
}

export interface TodoChange {
  /** Marks items done (a question answered) or drops them; `what` names them in the toast. */
  close: (ids: readonly string[], state: 'done' | 'dropped', what: string) => void;
  reopen: (record: { id: string; text: string }) => void;
  /** The one item a change is on its way for. */
  busy: string | null;
  /** A close is on its way (one item or several). */
  pending: boolean;
}

/** Closing and reopening, with To do's toasts; `onGone` hears which rows left the list. */
export function useTodoChange(onGone: (ids: readonly string[]) => void): TodoChange {
  const closeTodo = useCloseTodo();
  const reopen = useReopen();
  const [busy, setBusy] = useState<string | null>(null);
  // On a phone one item closed can be taken back from its toast: a swipe is easily one too many.
  const undoOf = (ids: readonly string[], what: string) => {
    const [id] = ids;
    if (!id || ids.length > 1 || !phoneNow()) return undefined;
    const undo = () =>
      reopen.mutate(id, {
        onSuccess: () => toast.success(`Reopened: ${what}`),
        onError: (error) => toastFailure('Could not reopen it', error),
      });
    return { duration: UNDO_TOAST_MS, action: { label: UNDO, onClick: undo } };
  };
  return {
    close: (ids, state, what) => {
      setBusy(ids.length === 1 ? (ids[0] ?? null) : null);
      closeTodo.mutate(
        { ids, state },
        {
          onSuccess: () => {
            toast.success(`${state === 'done' ? 'Done' : 'Dropped'}: ${what}`, undoOf(ids, what));
            onGone(ids);
          },
          onError: (error) => toastFailure('Could not change it', error),
          onSettled: () => setBusy(null),
        },
      );
    },
    reopen: (record) => {
      setBusy(record.id);
      reopen.mutate(record.id, {
        onSuccess: () => {
          toast.success(`Reopened: ${record.text}`);
          onGone([record.id]);
        },
        onError: (error) => toastFailure('Could not reopen it', error),
        onSettled: () => setBusy(null),
      });
    },
    busy,
    pending: closeTodo.isPending,
  };
}

/** A row's action, run: the same for its buttons, its menu and the palette. */
export type TodoRunner = (item: TodoRunItem, id: TodoAction) => void;

/**
 * Runs an item's action. Select and History belong to the row that shows it, which handles them
 * before it calls this; here they do nothing.
 */
export function useTodoRun(change: TodoChange): TodoRunner {
  const navigate = useNavigate();
  return (item, id) => {
    const r = item.record;
    switch (id) {
      case 'session':
        void navigate({ to: '/s/$id', params: { id: item.session.id } });
        return;
      case 'terminal':
        if (item.session.hostedId) {
          void navigate({ to: '/sessions/{-$id}', params: { id: item.session.hostedId } });
        }
        return;
      case 'link': {
        const url = r.kind === 'action' ? whereLink(r.where) : null;
        if (url) openLink(url);
        return;
      }
      case 'close':
        change.close([r.id], 'done', r.text);
        return;
      case 'drop':
        change.close([r.id], 'dropped', r.text);
        return;
      case 'reopen':
        change.reopen(r);
        return;
      case 'copyText':
        copyText(r.text, ROW_MENU.what.text);
        return;
      case 'copyDraft':
        if (r.kind === 'action' && r.draft) copyText(r.draft, ROW_MENU.what.draft);
        return;
      case 'select':
      case 'history':
        return;
    }
  };
}
