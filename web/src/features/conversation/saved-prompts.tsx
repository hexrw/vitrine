// Saved prompts at the chat's box (docs/chat.md, "Prepared and saved prompts"), loaded when first
// opened (lazy.ts, loadSavedPrompts): the picker (this session's project's first, then
// Everywhere's, searched by name and text; choosing one puts its text into the box at the caret,
// never sends) with each one's menu (Edit, Move to this project or Everywhere, Delete with Undo),
// and the dialog that saves a prompt or changes one. A saved prompt is the owner's own text, kept
// by the server; no session, command or tool makes or changes one. Logic in lib/saved-prompts.ts.
import type { ProjectRef, SavedPrompt } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { changeSaved, createSaved, deleteSaved, savedQuery, usedSaved } from '@/api/saved-prompts';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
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
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { SAVED } from '@/lib/glossary-chat';
import {
  nameFor,
  pickerGroups,
  SAVED_EVERYWHERE,
  SAVED_NAME_MAX,
  SAVED_TEXT_MAX,
  type SavedAction,
  savedMenu,
} from '@/lib/saved-prompts';

type Project = Pick<ProjectRef, 'id' | 'name'> | null;

const ICONS = { edit: Pencil, delete: Trash2 } as const;

const failure = (words: string, error: unknown) =>
  toast.error(words, { description: error instanceof Error ? error.message : String(error) });

export function SavedPicker({
  project,
  onPick,
  onSaveBox,
  canSaveBox,
  onClose,
}: {
  project: Project;
  /** Puts the prompt's text into the box at the caret (never sends). */
  onPick: (prompt: SavedPrompt) => void;
  /** Opens the save dialog for what the box holds. */
  onSaveBox: () => void;
  canSaveBox: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const projectId = project?.id ?? null;
  const query = useQuery({ ...savedQuery(projectId), staleTime: 0 });
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<SavedPrompt | null>(null);
  const menu = useRowMenu<SavedPrompt>((a, b) => a.id === b.id);
  // A click on a row's "more" button opens its menu and does not choose the row.
  const opening = useRef(false);
  const groups = pickerGroups(query.data?.prompts ?? [], projectId, search);
  const reread = () => client.invalidateQueries({ queryKey: ['saved-prompts'] });

  const pick = (prompt: SavedPrompt) => {
    if (opening.current) {
      opening.current = false;
      return;
    }
    onPick(prompt);
    onClose();
    void usedSaved(prompt.id).then(reread, () => {});
  };
  const act = (action: SavedAction, prompt: SavedPrompt) => {
    if (action === 'edit') return setEditing(prompt);
    if (action === 'moveProject' || action === 'moveEverywhere') {
      const scope = action === 'moveProject' ? projectId : SAVED_EVERYWHERE;
      if (!scope) return;
      void changeSaved(prompt.id, { scope }).then(reread, (error: unknown) =>
        failure(SAVED.changeFailed, error),
      );
      return;
    }
    // Delete, with Undo: made again with the same name, text and place.
    void deleteSaved(prompt.id).then(
      () => {
        void reread();
        toast(SAVED.deleted(prompt.name), {
          action: {
            label: SAVED.undo,
            onClick: () =>
              void createSaved({ name: prompt.name, text: prompt.text, scope: prompt.scope }).then(
                reread,
                (error: unknown) => failure(SAVED.saveFailed, error),
              ),
          },
        });
      },
      (error: unknown) => failure(SAVED.changeFailed, error),
    );
  };

  const row = (prompt: SavedPrompt) => (
    <CommandItem
      key={prompt.id}
      value={prompt.id}
      onSelect={() => pick(prompt)}
      data-saved-prompt={prompt.name}
      className="group items-start gap-2 px-2 py-1.5"
      {...menu.triggers(prompt)}
    >
      <Bookmark aria-hidden="true" className="mt-0.5" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-semibold">{prompt.name}</span>
        <span className="truncate text-muted-foreground text-xs">
          {prompt.text.replace(/\s+/g, ' ').trim()}
        </span>
      </span>
      <span className="shrink-0 pt-0.5 text-muted-foreground text-xs">
        {SAVED.used(prompt.uses)}
      </span>
      <MoreButton
        name={SAVED.menuFor(prompt.name)}
        expanded={menu.isOpenFor(prompt)}
        onOpen={(button) => {
          // Its click reaches the row after it: the row then does not choose (pick).
          opening.current = true;
          window.setTimeout(() => {
            opening.current = false;
          }, 0);
          menu.openAt(prompt, button, 'button');
        }}
        className="size-6 pointer-coarse:size-9"
      />
    </CommandItem>
  );

  const empty = (query.data?.prompts.length ?? 0) === 0;
  return (
    <>
      <Dialog open={editing === null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          showCloseButton={false}
          className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
          data-saved-picker=""
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{SAVED.picker}</DialogTitle>
            <DialogDescription>{SAVED.pickerHint}</DialogDescription>
          </DialogHeader>
          <Command loop shouldFilter={false} className="bg-transparent">
            <CommandInput
              aria-label={SAVED.search}
              placeholder={SAVED.search}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList className="max-h-[min(24rem,55dvh)] overscroll-contain p-1.5">
              {query.isPending ? (
                <p className="px-3 py-6 text-center text-muted-foreground text-sm">
                  {SAVED.loading}
                </p>
              ) : query.isError ? (
                <p role="alert" className="px-3 py-6 text-center text-destructive text-sm">
                  {SAVED.failed}
                </p>
              ) : (
                <CommandEmpty>{empty ? SAVED.none : SAVED.noMatch}</CommandEmpty>
              )}
              {project && groups.project.length > 0 && (
                <CommandGroup heading={SAVED.projectGroup(project.name)}>
                  {groups.project.map(row)}
                </CommandGroup>
              )}
              {groups.everywhere.length > 0 && (
                <CommandGroup heading={SAVED.everywhere}>{groups.everywhere.map(row)}</CommandGroup>
              )}
            </CommandList>
          </Command>
          <div className="flex justify-end border-t p-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={!canSaveBox}
              onClick={() => {
                onClose();
                onSaveBox();
              }}
            >
              {SAVED.saveThis}
            </Button>
          </div>
          <RowMenu menu={menu} label={(p) => SAVED.menuFor(p.name)}>
            {(p) => (
              <MenuEntries<SavedAction>
                entries={savedMenu(p, { project: projectId })}
                run={(action) => act(action, p)}
                icons={ICONS}
              />
            )}
          </RowMenu>
        </DialogContent>
      </Dialog>
      {editing && (
        <SaveDialog
          editing={editing}
          text={editing.text}
          files={0}
          project={project}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/**
 * Saves a prompt (a prepared one, or what the box holds), or changes a saved one (`editing`): its
 * name, its text and where it is offered. A saved prompt holds no attachments; the dialog says so.
 */
export function SaveDialog({
  text: initialText,
  files,
  project,
  editing = null,
  onClose,
}: {
  text: string;
  /** Files the prompt has attached, which are not saved. */
  files: number;
  project: Project;
  editing?: SavedPrompt | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState(editing?.name ?? nameFor(initialText));
  const [text, setText] = useState(initialText);
  const [scope, setScope] = useState<string>(
    editing?.scope ?? (project ? project.id : SAVED_EVERYWHERE),
  );
  const [busy, setBusy] = useState(false);
  const problem = !name.trim()
    ? SAVED.nameNeeded
    : text.length > SAVED_TEXT_MAX
      ? SAVED.tooLong
      : !text.trim()
        ? SAVED.textNeeded
        : null;
  // A prompt saved for a project other than this session's keeps it as long as it is not moved.
  const otherProject =
    editing && editing.scope !== SAVED_EVERYWHERE && editing.scope !== project?.id
      ? editing.scope
      : null;

  const save = () => {
    if (problem || busy) return;
    setBusy(true);
    const input = { name: name.trim(), text, scope };
    const call = editing ? changeSaved(editing.id, input) : createSaved(input);
    void call.then(
      ({ prompt }) => {
        void client.invalidateQueries({ queryKey: ['saved-prompts'] });
        toast.success(editing ? SAVED.changed(prompt.name) : SAVED.saved(prompt.name));
        onClose();
      },
      (error: unknown) => {
        setBusy(false);
        failure(SAVED.saveFailed, error);
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-save-prompt="">
        <DialogHeader>
          <DialogTitle>{editing ? SAVED.editTitle : SAVED.saveTitle}</DialogTitle>
          <DialogDescription>{SAVED.saveHint}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="saved-prompt-name">{SAVED.name}</Label>
            <Input
              id="saved-prompt-name"
              value={name}
              maxLength={SAVED_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="saved-prompt-text">{SAVED.text}</Label>
            <Textarea
              id="saved-prompt-text"
              value={text}
              rows={5}
              className="max-h-64"
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="font-semibold text-sm" id="saved-prompt-where">
              {SAVED.where}
            </span>
            {project ? (
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                aria-labelledby="saved-prompt-where"
                value={scope}
                onValueChange={(value) => value && setScope(value)}
              >
                {otherProject && (
                  <ToggleGroupItem value={otherProject}>
                    {editing?.projectName ?? '…'}
                  </ToggleGroupItem>
                )}
                <ToggleGroupItem value={project.id}>{SAVED.thisProject}</ToggleGroupItem>
                <ToggleGroupItem value={SAVED_EVERYWHERE}>{SAVED.everywhere}</ToggleGroupItem>
              </ToggleGroup>
            ) : (
              <p className="text-muted-foreground text-sm">{SAVED.noProject}</p>
            )}
          </div>
          {files > 0 && (
            <p role="note" className="text-muted-foreground text-sm">
              {SAVED.noFiles(files)}
            </p>
          )}
          {problem && name !== '' && (
            <p role="status" className="text-destructive text-sm">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {SAVED.cancel}
            </Button>
            <Button type="submit" disabled={problem !== null || busy}>
              {SAVED.saveButton}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
