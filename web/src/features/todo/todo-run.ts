// What an action item or question's controls do, wherever it shows (To do, its session's page):
// one function behind its buttons, its row's menu and the palette (docs/web.md, "Where an action
// lives"), closing and reopening through To do's own writes and words.
import type { AnswerTarget } from '@shared/answers';
import type { TodoSession } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  useBackTodo,
  useCloseOlder,
  useCloseTodo,
  useLaterTodo,
  useReopen,
  useReopenMany,
} from '@/api/todo';
import { toastFailure } from '@/features/errors/toast-failure';
import { openLink } from '@/features/remote/caller';
import { whenLabel } from '@/lib/format-when';
import { ROW_MENU } from '@/lib/glossary-menus';
import { CLOSED_TOAST, LATER } from '@/lib/glossary-todo';
import { focusAfter } from '@/lib/row-menu';
import { defaultOf } from '@/lib/todo-default';
import { laterToast, laterUntil, undoLater } from '@/lib/todo-later';
import {
  closedToast,
  reopenedToast,
  type TodoAction,
  type TodoMenuItem,
  whereLink,
} from '@/lib/todo-menu';
import { wantChange } from '../answers/change-wanted';
import { useAnswerQuestion } from '../answers/use-answer-question';
import { copyText } from '../terminal/clipboard';
import { toastUndo } from './undo';

/** What running an item's action needs: its record, its session and whether Vitrine runs it. */
export interface TodoRunItem extends TodoMenuItem {
  session: Pick<TodoSession, 'id'> & AnswerTarget;
}

/**
 * Rows that left a list (`ids`, in order) hand the focus on: to the next row's first control, or
 * the one before when they were the last (`focusAfter`).
 */
export function focusNextTodo(ids: readonly string[], gone: readonly string[]): void {
  const next = focusAfter(ids, gone);
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(`[data-todo="${CSS.escape(next ?? '')}"] :is(button, a[href])`)
      ?.focus(),
  );
}

export interface TodoChange {
  /** Marks items done (a question answered) or drops them, with Undo in the toast. */
  close: (items: readonly TodoMenuItem[], state: 'done' | 'dropped') => void;
  /** Drops every open item nobody changed in so many days, the same way; `items`: the open ones. */
  closeOlder: (days: number, items: readonly TodoMenuItem[]) => void;
  reopen: (record: { id: string; text: string }) => void;
  /** Puts items off until a time, or brings those that are away back, with Undo in the toast. */
  later: (items: readonly TodoMenuItem[], until: number) => void;
  back: (items: readonly TodoMenuItem[]) => void;
  /** The one item a change is on its way for. */
  busy: string | null;
  /** A close is on its way (one item or several). */
  pending: boolean;
}

/**
 * Closing and reopening, with To do's toasts. `onGone` hears which rows left the list, `onBack`
 * which ones Undo brought back to it.
 */
export function useTodoChange(
  onGone: (ids: readonly string[]) => void,
  onBack?: (ids: readonly string[]) => void,
): TodoChange {
  const closeTodo = useCloseTodo();
  const older = useCloseOlder();
  const reopenMany = useReopenMany();
  const reopen = useReopen();
  const putOff = useLaterTodo();
  const bringBack = useBackTodo();
  const [busy, setBusy] = useState<string | null>(null);
  // mutateAsync: Undo is pressed later, perhaps on another page, where mutate's callbacks are gone.
  const takeBack = (items: readonly TodoMenuItem[], ids: readonly string[]) =>
    reopenMany.mutateAsync(ids).then(
      (r) => {
        toast.success(reopenedToast(items, r.ids));
        onBack?.(r.ids);
      },
      (error: Error) => toastFailure(CLOSED_TOAST.notReopened, error),
    );
  const said = (
    items: readonly TodoMenuItem[],
    closed: readonly string[],
    state: 'done' | 'dropped',
  ) => {
    const { words, note, undo } = closedToast(items, closed, state, Date.now());
    if (undo.length === 0) toast.success(words, { description: note });
    else toastUndo(words, () => void takeBack(items, undo), note);
    onGone(closed);
  };
  /** Undo of Later and of Bring back: each where it was before. */
  const asBefore = async (items: readonly TodoMenuItem[], moved: readonly string[]) => {
    const { back, later } = undoLater(items, moved);
    try {
      if (back.length > 0) await bringBack.mutateAsync(back);
      for (const { ids, until } of later) await putOff.mutateAsync({ ids, until });
      onBack?.(moved);
    } catch (error) {
      toastFailure(LATER.notBack, error as Error);
    }
  };
  return {
    later: (items, until) =>
      void putOff.mutateAsync({ ids: items.map((i) => i.record.id), until }).then(
        ({ ids }) => {
          const { words, note } = laterToast(items, ids, whenLabel(until, Date.now()));
          if (ids.length === 0) toast.error(LATER.failed, { description: note });
          else toastUndo(words, () => void asBefore(items, ids), note);
        },
        (error: Error) => toastFailure(LATER.failed, error),
      ),
    back: (items) =>
      void bringBack.mutateAsync(items.map((i) => i.record.id)).then(
        ({ ids }) => {
          const one = items.length === 1 ? items[0] : undefined;
          const what = one ? one.record.text : CLOSED_TOAST.items(ids.length);
          toastUndo(LATER.broughtBack(what), () => void asBefore(items, ids));
        },
        (error: Error) => toastFailure(LATER.notBack, error),
      ),
    close: (items, state) => {
      const ids = items.map((i) => i.record.id);
      setBusy(ids.length === 1 ? (ids[0] ?? null) : null);
      closeTodo.mutate(
        { ids, state },
        {
          // An older server does not say which: all of them, then.
          onSuccess: (r) => said(items, r.ids ?? ids, state),
          onError: (error) => toastFailure(CLOSED_TOAST.failed, error),
          onSettled: () => setBusy(null),
        },
      );
    },
    closeOlder: (days, items) =>
      older.mutate(days, {
        onSuccess: (r) => {
          const ids = r.ids ?? [];
          if (ids.length === 0) toast.success(CLOSED_TOAST.dropped(CLOSED_TOAST.items(r.closed)));
          else
            said(
              items.filter((i) => ids.includes(i.record.id)),
              ids,
              'dropped',
            );
        },
        onError: (error) => toastFailure(CLOSED_TOAST.failed, error),
      }),
    reopen: (record) => {
      setBusy(record.id);
      reopen.mutate(record.id, {
        onSuccess: () => {
          toast.success(CLOSED_TOAST.reopened(record.text));
          onGone([record.id]);
        },
        onError: (error) => toastFailure(CLOSED_TOAST.notReopened, error),
        onSettled: () => setBusy(null),
      });
    },
    busy,
    pending: closeTodo.isPending,
  };
}

/** A row's action, run: the same for its buttons, its menu and the palette. */
export type TodoRunner = (item: TodoRunItem, id: TodoAction, arg?: string) => void;

/**
 * Runs an item's action; `arg`: which time, for Later. Select, History and a time to be picked
 * belong to the page that shows it, which handles them before it calls this; here they do nothing.
 */
export function useTodoRun(change: TodoChange): TodoRunner {
  const navigate = useNavigate();
  const { goWithDefault } = useAnswerQuestion();
  return (item, id, arg) => {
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
        change.close([item], 'done');
        return;
      case 'drop':
        change.close([item], 'dropped');
        return;
      case 'reopen':
        change.reopen(r);
        return;
      // Its form is on its session's page, unless the page that shows it opens it there (To do).
      case 'change':
        wantChange(r.id);
        void navigate({ to: '/s/$id', params: { id: item.session.id } });
        return;
      case 'default': {
        const words = defaultOf(r);
        if (words !== null) void goWithDefault({ item, words });
        return;
      }
      case 'later': {
        const until = laterUntil(arg, Date.now());
        if (until !== null) change.later([item], until);
        return;
      }
      case 'back':
        change.back([item]);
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
