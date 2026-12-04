// Starting a session in a Vitrine terminal: a folder (the known ones offered, any typed), an
// optional Claude session to resume (one of the board's, or a pasted id), a title, a first
// prompt, and whether to answer Claude Code's folder trust dialog.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Folder, History } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { hostedSessionsQuery, useCreateHosted } from '@/api/hosted';
import { boardQuery, projectsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { TERMINAL } from '@/lib/glossary-terminal';
import { folderName, folderSuggestions, shortPath } from '@/lib/hosted';
import { titleText } from '@/lib/names';

/** Ended sessions offered to resume. */
const RESUMABLE = 5;

export function NewSessionDialog({
  open,
  onOpenChange,
  onStarted,
  size,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (session: HostedSession) => void;
  /** The terminal's box, when known: Claude starts at that size. */
  size?: { cols: number; rows: number } | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TERMINAL.newSession}</DialogTitle>
          <DialogDescription>{TERMINAL.newDescription}</DialogDescription>
        </DialogHeader>
        {/* A new form per opening: nothing typed carries over. */}
        {open && (
          <NewSessionForm onStarted={onStarted} onCancel={() => onOpenChange(false)} size={size} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewSessionForm({
  onStarted,
  onCancel,
  size,
}: {
  onStarted: (session: HostedSession) => void;
  onCancel: () => void;
  size?: { cols: number; rows: number } | null;
}) {
  const ids = { folder: useId(), resume: useId(), title: useId(), prompt: useId(), trust: useId() };
  const [folder, setFolder] = useState('');
  const [resume, setResume] = useState('');
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [trust, setTrust] = useState(false);
  const create = useCreateHosted();
  const now = useNow();
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const board = useQuery(boardQuery).data;
  const roots = (useQuery(projectsQuery).data?.projects ?? []).map((p) => p.repoPath ?? null);
  const boardSessions = board?.sessions ?? [];

  const folders = folderSuggestions(hosted, boardSessions, roots, folder).filter(
    (f) => f !== folder.trim(),
  );
  // Ended sessions of this machine that nothing hosts, in the folder when one is typed.
  const hostedIds = new Set(hosted.map((s) => s.claudeSessionId));
  const wanted = folder.trim().replace(/\/+$/, '');
  const resumable = boardSessions
    .filter(
      (s) =>
        s.status === 'ended' &&
        s.cwd &&
        !hostedIds.has(s.id) &&
        (!s.host || !board?.host || s.host === board.host) &&
        (!wanted || s.cwd === wanted || shortPath(s.cwd) === wanted) &&
        (!resume.trim() || s.id.startsWith(resume.trim()) || s.id === resume.trim()),
    )
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, RESUMABLE);

  const submit = () => {
    if (!folder.trim() || create.isPending) return;
    create.mutate(
      {
        cwd: folder.trim(),
        title: title.trim() || null,
        prompt: prompt.trim() || null,
        resume: resume.trim() || null,
        trust,
        ...(size ? { cols: size.cols, rows: size.rows } : {}),
      },
      { onSuccess: onStarted },
    );
  };

  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field id={ids.folder} label={TERMINAL.folder} hint={TERMINAL.folderHint}>
        <Input
          id={ids.folder}
          autoFocus
          required
          autoComplete="off"
          spellCheck={false}
          value={folder}
          placeholder={TERMINAL.folderPlaceholder}
          onChange={(event) => setFolder(event.target.value)}
          className="font-mono text-[13px]"
        />
        {folders.length > 0 && (
          <Suggestions label={TERMINAL.folderSuggestions}>
            {folders.map((path) => (
              <Suggestion key={path} onPick={() => setFolder(path)}>
                <Folder aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{folderName(path)}</span>
                <span className="min-w-0 max-w-[55%] truncate text-muted-foreground text-xs">
                  {shortPath(path)}
                </span>
              </Suggestion>
            ))}
          </Suggestions>
        )}
      </Field>

      <Field id={ids.resume} label={TERMINAL.resumeLabel}>
        <Input
          id={ids.resume}
          autoComplete="off"
          spellCheck={false}
          value={resume}
          placeholder={TERMINAL.resumePlaceholder}
          onChange={(event) => setResume(event.target.value)}
          className="font-mono text-[13px]"
        />
        {resumable.length > 0 && resume.trim() !== resumable[0]?.id && (
          <Suggestions label={TERMINAL.resumeSuggestions}>
            {resumable.map((s) => (
              <Suggestion
                key={s.id}
                onPick={() => {
                  setResume(s.id);
                  if (s.cwd) setFolder(s.cwd);
                  if (!title.trim()) setTitle(titleText(s));
                }}
              >
                <History aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{titleText(s)}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {s.project ? `${s.project} · ` : ''}
                  {ago(s.updatedAt ?? s.startedAt ?? now, now)}
                </span>
              </Suggestion>
            ))}
          </Suggestions>
        )}
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id={ids.title} label={TERMINAL.title}>
          <Input
            id={ids.title}
            autoComplete="off"
            value={title}
            placeholder={folder.trim() ? folderName(folder.trim()) : TERMINAL.titlePlaceholder}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <div className="flex items-start gap-3 sm:pt-7">
          <Checkbox
            id={ids.trust}
            checked={trust}
            onCheckedChange={(checked) => setTrust(checked === true)}
            className="mt-0.5"
          />
          <div className="grid gap-1">
            <Label htmlFor={ids.trust} className="font-medium">
              {TERMINAL.trust}
            </Label>
            <p className="text-muted-foreground text-xs">{TERMINAL.trustHint}</p>
          </div>
        </div>
      </div>

      <Field id={ids.prompt} label={TERMINAL.firstPrompt}>
        <Textarea
          id={ids.prompt}
          rows={3}
          value={prompt}
          placeholder={TERMINAL.firstPromptPlaceholder}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </Field>

      {create.error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {create.error.message}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {TERMINAL.cancel}
        </Button>
        <Button type="submit" disabled={!folder.trim() || create.isPending}>
          {create.isPending && <Spinner />}
          {create.isPending ? TERMINAL.starting2 : TERMINAL.start}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id} className="font-medium">
          {label}
        </Label>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Suggestions({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5 rounded-xl bg-fill/50 p-1">
      <p className="px-2 pt-1 pb-0.5 text-muted-foreground text-xs">{label}</p>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5">{children}</ul>
    </div>
  );
}

function Suggestion({ onPick, children }: { onPick: () => void; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {children}
      </button>
    </li>
  );
}
