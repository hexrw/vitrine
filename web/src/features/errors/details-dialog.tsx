// The details of a failed action, from its toast's Details: a dialog with the same details and
// Copy details as every other error surface. One at a time, opened through `showDetails`.
import { type ReactNode, useSyncExternalStore } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { ErrorView } from '@/lib/errors';
import { ErrorDetails } from './error-details';

let shown: ErrorView | null = null;
const listeners = new Set<() => void>();

function set(view: ErrorView | null): void {
  shown = view;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens the details of a failure. */
export const showDetails = (view: ErrorView): void => set(view);

export function DetailsDialog(): ReactNode {
  const view = useSyncExternalStore(subscribe, () => shown);
  return (
    <Dialog open={view !== null} onOpenChange={(open) => !open && set(null)}>
      {view && (
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{view.title}</DialogTitle>
            <DialogDescription>{view.hint}</DialogDescription>
          </DialogHeader>
          <ErrorDetails view={view} open />
        </DialogContent>
      )}
    </Dialog>
  );
}
