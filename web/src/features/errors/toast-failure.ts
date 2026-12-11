// A failed action's toast: what failed (the caller's words), why in one sentence, Try again when
// running it again can help (Reload for a page an update left behind) and Details, which opens the
// details in a dialog. Every page that toasts a failure goes through this.
import { toast } from 'sonner';
import { ERRORS } from '@/lib/glossary-errors';
import { showDetails } from './details-dialog';
import { errorView } from './view';

export function toastFailure(
  what: string,
  error: unknown,
  options: { retry?: () => void; id?: string | number } = {},
): void {
  const view = errorView(error, { surface: 'action', name: what });
  const again =
    view.kind === 'stale'
      ? { label: ERRORS.reload, onClick: () => window.location.reload() }
      : options.retry && (view.kind === 'offline' || view.kind === 'server')
        ? { label: ERRORS.tryAgain, onClick: options.retry }
        : undefined;
  toast.error(view.title, {
    id: options.id,
    description: view.hint,
    action: again,
    cancel: { label: ERRORS.details, onClick: () => showDetails(view) },
  });
}
