import { SAVED_ARG_TYPES } from '@shared/saved-actions';
import type { SavedAction, SavedArg } from '@shared/types';
import { useId, useState } from 'react';
import { useRunAction } from '@/api/saved-actions';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { useReturnFocus } from '@/hooks/use-return-focus';
import { SAVED_ACTIONS } from '@/lib/glossary-saved';
import { endOf, valuesFor } from '@/lib/saved-actions';

/** A field for each input's value; `madeUp`: what stands in for one left empty. */
export function SavedValues({
  args,
  values,
  onChange,
  madeUp,
}: {
  args: readonly SavedArg[];
  values: Readonly<Record<string, string>>;
  onChange: (values: Record<string, string>) => void;
  madeUp?: Readonly<Record<SavedArg['type'], string>>;
}) {
  const id = useId();
  return args.map((arg, n) => (
    // By its place: a name changes as it is typed.
    // biome-ignore lint/suspicious/noArrayIndexKey: at most three, in a fixed order
    <div key={n} className="grid gap-1.5">
      <Label htmlFor={`${id}-${n}`}>
        {arg.name}
        <span className="font-normal text-muted-foreground">{SAVED_ARG_TYPES[arg.type]}</span>
      </Label>
      <Input
        id={`${id}-${n}`}
        value={values[arg.name] ?? ''}
        placeholder={madeUp?.[arg.type]}
        onChange={(e) => onChange({ ...values, [arg.name]: e.target.value })}
      />
    </div>
  ));
}

/** What came of a run: that it runs, its answer, or why there is none. */
export function SavedOutcome({ run }: { run: ReturnType<typeof useRunAction> }) {
  if (run.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner /> {SAVED_ACTIONS.running}
      </p>
    );
  }
  if (run.error) return <InlineError title={SAVED_ACTIONS.couldNot.run} error={run.error} />;
  const end = run.data && endOf(run.data);
  if (!end) return null;
  return (
    <div role="status" data-saved-outcome={end.ok ? 'done' : 'failed'} className="grid gap-1">
      <p className="font-semibold">{end.ok ? SAVED_ACTIONS.answer : SAVED_ACTIONS.why}</p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-(--code-bg) px-2.5 py-1 font-mono text-(--code-plain) text-sm">
        {end.text}
      </pre>
    </div>
  );
}

/** Run on a saved action: its inputs, when it has any, then what came of it. */
export function SavedActionRun({ action, onClose }: { action: SavedAction; onClose: () => void }) {
  const returnFocus = useReturnFocus();
  const [values, setValues] = useState<Record<string, string>>({});
  const run = useRunAction();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent onCloseAutoFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle>{action.name}</DialogTitle>
          <DialogDescription>{action.about || SAVED_ACTIONS.permission}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate({ id: action.id, values: valuesFor(action.args, values) });
          }}
        >
          <SavedValues args={action.args} values={values} onChange={setValues} />
          <SavedOutcome run={run} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {SAVED_ACTIONS.close}
            </Button>
            <Button type="submit" disabled={run.isPending}>
              {SAVED_ACTIONS.run}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
