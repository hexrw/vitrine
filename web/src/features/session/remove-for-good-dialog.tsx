// Remove for good (docs/sessions.md, "Removing for good"): the confirmation, with the preview of
// what goes (from the server, which changes nothing for it), the ones refused and why, that
// Claude Code's transcripts stay on disk and that it cannot be undone; above ten sessions the
// count is typed. A rewound session's conversation before the rewind goes with it, unless its box
// is unchecked. The Sessions page, its row and choice menus and a session's own page open it.
import type { SessionRemovalResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { removalPreviewQuery, useRemoveForGood } from '@/api/lifecycle';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { REMOVE_FOR_GOOD as W } from '@/lib/glossary';
import {
  beforeLines,
  canRemove,
  needsTypedCount,
  previewLines,
  refusedLines,
  removalCount,
} from '@/lib/remove-for-good';

export function RemoveForGoodDialog({
  ids,
  onClose,
  onRemoved,
}: {
  /** The rows to remove (hosted ids or Claude session ids); null or empty: closed. */
  ids: readonly string[] | null;
  onClose: () => void;
  onRemoved?: (done: SessionRemovalResponse) => void;
}) {
  const open = ids !== null && ids.length > 0;
  const named = ids ?? [];
  const [keepBefore, setKeepBefore] = useState(false);
  const preview = useQuery({ ...removalPreviewQuery(named, keepBefore), enabled: open });
  const remove = useRemoveForGood();
  const [typed, setTyped] = useState('');
  const field = useId();
  const too = useId();
  const p = preview.data;
  const n = p ? removalCount(named, p) : 0;
  const before = beforeLines(p?.before, Date.now());
  const ready = p !== undefined && canRemove(n, typed) && !remove.isPending;
  const close = () => {
    setTyped('');
    setKeepBefore(false);
    onClose();
  };
  const go = () => {
    if (!ready) return;
    remove.mutate(
      { ids: named, keepBefore },
      {
        onSuccess: (done) => {
          toast.success(W.removed(removalCount(named, done)));
          close();
          onRemoved?.(done);
        },
        onError: (error) => toast.error(W.failed, { description: error.message }),
      },
    );
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <AlertDialogContent data-remove-for-good="">
        <AlertDialogHeader>
          <AlertDialogTitle>{W.title(p ? n : named.length)}</AlertDialogTitle>
          <AlertDialogDescription>{W.goes}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3 text-sm">
          {preview.isPending ? (
            <p role="status" className="text-muted-foreground">
              {W.measuring}
            </p>
          ) : preview.error || !p ? (
            <p role="alert">{W.previewFailed}</p>
          ) : (
            <>
              {n > 0 && previewLines(p).length > 0 && (
                <ul className="list-disc pl-5" data-preview="">
                  {previewLines(p).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
              {before.length > 0 && (
                <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1" data-before="">
                  <Checkbox
                    id={too}
                    className="mt-0.5"
                    checked={!keepBefore}
                    onCheckedChange={(on) => setKeepBefore(on !== true)}
                    aria-describedby={`${too}-note`}
                  />
                  <Label htmlFor={too} className="leading-normal">
                    {W.before(before.length)}
                  </Label>
                  <div id={`${too}-note`} className="col-start-2 text-muted-foreground">
                    <ul>
                      {before.map((b) => (
                        <li key={b.id} className="break-words">
                          {b.line}
                        </li>
                      ))}
                    </ul>
                    <p>{W.beforeNote}</p>
                  </div>
                </div>
              )}
              <p>{W.stays}</p>
              <p className="font-semibold">{W.noUndo}</p>
              {p.refused.length > 0 && (
                <div data-refused="">
                  <p className="font-semibold">{n === 0 ? W.nothing : W.refusedHeading}</p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {refusedLines(p.refused).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {needsTypedCount(n) && (
                <div className="grid gap-1.5">
                  <Label htmlFor={field}>{W.typeCount(n)}</Label>
                  <Input
                    id={field}
                    inputMode="numeric"
                    autoComplete="off"
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') go();
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{W.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!ready}
            onClick={(event) => {
              // It closes once the removal has gone through, not on the click.
              event.preventDefault();
              go();
            }}
          >
            {W.confirm(n)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
