import { MADE_UP, runsShell, SAVED_ARG_TYPES, SAVED_KINDS } from '@shared/saved-actions';
import type { SavedArg, SavedArgType, SavedDraft, SavedKind } from '@shared/types';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useRunAction, useSaveAction } from '@/api/saved-actions';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InlineError } from '@/features/errors/error-box';
import { useReturnFocus } from '@/hooks/use-return-focus';
import { SAVED_ACTIONS } from '@/lib/glossary-saved';
import { ARG_TYPES, ARGS_MAX, kindChoices, moreArgs, valuesFor } from '@/lib/saved-actions';
import { SavedOutcome, SavedValues } from './saved-action-run';

const WORDS = SAVED_ACTIONS.editor;

function Inputs({
  args,
  onChange,
}: {
  args: readonly SavedArg[];
  onChange: (args: SavedArg[]) => void;
}) {
  const change = (n: number, more: Partial<SavedArg>) =>
    onChange(args.map((arg, at) => (at === n ? { ...arg, ...more } : arg)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-semibold">{WORDS.inputs}</legend>
      <p className="text-muted-foreground text-xs">{WORDS.inputsAbout}</p>
      {args.map((arg, n) => (
        // By its place: a name changes as it is typed.
        // biome-ignore lint/suspicious/noArrayIndexKey: at most three, in a fixed order
        <div key={n} className="flex flex-wrap gap-2">
          <Input
            aria-label={WORDS.inputName(n + 1)}
            className="flex-[1_1_8rem]"
            value={arg.name}
            onChange={(e) => change(n, { name: e.target.value })}
          />
          <Select
            value={arg.type}
            onValueChange={(type) => change(n, { type: type as SavedArgType })}
          >
            <SelectTrigger aria-label={WORDS.inputType(n + 1)} className="flex-[1_1_12rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ARG_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {SAVED_ARG_TYPES[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            aria-label={WORDS.removeInput(arg.name)}
            onClick={() => onChange(args.filter((_, at) => at !== n))}
          >
            {SAVED_ACTIONS.remove}
          </Button>
        </div>
      ))}
      {args.length < ARGS_MAX && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="justify-self-start"
          onClick={() => onChange(moreArgs(args))}
        >
          {WORDS.addInput}
        </Button>
      )}
    </fieldset>
  );
}

function Flag({
  label,
  about,
  checked,
  onChange,
}: {
  label: string;
  about: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-1">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-about`} className="text-muted-foreground text-xs">
          {about}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-about`}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/** One saved action, a new one (`id` null) or one of the list, with Test on the text as it stands. */
export function SavedActionEditor({
  id: actionId,
  draft: first,
  kinds,
  note,
  onClose,
}: {
  id: string | null;
  draft: SavedDraft;
  kinds: readonly SavedKind[];
  /** Why nothing can be run now. */
  note: string | null;
  onClose: () => void;
}) {
  const id = useId();
  const returnFocus = useReturnFocus();
  const [draft, setDraft] = useState(first);
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useSaveAction();
  const run = useRunAction();
  const set = (more: Partial<SavedDraft>) => setDraft((now) => ({ ...now, ...more }));
  const { kind, text, args } = draft;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{actionId === null ? WORDS.create : WORDS.change}</DialogTitle>
          <DialogDescription>{WORDS.about}</DialogDescription>
        </DialogHeader>
        <form
          data-saved-editor=""
          className="grid gap-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { id: actionId, draft },
              {
                onSuccess: () => {
                  toast.success(SAVED_ACTIONS.saved);
                  onClose();
                },
              },
            );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`}>{WORDS.name}</Label>
            <Input
              id={`${id}-name`}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-kind`}>{WORDS.kind}</Label>
            <Select value={kind} onValueChange={(next) => set({ kind: next as SavedKind })}>
              <SelectTrigger id={`${id}-kind`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kindChoices(kinds, kind).map((one) => (
                  <SelectItem key={one} value={one}>
                    {SAVED_KINDS[one].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-about`}>{WORDS.does}</Label>
            <Input
              id={`${id}-about`}
              value={draft.about}
              onChange={(e) => set({ about: e.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-text`}>{WORDS.text}</Label>
            <p id={`${id}-text-about`} className="text-muted-foreground text-xs">
              {SAVED_KINDS[kind].text}
            </p>
            <Textarea
              id={`${id}-text`}
              aria-describedby={`${id}-text-about`}
              className="min-h-40 font-mono text-xs"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              value={text}
              onChange={(e) => set({ text: e.target.value })}
            />
            {runsShell(text) && <p data-runs-shell="">{WORDS.shell}</p>}
          </div>
          <Inputs args={args} onChange={(next) => set({ args: next })} />
          <Flag
            label={WORDS.sessions}
            about={WORDS.sessionsAbout}
            checked={draft.sessions}
            onChange={(sessions) => set({ sessions, whileAway: sessions && draft.whileAway })}
          />
          {draft.sessions && (
            <Flag
              label={WORDS.whileAway}
              about={WORDS.whileAwayAbout}
              checked={draft.whileAway}
              onChange={(whileAway) => set({ whileAway })}
            />
          )}
          <fieldset className="grid gap-3">
            <legend className="mb-1.5 font-semibold">{WORDS.test}</legend>
            <p className="text-muted-foreground text-xs">
              {WORDS.testAbout} {kinds.includes('applescript') && SAVED_ACTIONS.permission}
            </p>
            <SavedValues args={args} values={values} onChange={setValues} madeUp={MADE_UP} />
            {note && <p className="text-muted-foreground">{note}</p>}
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={note !== null || run.isPending}
              onClick={() =>
                run.mutate({ id: null, kind, text, args, values: valuesFor(args, values) })
              }
            >
              {WORDS.test}
            </Button>
            <SavedOutcome run={run} />
          </fieldset>
          {save.error && <InlineError title={SAVED_ACTIONS.couldNot.save} error={save.error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {SAVED_ACTIONS.cancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {SAVED_ACTIONS.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
