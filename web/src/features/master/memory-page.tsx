// The master's Memory page (docs/master.md, "Memory"): what it remembers, grouped by scope, each
// memory with its kind, source and last use; Edit (the earlier text is kept), Pin and Delete in
// each memory's menu, "Forget everything about this project" on a project's group, Export as
// Markdown in the header. With masterMemory off it says so: Delete and Export still work.
import type { MasterMemory, MasterMemoryKind, MasterMemoryState } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, Pin } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { editMemory, forgetMemory, forgetProjectMemory, masterMemory } from '@/api/master';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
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
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { MASTER } from '@/lib/glossary';
import { MEMORY_TEXT } from '@/lib/glossary-master';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  type MemoryAction,
  type MemoryGroup,
  memoryFilename,
  memoryGroups,
  memoryLine,
  memoryMarkdown,
  memoryMenu,
} from '@/lib/master-memory';

const QUERY_KEY = ['master', 'memory'] as const;
const KINDS: MasterMemoryKind[] = ['preference', 'fact', 'decision', 'rule', 'note'];
const MAX = 500;

function download(memories: readonly MasterMemory[]): void {
  const now = Date.now();
  const url = URL.createObjectURL(
    new Blob([memoryMarkdown(memories, now)], { type: 'text/markdown' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = memoryFilename(now);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MemoryPage(): ReactNode {
  const queryClient = useQueryClient();
  const { data, error: loadError } = useQuery({ queryKey: QUERY_KEY, queryFn: masterMemory });
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MasterMemory | null>(null);
  const [deleting, setDeleting] = useState<MasterMemory | null>(null);
  const [forgetting, setForgetting] = useState<MemoryGroup | null>(null);
  const menu = useRowMenu<MasterMemory>((a, b) => a.id === b.id);
  const now = Date.now();
  const enabled = data?.enabled !== false;
  const memories = data?.memories ?? [];

  const change = async (call: () => Promise<MasterMemoryState>): Promise<boolean> => {
    try {
      queryClient.setQueryData(QUERY_KEY, await call());
      setError(null);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const run = (m: MasterMemory, id: MemoryAction) => {
    if (id === 'edit') setEditing(m);
    else if (id === 'pin') void change(() => editMemory(m.id, { pinned: !m.pinned }));
    else setDeleting(m);
  };

  return (
    <PageFrame
      crumb={MEMORY_TEXT.title}
      underBoard={false}
      parents={[
        <Link key="master" to="/master">
          {MASTER}
        </Link>,
      ]}
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={memories.length === 0}
          onClick={() => download(memories)}
        >
          <Download aria-hidden="true" />
          <span className="max-sm:sr-only">{MEMORY_TEXT.export}</span>
        </Button>
      }
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <header>
          <PageTitle>{MEMORY_TEXT.title}</PageTitle>
          <p className="mt-1 text-muted-foreground text-sm">{MEMORY_TEXT.about}</p>
          {memories.length > 0 && (
            <p className="mt-1 text-muted-foreground text-xs">{MEMORY_TEXT.keys}</p>
          )}
        </header>
        {!enabled && (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm" data-memory-off="">
            {MEMORY_TEXT.off}
          </p>
        )}
        {(error ?? loadError) && (
          <p role="alert" className="text-destructive text-sm">
            {error ?? (loadError instanceof Error ? loadError.message : String(loadError))}
          </p>
        )}
        {data && memories.length === 0 && (
          <p className="text-muted-foreground text-sm">{MEMORY_TEXT.empty}</p>
        )}
        {memoryGroups(memories).map((group) => (
          <section key={group.key} aria-labelledby={`memory-${group.key}`} className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`memory-${group.key}`} className="font-medium text-sm">
                {group.title}
              </h2>
              {group.scope === 'project' && group.scopeId && (
                <Button variant="ghost" size="sm" onClick={() => setForgetting(group)}>
                  {MEMORY_TEXT.forgetProject}
                </Button>
              )}
            </div>
            <ul className="grid gap-2">
              {group.memories.map((m) => (
                <li
                  key={m.id}
                  data-memory={m.id}
                  className="flex items-start gap-2 rounded-xl bg-card px-3 py-2 shadow-card"
                  {...menu.triggers(m)}
                >
                  <div className="min-w-0 grow">
                    <p className="whitespace-pre-wrap break-words text-sm">
                      {m.pinned && (
                        <Badge variant="secondary" className="me-1.5 align-middle">
                          <Pin aria-hidden="true" />
                          {MEMORY_TEXT.pinned}
                        </Badge>
                      )}
                      {m.text}
                    </p>
                    <p className="mt-0.5 text-muted-foreground text-xs">{memoryLine(m, now)}</p>
                  </div>
                  <MoreButton
                    name={m.text}
                    expanded={menu.isOpenFor(m)}
                    onOpen={(button) => menu.openAt(m, button, 'button')}
                    className="pointer-coarse:size-11"
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <RowMenu menu={menu} label={(m) => ROW_MENU.menuFor(m.text)}>
        {(m) => (
          <MenuEntries<MemoryAction> entries={memoryMenu(m, enabled)} run={(id) => run(m, id)} />
        )}
      </RowMenu>
      {editing && (
        <EditDialog
          memory={editing}
          onClose={() => setEditing(null)}
          onSave={async (text, kind) => {
            if (await change(() => editMemory(editing.id, { text, kind }))) setEditing(null);
          }}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{MEMORY_TEXT.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleting?.text}” {MEMORY_TEXT.deleteBody}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{MEMORY_TEXT.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const m = deleting;
                if (m) void change(() => forgetMemory(m.id));
              }}
            >
              {MEMORY_TEXT.delete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={forgetting !== null} onOpenChange={(o) => !o && setForgetting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {MEMORY_TEXT.forgetProjectTitle(forgetting?.name ?? '')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {MEMORY_TEXT.forgetProjectBody(forgetting?.memories.length ?? 0)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{MEMORY_TEXT.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const project = forgetting?.scopeId;
                if (project) void change(() => forgetProjectMemory(project));
              }}
            >
              {MEMORY_TEXT.forget}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  );
}

function EditDialog({
  memory,
  onClose,
  onSave,
}: {
  memory: MasterMemory;
  onClose: () => void;
  onSave: (text: string, kind: MasterMemoryKind) => Promise<void>;
}) {
  const [text, setText] = useState(memory.text);
  const [kind, setKind] = useState<MasterMemoryKind>(memory.kind);
  const [saving, setSaving] = useState(false);
  const words = text.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!words || words.length > MAX) return;
            setSaving(true);
            void onSave(words, kind).finally(() => setSaving(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>{MEMORY_TEXT.editTitle}</DialogTitle>
            <DialogDescription>{MEMORY_TEXT.editAbout}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="memory-text">{MEMORY_TEXT.text}</Label>
            <Textarea
              id="memory-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={4}
              aria-invalid={words.length > MAX}
            />
            <p className="text-muted-foreground text-xs">{MEMORY_TEXT.count(words.length, MAX)}</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="memory-kind">{MEMORY_TEXT.kindLabel}</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as MasterMemoryKind)}>
              <SelectTrigger id="memory-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {MEMORY_TEXT.kind[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {MEMORY_TEXT.cancel}
            </Button>
            <Button type="submit" disabled={saving || !words || words.length > MAX}>
              {MEMORY_TEXT.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
