// Settings, Desktop app, "Actions": the owner's saved actions (docs/desktop.md, "Saved actions"):
// the list with how each last ended, Run, the editor with Test, and examples to read first. At this
// computer only; no session has these routes.
import { SAVED_KINDS } from '@shared/saved-actions';
import type { SavedAction, SavedActionsResponse, SavedDraft } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { savedActionsQuery, useRemoveAction } from '@/api/saved-actions';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { SAVED_ACTIONS } from '@/lib/glossary-saved';
import { draftOf, emptyDraft, lastLine, startersFor } from '@/lib/saved-actions';
import { matchesText } from '@/lib/settings-page';
import { SavedActionEditor } from './saved-action-editor';
import { SavedActionRun } from './saved-action-run';

/** What the editor is open on: an action of the list, or a draft of none. */
interface Editing {
  id: string | null;
  draft: SavedDraft;
}

function Remove({ action }: { action: SavedAction }) {
  const remove = useRemoveAction();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="pointer-coarse:h-11"
          aria-label={SAVED_ACTIONS.removeLabel(action.name)}
        >
          {SAVED_ACTIONS.remove}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{SAVED_ACTIONS.removeTitle(action.name)}</AlertDialogTitle>
          <AlertDialogDescription>{SAVED_ACTIONS.removeAbout}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{SAVED_ACTIONS.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              remove.mutate(action.id, {
                onSuccess: () => toast.success(SAVED_ACTIONS.removed),
                onError: (error) => toastFailure(SAVED_ACTIONS.couldNot.remove, error),
              })
            }
          >
            {SAVED_ACTIONS.remove}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function List({
  data: { actions, kinds, note },
  onEdit,
  onRun,
}: {
  data: SavedActionsResponse;
  onEdit: (editing: Editing) => void;
  onRun: (action: SavedAction) => void;
}) {
  const now = useNow();
  if (actions.length === 0)
    return <p className="px-3 pb-2 text-muted-foreground">{SAVED_ACTIONS.empty}</p>;
  return (
    <ul>
      {actions.map((action) => (
        <li
          key={action.id}
          data-saved-action={action.id}
          className="grouped-row flex min-h-(--group-row-h) flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-1.5"
        >
          <div className="grid min-w-0 flex-[1_1_16rem]">
            <p className="break-words">{action.name}</p>
            <p className="break-words text-muted-foreground text-xs">
              {[
                SAVED_KINDS[action.kind].name,
                action.about,
                action.sessions && SAVED_ACTIONS.offered,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="line-clamp-2 break-words text-muted-foreground text-xs">
              {lastLine(action, (at) => ago(at, now))}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:h-11"
              aria-label={SAVED_ACTIONS.runLabel(action.name)}
              disabled={note !== null || !kinds.includes(action.kind)}
              onClick={() => onRun(action)}
            >
              {SAVED_ACTIONS.run}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:h-11"
              aria-label={SAVED_ACTIONS.editLabel(action.name)}
              onClick={() => onEdit({ id: action.id, draft: draftOf(action) })}
            >
              {SAVED_ACTIONS.edit}
            </Button>
            <Remove action={action} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Examples({
  data: { actions, kinds },
  onEdit,
}: {
  data: SavedActionsResponse;
  onEdit: (editing: Editing) => void;
}) {
  const starters = startersFor(kinds, actions);
  if (starters.length === 0) return null;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group grouped-row flex min-h-9 w-full items-center gap-1.5 px-3 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11">
        {SAVED_ACTIONS.examples}
        <ChevronDown aria-hidden="true" className="size-3.5 group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="px-3 pb-2 text-muted-foreground text-xs">{SAVED_ACTIONS.examplesAbout}</p>
        <ul>
          {starters.map((draft) => (
            <li
              key={draft.name}
              className="grouped-row flex min-h-(--group-row-h) flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-1.5"
            >
              <div className="grid min-w-0 flex-[1_1_16rem]">
                <p className="break-words">{draft.name}</p>
                <p className="break-words text-muted-foreground text-xs">
                  {SAVED_KINDS[draft.kind].name} · {draft.about}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:h-11"
                aria-label={SAVED_ACTIONS.lookLabel(draft.name)}
                onClick={() => onEdit({ id: null, draft })}
              >
                {SAVED_ACTIONS.look}
              </Button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** What the search finds the section by: its words, every kind's name and the owner's flag. */
export const SAVED_ACTIONS_WORDS = [
  SAVED_ACTIONS.title,
  SAVED_ACTIONS.about,
  ...Object.values(SAVED_KINDS).map((kind) => kind.name),
  SAVED_ACTIONS.editor.sessions,
  'saved script automation',
].join(' ');

/** `query`: the Settings page's search. */
export function SavedActions({ query = '' }: { query?: string }) {
  const here = !isPairedDevice();
  const data = useQuery({ ...savedActionsQuery, enabled: here }).data;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [picked, setRunning] = useState<SavedAction | null>(null);
  // The one the address names, until its dialog is closed: the desktop app's menu leads here.
  const { run } = useSearch({ from: '/settings' });
  const navigate = useNavigate({ from: '/settings' });
  if (!data) return null;
  const running = picked ?? data.actions.find((action) => action.id === run) ?? null;
  const onRan = () => {
    setRunning(null);
    if (run) {
      void navigate({
        search: (prev) => ({ ...prev, run: undefined }),
        replace: true,
        resetScroll: false,
      });
    }
  };
  return (
    <section
      aria-label={SAVED_ACTIONS.title}
      data-saved-actions=""
      data-match={(query !== '' && matchesText(SAVED_ACTIONS_WORDS, query)) || undefined}
      className="grid grid-cols-[minmax(0,1fr)] text-sm"
    >
      <div className="grouped-row flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-2">
        <div className="min-w-0 max-w-[70ch] flex-[1_1_16rem]">
          <h3 className="type-card-title">{SAVED_ACTIONS.title}</h3>
          <p className="text-muted-foreground text-xs">{SAVED_ACTIONS.about}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="pointer-coarse:h-11"
          onClick={() => setEditing({ id: null, draft: emptyDraft(data.kinds) })}
        >
          {SAVED_ACTIONS.add}
        </Button>
      </div>
      <div className="min-w-0">
        {data.note && <p className="px-3 pb-2 text-muted-foreground text-xs">{data.note}</p>}
        <List data={data} onEdit={setEditing} onRun={setRunning} />
        <Examples data={data} onEdit={setEditing} />
      </div>
      {editing && (
        <SavedActionEditor
          {...editing}
          kinds={data.kinds}
          note={data.note}
          onClose={() => setEditing(null)}
        />
      )}
      {running && <SavedActionRun action={running} onClose={onRan} />}
    </section>
  );
}
