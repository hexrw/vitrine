// Undo in a toast, and on `z` while that toast shows (docs/web.md, "To do, the frame"): the newest
// one offered. The toast tells when it has gone, so a pointer resting on it keeps the key too.
import { toast } from 'sonner';
import { phoneNow, undoToastAt } from '@/hooks/use-phone';
import { UNDO } from '@/lib/glossary-todo';
import { UNDO_DESK_MS, UNDO_TOAST_MS } from '@/lib/swipe';

let last: { id: string | number; run: () => void } | null = null;

/** Says what was done, with Undo: ten seconds at a desk, the phone's time on a phone. */
export function toastUndo(words: string, run: () => void, description?: string): void {
  const gone = (t: { id: string | number }) => {
    if (last?.id === t.id) last = null;
  };
  const id = toast.success(words, {
    description,
    ...undoToastAt(),
    duration: phoneNow() ? UNDO_TOAST_MS : UNDO_DESK_MS,
    action: { label: UNDO, onClick: run },
    onDismiss: gone,
    onAutoClose: gone,
  });
  last = { id, run };
}

const listeners = new Set<(ids: readonly string[]) => void>();

/** Hears which items an Undo put back on the list, wherever they were answered; returns its end. */
export function onPutBack(listener: (ids: readonly string[]) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** An Undo put these questions back. */
export function putBack(ids: readonly string[]): void {
  for (const listener of listeners) listener(ids);
}

/** Takes back what the newest toast offers to; false when none does. */
export function undoLast(): boolean {
  const offer = last;
  if (!offer) return false;
  last = null;
  toast.dismiss(offer.id);
  offer.run();
  return true;
}
