// The project page's Sections (docs/project-sections.md): the sections every session of the
// project fills on its page, with the owner's instructions. Add, edit, move, turn off and on,
// remove; where they are kept. A part of its own, at the end of the page, offering Add to the
// palette while it shows. Loaded with the project page.
import type { ProjectSection, ProjectSectionsResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CircleAlert, MoreHorizontal, Plus, Power, Trash2 } from 'lucide-react';
import { lazy, Suspense, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api/client';
import {
  addSection,
  changeSection,
  orderSections,
  projectSectionsQuery,
  removeSection,
} from '@/api/sections';
import { EmptyLine } from '@/components/empty-state';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { useOfferActions } from '@/features/palette/page-actions';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { loadMarkdown } from '@/lazy';
import { SECTIONS } from '@/lib/glossary-sections';
import {
  changed,
  costLine,
  type DraftProblems,
  draftOf,
  draftProblems,
  hasProblems,
  inputOf,
  movedOrder,
  patchOf,
  type SectionDraft,
  sectionLine,
} from '@/lib/project-sections';
import { cn } from '@/lib/utils';

const Markdown = lazy(loadMarkdown);

const HEADING = 'type-section';
const LIST = 'card divide-y overflow-hidden';
/** The part's anchor on the project page: /p/<id>#sections, and #section-<id> for one. */
export const SECTIONS_ANCHOR = 'sections';
export const sectionAnchor = (id: string) => `section-${id}`;

type Editing = { kind: 'add' } | { kind: 'edit'; id: string } | null;

export function ProjectSectionsPart({ project, name }: { project: string; name: string }) {
  const queryClient = useQueryClient();
  const query = useQuery(projectSectionsQuery(project));
  const [editing, setEditing] = useState<Editing>(null);
  const [removing, setRemoving] = useState<ProjectSection | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const key = projectSectionsQuery(project).queryKey;
  const keep = (next: ProjectSectionsResponse) => queryClient.setQueryData(key, next);

  useOfferActions({
    title: name,
    actions: [
      {
        id: 'add-section',
        label: SECTIONS.addLong,
        hint: null,
        disabled: onlyOnMac(),
        run: () => setEditing({ kind: 'add' }),
      },
    ],
  });

  const data = query.data;
  const sections = data?.sections ?? [];
  const open = editing?.kind === 'edit' ? sections.find((s) => s.id === editing.id) : null;

  const move = (section: ProjectSection, by: -1 | 1) => {
    const order = movedOrder(
      sections.map((s) => s.id),
      section.id,
      by,
    );
    if (!order) return;
    orderSections(project, order).then(keep, (error: unknown) =>
      toastFailure(SECTIONS.notMoved, error),
    );
  };
  const toggle = (section: ProjectSection) =>
    changeSection(project, section.id, { enabled: !section.enabled }).then(keep, (error: unknown) =>
      toastFailure(SECTIONS.notSwitched, error),
    );

  return (
    <section
      id={SECTIONS_ANCHOR}
      aria-labelledby="project-sections"
      className="mt-8 scroll-mt-20"
      data-project-sections=""
    >
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="project-sections" className={HEADING}>
          {SECTIONS.heading}{' '}
          {sections.length > 0 && (
            <span className="font-normal text-muted-foreground tabular-nums">
              {sections.length}
            </span>
          )}
        </h2>
        <OnMac>
          <Button
            ref={addButton}
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => setEditing({ kind: 'add' })}
            disabled={!data}
          >
            <Plus aria-hidden="true" />
            {SECTIONS.add}
          </Button>
        </OnMac>
      </div>
      <p className="mb-3 max-w-[72ch] text-muted-foreground text-sm">{SECTIONS.about}</p>

      {query.error ? (
        <InlineError
          error={query.error}
          title={SECTIONS.couldNotRead}
          retrying={query.isFetching}
          onTryAgain={() => void query.refetch()}
        />
      ) : !data ? (
        <Skeleton className="h-16 rounded-2xl" />
      ) : sections.length === 0 ? (
        <EmptyLine>{SECTIONS.empty}</EmptyLine>
      ) : (
        <ul className={LIST} aria-label={SECTIONS.heading}>
          {sections.map((section, i) => (
            <SectionRow
              key={section.id}
              section={section}
              filled={data.filled[section.id] ?? 0}
              first={i === 0}
              last={i === sections.length - 1}
              onEdit={() => setEditing({ kind: 'edit', id: section.id })}
              onMove={(by) => move(section, by)}
              onToggle={() => void toggle(section)}
              onRemove={() => setRemoving(section)}
            />
          ))}
        </ul>
      )}
      {data?.folder && (
        <p className="mt-2 text-muted-foreground text-xs">
          {SECTIONS.keptIn} <span className="break-all text-foreground">{data.folder}</span>
        </p>
      )}

      <Dialog
        open={editing !== null}
        onOpenChange={(next) => {
          if (!next) setEditing(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
        >
          <DialogHeader>
            <DialogTitle>
              {open ? SECTIONS.form.editTitle(open.title) : SECTIONS.form.addTitle}
            </DialogTitle>
            <DialogDescription>{SECTIONS.form.description}</DialogDescription>
          </DialogHeader>
          {data && editing && (
            <SectionForm
              // Mounted on each opening, so the fields start from the section as it is now.
              key={editing.kind === 'edit' ? editing.id : 'add'}
              project={project}
              section={open ?? null}
              titles={sections.filter((s) => s.id !== open?.id).map((s) => s.title)}
              instructionsMax={data.limits.instructionsMax}
              onSaved={(next, title) => {
                setEditing(null);
                if (!next) return;
                keep(next);
                toast.success(open ? SECTIONS.form.saved(title) : SECTIONS.form.added(title));
              }}
              onStale={() => void query.refetch()}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {SECTIONS.removeDialog.title(removing?.title ?? '')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {SECTIONS.removeDialog.body(removing ? (data?.filled[removing.id] ?? 0) : 0)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{SECTIONS.form.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const gone = removing;
                if (!gone) return;
                removeSection(project, gone.id).then(
                  (next) => {
                    keep(next);
                    toast.success(SECTIONS.removeDialog.removed(gone.title));
                    addButton.current?.focus();
                  },
                  (error: unknown) => toastFailure(SECTIONS.removeDialog.notRemoved, error),
                );
              }}
            >
              {SECTIONS.removeDialog.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function SectionRow({
  section,
  filled,
  first,
  last,
  onEdit,
  onMove,
  onToggle,
  onRemove,
}: {
  section: ProjectSection;
  filled: number;
  first: boolean;
  last: boolean;
  onEdit: () => void;
  onMove: (by: -1 | 1) => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  return (
    <li
      id={sectionAnchor(section.id)}
      data-section-row={section.title}
      className="flex min-h-14 scroll-mt-24 items-center gap-2 py-2.5 pr-2 pl-4"
    >
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2">
          <span className={cn('truncate font-medium', !section.enabled && 'text-muted-foreground')}>
            {section.title}
          </span>
          {!section.enabled && (
            <Badge variant="secondary" title={SECTIONS.offNote}>
              {SECTIONS.off}
            </Badge>
          )}
        </p>
        <p className="text-muted-foreground text-sm sm:truncate">{sectionLine(section)}</p>
        {section.missing && (
          <p className="mt-0.5 flex items-center gap-1.5 text-destructive text-xs">
            <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
            {SECTIONS.missingFile}
          </p>
        )}
      </div>
      {filled > 0 && (
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums max-sm:hidden">
          {SECTIONS.filled(filled)}
        </span>
      )}
      <OnMac quiet>
        <Button
          variant="ghost"
          size="sm"
          onClick={onEdit}
          aria-label={`${SECTIONS.edit} ${section.title}`}
        >
          {SECTIONS.edit}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={SECTIONS.more(section.title)}
              className="text-muted-foreground"
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={first} onSelect={() => onMove(-1)}>
              <ArrowUp aria-hidden="true" />
              {SECTIONS.moveUp}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={last} onSelect={() => onMove(1)}>
              <ArrowDown aria-hidden="true" />
              {SECTIONS.moveDown}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onToggle}>
              <Power aria-hidden="true" />
              {section.enabled ? SECTIONS.turnOff : SECTIONS.turnOn}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2 aria-hidden="true" />
              {SECTIONS.remove}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </OnMac>
    </li>
  );
}

function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-destructive text-xs">
      {text}
    </p>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${id}-hint`}
        className="mt-0.5"
      />
    </div>
  );
}

function SectionForm({
  project,
  section,
  titles,
  instructionsMax,
  onSaved,
  onStale,
}: {
  project: string;
  section: ProjectSection | null;
  titles: readonly string[];
  instructionsMax: number;
  /** After a save, with the sections as they are now; null when nothing changed. */
  onSaved: (next: ProjectSectionsResponse | null, title: string) => void;
  onStale: () => void;
}) {
  const id = useId();
  const [start] = useState(() => draftOf(section));
  const [draft, setDraft] = useState<SectionDraft>(start);
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  // A section read again after its file changed: its newest text replaces what was typed.
  const [seenVersion, setSeenVersion] = useState(section?.version);
  if (section && section.version !== seenVersion) {
    setSeenVersion(section.version);
    if (stale) setDraft((d) => ({ ...d, instructions: section.instructions }));
  }
  const problems: DraftProblems = tried ? draftProblems(draft, titles) : {};
  const set = <K extends keyof SectionDraft>(key: K, value: SectionDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const length = draft.instructions.length;
  const over = length > instructionsMax;
  const cost = costLine(length);

  const submit = () => {
    setTried(true);
    if (hasProblems(draftProblems(draft, titles)) || pending) return;
    if (section && !changed(draft, start) && !stale) {
      onSaved(null, section.title);
      return;
    }
    setPending(true);
    const request = section
      ? changeSection(project, section.id, patchOf(draft, section))
      : addSection(project, inputOf(draft));
    request.then(
      (next) => {
        setPending(false);
        onSaved(next, draft.title.trim());
      },
      (error: unknown) => {
        setPending(false);
        if (error instanceof ApiError && error.status === 409) {
          setStale(true);
          onStale();
          return;
        }
        toastFailure(SECTIONS.form.notSaved, error);
      },
    );
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {stale && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-foreground text-sm"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {SECTIONS.form.changedOnDisk}
        </p>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>{SECTIONS.form.title}</Label>
        <Input
          id={`${id}-title`}
          value={draft.title}
          onChange={(event) => set('title', event.target.value)}
          autoComplete="off"
          autoFocus={!section}
          maxLength={120}
          aria-invalid={!!problems.title}
          aria-describedby={`${id}-title-hint${problems.title ? ` ${id}-title-error` : ''}`}
        />
        <p id={`${id}-title-hint`} className="text-muted-foreground text-xs">
          {SECTIONS.form.titleHint}
        </p>
        <FieldError id={`${id}-title-error`} text={problems.title} />
      </div>

      <div className="grid gap-2">
        <div className="flex items-end justify-between gap-3">
          <Label htmlFor={`${id}-instructions`}>{SECTIONS.form.instructions}</Label>
        </div>
        <Tabs defaultValue="write" className="gap-2">
          <TabsList aria-label={SECTIONS.form.instructions}>
            <TabsTrigger value="write">{SECTIONS.form.write}</TabsTrigger>
            <TabsTrigger value="preview" onPointerEnter={() => void loadMarkdown()}>
              {SECTIONS.form.preview}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="write" className="grid gap-1.5">
            <Textarea
              id={`${id}-instructions`}
              value={draft.instructions}
              onChange={(event) => set('instructions', event.target.value)}
              rows={9}
              className="min-h-40 text-sm leading-6"
              aria-invalid={over || !!problems.instructions}
              aria-describedby={`${id}-instructions-hint ${id}-count`}
            />
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <p
                id={`${id}-instructions-hint`}
                className="flex-1 basis-60 text-muted-foreground text-xs"
              >
                {SECTIONS.form.instructionsHint}
              </p>
              <p
                id={`${id}-count`}
                className={cn(
                  'text-xs tabular-nums',
                  over ? 'font-medium text-destructive' : 'text-muted-foreground',
                )}
              >
                <span aria-hidden="true">{SECTIONS.form.count(length, instructionsMax)}</span>
                <span className="sr-only">{SECTIONS.form.countLabel(length, instructionsMax)}</span>
                {cost ? ` · ${cost}` : null}
              </p>
            </div>
            <FieldError id={`${id}-instructions-error`} text={problems.instructions} />
          </TabsContent>
          <TabsContent value="preview">
            <div className="max-h-80 min-h-40 overflow-y-auto rounded-md border px-3 py-2">
              {draft.instructions.trim() ? (
                <Suspense fallback={null}>
                  <Markdown text={draft.instructions} />
                </Suspense>
              ) : (
                <p className="text-muted-foreground text-sm">{SECTIONS.form.previewEmpty}</p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div className="grid gap-2">
        <Label id={`${id}-expected`}>{SECTIONS.form.expected}</Label>
        <ToggleGroup
          type="single"
          size="sm"
          spacing={0.5}
          aria-labelledby={`${id}-expected`}
          value={draft.expected}
          onValueChange={(next) => {
            if (next === 'always' || next === 'done') set('expected', next);
          }}
          className="segmented grid w-full auto-cols-fr grid-flow-col sm:w-96"
        >
          <ToggleGroupItem value="always">{SECTIONS.expected.always}</ToggleGroupItem>
          <ToggleGroupItem value="done">{SECTIONS.expected.done}</ToggleGroupItem>
        </ToggleGroup>
        <p className="text-muted-foreground text-xs">
          {SECTIONS.form.expectedHint[draft.expected]}
        </p>
      </div>

      <div className="grid gap-3 rounded-xl bg-muted/50 p-3">
        <SwitchRow
          id={`${id}-summary`}
          label={SECTIONS.form.summary}
          hint={SECTIONS.form.summaryHint}
          checked={draft.summaryRequired}
          onChange={(checked) => set('summaryRequired', checked)}
        />
        {draft.summaryRequired && (
          <fieldset className="grid gap-1.5" aria-describedby={`${id}-length-hint`}>
            <legend className="mb-1.5 text-sm">{SECTIONS.form.length}</legend>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor={`${id}-min`} className="font-normal text-muted-foreground">
                {SECTIONS.form.from}
              </Label>
              <Input
                id={`${id}-min`}
                type="number"
                inputMode="numeric"
                min={0}
                value={draft.summaryMin}
                onChange={(event) => set('summaryMin', event.target.value)}
                aria-invalid={!!problems.length}
                className="h-8 w-24 text-right tabular-nums"
              />
              <Label htmlFor={`${id}-max`} className="font-normal text-muted-foreground">
                {SECTIONS.form.to}
              </Label>
              <Input
                id={`${id}-max`}
                type="number"
                inputMode="numeric"
                min={1}
                value={draft.summaryMax}
                onChange={(event) => set('summaryMax', event.target.value)}
                aria-invalid={!!problems.length}
                className="h-8 w-24 text-right tabular-nums"
              />
            </div>
            <p id={`${id}-length-hint`} className="text-muted-foreground text-xs">
              {SECTIONS.form.lengthHint}
            </p>
            <FieldError id={`${id}-length-error`} text={problems.length} />
          </fieldset>
        )}
        <SwitchRow
          id={`${id}-item`}
          label={SECTIONS.form.item}
          hint={SECTIONS.form.itemHint}
          checked={draft.itemRequired}
          onChange={(checked) => set('itemRequired', checked)}
        />
        {section && (
          <SwitchRow
            id={`${id}-on`}
            label={SECTIONS.form.on}
            hint={SECTIONS.form.onHint}
            checked={draft.enabled}
            onChange={(checked) => set('enabled', checked)}
          />
        )}
      </div>

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline" type="button">
            {SECTIONS.form.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {pending ? SECTIONS.form.saving : SECTIONS.form.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
