// "Go with their defaults": what each of the chosen questions does if nobody answers, a line each,
// before one press agrees to all of them.
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { DEFAULTS } from '@/lib/glossary-todo';
import type { DefaultLine } from '@/lib/todo-default';

export function DefaultsDialog({
  lines,
  onGo,
  onClose,
}: {
  lines: readonly DefaultLine[];
  onGo: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="sm:max-w-xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{DEFAULTS.title}</AlertDialogTitle>
          <AlertDialogDescription>{DEFAULTS.about}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul data-defaults="" className="grid max-h-[50dvh] gap-3 overflow-y-auto">
          {lines.map(({ item, session, question, words }) => (
            <li key={item.record.id} className="grid min-w-0 gap-0.5 text-sm">
              <span className="truncate text-muted-foreground text-xs">{session}</span>
              <span className="[overflow-wrap:anywhere]">{question}</span>
              {/* Whole: nobody agrees to words they have not seen. */}
              <span className="font-semibold [overflow-wrap:anywhere]">{words}</span>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{DEFAULTS.cancel}</AlertDialogCancel>
          <AlertDialogAction onClick={onGo}>{DEFAULTS.confirm(lines.length)}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
