// New routine (empty, or filled in from a starter, a routine to copy or a session) and Edit
// (docs/scheduling.md, "Routines"): the two kinds (a session started with a
// prompt, or a command), the folder or a project's, the schedule in words read back before saving,
// the command that decides whether its session starts (check-field.tsx), what that session may do
// unasked, its model and effort, what happens when a time is missed, notifications, its end and the
// limits a routine may set.
import { localZone } from '@shared/repeat';
import { EFFORT_OPTION } from '@shared/start-options';
import type { RoutineView } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { activityQuery } from '@/api/page-queries';
import { projectsQuery, sessionQuery, settingsQuery } from '@/api/queries';
import { readWhenByModel, useCreateRoutine, useEditRoutine } from '@/api/routines';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import { ROUTINE_DIALOG as D, ROUTINES } from '@/lib/glossary-routines';
import { displayTitle } from '@/lib/names';
import { ROUTINE_STARTERS } from '@/lib/routine-starters';
import {
  comingTimes,
  EMPTY_FORM,
  effortChoices,
  type FieldChoice,
  type FormField,
  formOf,
  formProblem,
  type KeptWhen,
  keeps,
  modeAsks,
  modeChoices,
  modelChoices,
  NAME_MAX,
  projectFolders,
  type RoutineForm,
  type RoutineFormat,
  type RoutinePrefill,
  readWhen,
  routineCreate,
  routineEdit,
  sessionForm,
  starterForm,
  untilWords,
  usd,
  whenWords,
  withRead,
} from '@/lib/routines';
import { cn } from '@/lib/utils';
import { readFor, WhenAsker, type WhenRead } from '@/lib/when-reader';
import { CheckField } from './check-field';
import { LimitField } from './limit-field';

/** The dialog: open for a new routine (`editing` null) or for one routine's edit. */
export function RoutineDialog({
  open,
  editing,
  prefill,
  from,
  fmt,
  onOpenChange,
}: {
  open: boolean;
  editing: RoutineView | null;
  /** New routine filled in: a starter's or a copied routine's form. */
  prefill: RoutinePrefill | null;
  /** New routine filled in from this Claude session. */
  from: string | null;
  fmt: RoutineFormat;
  onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open &&
        (from && !editing ? (
          <FromSession key={from} id={from} fmt={fmt} close={close} />
        ) : (
          <RoutineDialogBody
            key={editing?.id ?? 'new'}
            editing={editing}
            prefill={prefill}
            fmt={fmt}
            close={close}
          />
        ))}
    </Dialog>
  );
}

/** New routine once the session it is made from was read; without it, an empty form that says so. */
function FromSession({ id, fmt, close }: { id: string; fmt: RoutineFormat; close: () => void }) {
  const session = useQuery(sessionQuery(id));
  const activity = useQuery(activityQuery(id));
  if (session.isPending || activity.isPending)
    return (
      <DialogContent className="sm:max-w-lg" data-routine-dialog="">
        <DialogHeader>
          <DialogTitle>{D.newTitle}</DialogTitle>
          <DialogDescription role="status">{D.readingSession}</DialogDescription>
        </DialogHeader>
      </DialogContent>
    );
  const s = session.data?.session;
  return (
    <RoutineDialogBody
      editing={null}
      prefill={s ? sessionForm(s, displayTitle(s).name, activity.data?.facts ?? null) : null}
      note={s ? null : D.noSession}
      fmt={fmt}
      close={close}
    />
  );
}

function RoutineDialogBody({
  editing,
  prefill,
  note = null,
  fmt,
  close,
}: {
  editing: RoutineView | null;
  prefill: RoutinePrefill | null;
  /** Under the title: why the form is not filled in. */
  note?: string | null;
  fmt: RoutineFormat;
  close: () => void;
}) {
  const [f, setF] = useState<RoutineForm>(() =>
    editing ? formOf(editing) : (prefill?.form ?? EMPTY_FORM),
  );
  const [starter, setStarter] = useState('');
  // Words that stand for a rule as it is (an edit's, a copied routine's), until they are changed.
  const [kept, setKept] = useState<KeptWhen | null>(() =>
    editing ? { words: formOf(editing).when, when: editing.when } : (prefill?.kept ?? null),
  );
  const startFrom = (id: string) => {
    const chosen = ROUTINE_STARTERS.find((s) => s.id === id);
    if (!chosen) return;
    const next = starterForm(chosen, Date.now(), f.cwd);
    setStarter(id);
    setKept(next.kept);
    setShown(null);
    setF(next.form);
  };
  const [shown, setShown] = useState<FormField | null>(null);
  const set = (patch: Partial<RoutineForm>) => setF((prev) => ({ ...prev, ...patch }));
  const create = useCreateRoutine();
  const edit = useEditRoutine();
  const settings = useQuery(settingsQuery).data?.settings;
  const projectsRead = useQuery(projectsQuery);
  const folders = projectFolders(projectsRead.data?.projects ?? []);
  // The Project field shows at once, disabled until the projects have loaded.
  const projectsLoading = projectsRead.isPending;
  const keptWhen = kept?.words;
  // Words the form's reader refuses go to the small model on the server, a moment after typing
  // stops (when-reader.ts); the box keeps the words as typed and reads back what came of them.
  const [read, setRead] = useState<WhenRead | null>(null);
  const keptWords = useRef(keptWhen);
  useEffect(() => {
    keptWords.current = keptWhen;
  }, [keptWhen]);
  const [asker] = useState(
    () =>
      new WhenAsker({
        clock: {
          now: () => Date.now(),
          later: (fn, ms) => {
            const timer = setTimeout(fn, ms);
            return () => clearTimeout(timer);
          },
        },
        ask: (text) => readWhenByModel(text, localZone()),
        settled: (text) => text === keptWords.current || 'when' in readWhen(text, Date.now()),
        onRead: setRead,
      }),
  );
  useEffect(() => () => asker.stop(), [asker]);
  const askModel = settings?.routineWhenReads !== 0;
  const now = Date.now();
  const keptUntil = editing ? formOf(editing).until : undefined;
  const problem = formProblem(f, now, { keptWhen, keptUntil, read });
  const ends = untilWords(f, now, fmt);
  const reading = f.when === keptWhen ? null : readWhen(f.when, now);
  const modelRead = reading && 'error' in reading ? readFor(f.when, read) : null;
  const modelPhrase = modelRead?.state === 'understood' ? modelRead.phrase : null;
  const modelWhen = modelPhrase === null ? null : readWhen(modelPhrase, now);
  // The first times of the schedule read back; words left as they were, those of its rule.
  const understood =
    reading === null
      ? (kept?.when ?? null)
      : 'when' in reading
        ? reading.when
        : modelWhen && 'when' in modelWhen
          ? modelWhen.when
          : null;
  const coming = understood ? comingTimes(understood, now) : [];
  const busy = create.isPending || edit.isPending;
  const id = (field: string) => `routine-${field}`;
  // A starter fills all but the folder: that is where the hand goes on.
  const folderNext = prefill !== null && prefill.form.name !== '' && prefill.form.cwd === '';
  const errorOf = (field: FormField) =>
    shown !== null && problem?.field === field ? problem.message : null;

  const save = () => {
    if (problem) {
      setShown(problem.field);
      document.getElementById(id(problem.field === 'limits' ? 'limit' : problem.field))?.focus();
      return;
    }
    if (editing) {
      const body = routineEdit(editing, withRead(f, now, read), now);
      if (!body) return;
      edit.mutate(
        { id: editing.id, edit: body },
        {
          onSuccess: ({ routine }) => {
            toast.success(ROUTINES.toast.saved(routine.name));
            close();
          },
          onError: (error) => toastFailure(ROUTINES.failed.save, error),
        },
      );
      return;
    }
    const body = routineCreate(withRead(f, now, read), now, undefined, kept);
    if (!body) return;
    create.mutate(body, {
      onSuccess: ({ routine }) => {
        toast.success(ROUTINES.toast.made(routine.name));
        close();
      },
      onError: (error) => toastFailure(ROUTINES.failed.save, error),
    });
  };

  const hint = (field: FormField) => {
    const message = errorOf(field);
    return message ? (
      <p id={id(`${field}-error`)} className="text-destructive text-sm" role="alert">
        {message}
      </p>
    ) : null;
  };
  const invalid = (field: FormField) => ({
    'aria-invalid': errorOf(field) !== null || undefined,
    'aria-describedby': errorOf(field) ? id(`${field}-error`) : undefined,
  });

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" data-routine-dialog="">
      <DialogHeader>
        <DialogTitle>{editing ? D.editTitle(editing.name) : D.newTitle}</DialogTitle>
        <DialogDescription>{D.description}</DialogDescription>
      </DialogHeader>
      {note && (
        <p className="text-sm" role="status">
          {note}
        </p>
      )}
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {!editing && (
          <div className="grid gap-1.5">
            <Label htmlFor={id('starter')}>{D.starter}</Label>
            <Select value={starter} onValueChange={startFrom}>
              <SelectTrigger id={id('starter')} className="w-full">
                <SelectValue placeholder={D.starterPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {ROUTINE_STARTERS.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label id={id('kind-label')}>{D.kind}</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby={id('kind-label')}
            value={f.action}
            onValueChange={(v) => (v === 'start' || v === 'run') && set({ action: v })}
            className="justify-self-start"
          >
            <ToggleGroupItem value="start">{ROUTINES.kinds.start}</ToggleGroupItem>
            <ToggleGroupItem value="run">{ROUTINES.kinds.run}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={id('name')}>{D.name}</Label>
          <Input
            id={id('name')}
            autoFocus={!folderNext}
            autoComplete="off"
            maxLength={NAME_MAX}
            placeholder={D.namePlaceholder}
            value={f.name}
            onChange={(e) => set({ name: e.target.value })}
            {...invalid('name')}
          />
          {hint('name')}
        </div>
        {f.action === 'start' ? (
          <div className="grid gap-1.5">
            <Label htmlFor={id('prompt')}>{D.prompt}</Label>
            <Textarea
              id={id('prompt')}
              rows={4}
              placeholder={D.promptPlaceholder}
              value={f.prompt}
              onChange={(e) => set({ prompt: e.target.value })}
              {...invalid('prompt')}
            />
            {hint('prompt')}
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor={id('command')}>{D.command}</Label>
            <Input
              id={id('command')}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              placeholder={D.commandPlaceholder}
              value={f.command}
              onChange={(e) => set({ command: e.target.value })}
              {...invalid('command')}
            />
            {hint('command')}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={id('cwd')}>{D.folder}</Label>
            <Input
              id={id('cwd')}
              autoFocus={folderNext}
              autoComplete="off"
              spellCheck={false}
              placeholder={D.folderPlaceholder}
              value={f.cwd}
              onChange={(e) => set({ cwd: e.target.value })}
              {...invalid('cwd')}
            />
          </div>
          {(projectsLoading || folders.length > 0) && (
            <div className="grid gap-1.5">
              <Label htmlFor={id('project')}>{D.project}</Label>
              <Select
                disabled={projectsLoading}
                value={folders.some((p) => p.path === f.cwd) ? f.cwd : ''}
                onValueChange={(cwd) => set({ cwd })}
              >
                <SelectTrigger id={id('project')} className="w-full">
                  <SelectValue
                    placeholder={projectsLoading ? D.projectsLoading : D.projectPlaceholder}
                  />
                </SelectTrigger>
                <SelectContent>
                  {folders.map((p) => (
                    <SelectItem key={p.path} value={p.path}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="sm:col-span-2">{hint('cwd')}</div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={id('when')}>{D.when}</Label>
          <Input
            id={id('when')}
            autoComplete="off"
            placeholder={D.whenPlaceholder}
            value={f.when}
            onChange={(e) => {
              set({ when: e.target.value });
              if (askModel) asker.typed(e.target.value);
            }}
            {...invalid('when')}
          />
          <p className="min-h-5 text-sm" aria-live="polite" data-routine-understood="">
            {!editing && !reading && kept ? (
              <>
                <span className="text-muted-foreground">{D.understood} </span>
                <span className="font-medium">{whenWords(kept.when, fmt)}</span>
              </>
            ) : reading && 'when' in reading ? (
              <>
                <span className="text-muted-foreground">{D.understood} </span>
                <span className="font-medium">{whenWords(reading.when, fmt)}</span>
              </>
            ) : modelPhrase !== null && modelWhen && 'when' in modelWhen ? (
              <>
                <span className="text-muted-foreground">{D.understood} </span>
                <span className="font-medium">{whenWords(modelWhen.when, fmt)}</span>
                <span className="text-muted-foreground"> {D.readAs(modelPhrase)}</span>
              </>
            ) : modelRead?.state === 'waiting' ? (
              <span className="text-muted-foreground">{D.reading}</span>
            ) : modelRead?.state === 'notUnderstood' && errorOf('when') === null ? (
              <span className="text-muted-foreground">{D.notUnderstood}</span>
            ) : reading && errorOf('when') === null ? (
              <span className="text-muted-foreground">{reading.error}</span>
            ) : null}
          </p>
          {coming.length > 1 && (
            <p className="text-muted-foreground text-xs" data-routine-coming="">
              {D.nextTimes} <span className="fact">{coming.map(fmt.when).join(', ')}</span>
            </p>
          )}
          {hint('when')}
        </div>
        {f.action === 'start' && (
          <CheckField
            f={f}
            set={set}
            id={id}
            invalid={invalid}
            hint={hint}
            onProblem={(field) => {
              setShown(field);
              document.getElementById(id(field))?.focus();
            }}
          />
        )}
        {f.action === 'start' && (
          <div className="grid items-start gap-3 sm:grid-cols-2" data-routine-start="">
            <ChoiceField
              id={id('permissions')}
              label={D.permissions}
              value={f.permissionMode}
              choices={modeChoices(settings?.startPermissionMode)}
              onChange={(v) => set({ permissionMode: v as RoutineForm['permissionMode'] })}
            >
              {modeAsks(f.permissionMode, settings?.startPermissionMode) && <> {D.asks}</>}
              {f.sessionMode === 'continued' && <> {D.modeOnce}</>}
            </ChoiceField>
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor={id('model')}>{D.model}</Label>
                <Select value={f.model} onValueChange={(model) => set({ model })}>
                  <SelectTrigger id={id('model')} className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {modelChoices(f.model).map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <ChoiceField
                id={id('effort')}
                label={EFFORT_OPTION.label}
                value={f.effort}
                choices={effortChoices(settings?.startEffort)}
                onChange={(v) => set({ effort: v as RoutineForm['effort'] })}
              />
            </div>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={id('missed')}>{D.missed}</Label>
            <Select
              value={f.missed}
              onValueChange={(v) => set({ missed: v as RoutineForm['missed'] })}
            >
              <SelectTrigger id={id('missed')} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(D.missedChoices) as RoutineForm['missed'][]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {D.missedChoices[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={id('notify')}>{D.notify}</Label>
            <Select
              value={f.notify}
              onValueChange={(v) => set({ notify: v as RoutineForm['notify'] })}
            >
              <SelectTrigger id={id('notify')} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(D.notifyChoices) as RoutineForm['notify'][]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {D.notifyChoices[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {f.notify === 'news' && (
              <p className="text-muted-foreground text-xs">{D.newsAbout[f.action]}</p>
            )}
          </div>
        </div>
        {f.action === 'start' && (
          <div className="flex items-center gap-3">
            <Switch
              id={id('continued')}
              checked={f.sessionMode === 'continued'}
              onCheckedChange={(on) => set({ sessionMode: on ? 'continued' : 'fresh' })}
            />
            <Label htmlFor={id('continued')}>{D.sessionModes.continued}</Label>
          </div>
        )}
        {f.action === 'start' && (
          <div className="grid gap-1">
            <div className="flex items-center gap-3">
              <Switch
                id={id('memory')}
                checked={f.long}
                onCheckedChange={(long) => set({ long })}
                aria-describedby={id('memory-about')}
              />
              <Label htmlFor={id('memory')}>{D.memory}</Label>
            </div>
            <p id={id('memory-about')} className="text-muted-foreground text-xs">
              {D.memoryAbout}
            </p>
          </div>
        )}
        {keeps(f) && (
          <div className="grid gap-1.5">
            <Label htmlFor={id('keepRuns')}>{D.keepRuns}</Label>
            <Input
              id={id('keepRuns')}
              inputMode="numeric"
              autoComplete="off"
              className="w-24"
              value={f.keepRuns}
              onChange={(e) => set({ keepRuns: e.target.value })}
              {...invalid('keepRuns')}
            />
            <p className="text-muted-foreground text-xs">{D.keepAbout}</p>
            {hint('keepRuns')}
          </div>
        )}
        <div className="grid gap-1.5" data-routine-end="">
          <div className="grid grid-cols-2 gap-3">
            <LimitField
              id={id('until')}
              label={D.until}
              value={f.until}
              onChange={(value) => set({ until: value })}
              invalid={invalid('until')}
              placeholder={D.untilPlaceholder}
              inputMode="text"
            />
            <LimitField
              id={id('maxRuns')}
              label={D.maxRuns}
              value={f.maxRuns}
              onChange={(maxRuns) => set({ maxRuns })}
              invalid={invalid('maxRuns')}
              placeholder={D.maxRunsPlaceholder}
            />
          </div>
          <p className="text-muted-foreground text-xs" aria-live="polite">
            {ends && <>{ends}. </>}
            {D.endAbout}
          </p>
          {hint('until')}
          {hint('maxRuns')}
        </div>
        <fieldset className="grid gap-2">
          <legend className="font-medium text-sm">{D.limits}</legend>
          <p className="text-muted-foreground text-xs">
            {D.limitsNote(
              f.action === 'start'
                ? `${settings?.routineMaxWorkMinutes ?? 60} min, ${usd(settings?.routineSpendUsd ?? 5)}, ${settings?.routineRunsPerDay ?? 30} a day`
                : `${settings?.routineScriptMinutes ?? 10} min`,
            )}
          </p>
          {f.action === 'start' ? (
            <div className="grid grid-cols-3 gap-3">
              <LimitField
                id={id('limit')}
                label={D.maxWorkMinutes}
                value={f.maxWorkMinutes}
                onChange={(maxWorkMinutes) => set({ maxWorkMinutes })}
                invalid={invalid('limits')}
              />
              <LimitField
                id={id('limit-spend')}
                label={D.maxSpendUsd}
                value={f.maxSpendUsd}
                onChange={(maxSpendUsd) => set({ maxSpendUsd })}
                invalid={invalid('limits')}
              />
              <LimitField
                id={id('limit-runs')}
                label={D.maxRunsPerDay}
                value={f.maxRunsPerDay}
                onChange={(maxRunsPerDay) => set({ maxRunsPerDay })}
                invalid={invalid('limits')}
              />
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              <LimitField
                id={id('limit')}
                label={D.timeoutMinutes}
                value={f.timeoutMinutes}
                onChange={(timeoutMinutes) => set({ timeoutMinutes })}
                invalid={invalid('limits')}
              />
            </div>
          )}
          {hint('limits')}
        </fieldset>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {D.cancel}
          </Button>
          <Button type="submit" disabled={busy}>
            {editing ? D.save : D.create}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** A choice with a line on what the chosen one does, in New session's words. */
function ChoiceField({
  id,
  label,
  value,
  choices,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  choices: readonly FieldChoice<string>[];
  onChange: (value: string) => void;
  /** After the line. */
  children?: ReactNode;
}) {
  const chosen = choices.find((c) => c.value === value);
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-describedby={`${id}-about`} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p
        id={`${id}-about`}
        className={cn('text-xs', chosen?.warn ? 'text-destructive' : 'text-muted-foreground')}
      >
        {chosen?.description}
        {children}
      </p>
    </div>
  );
}
