// Starting a session in a Vitrine terminal, keyboard first, in three short parts:
//   Project  the projects Vitrine knows, the most recently used first (or another folder, with
//            the server's folder completion);
//   Where    the project's folder, one of its worktrees (with its branch, and whether a session
//            here works in it), or a new worktree made as `claude --worktree <name>` makes one;
//   What     a ticket of the project (open ones first, by key or words; an unknown key typed is
//            taken), which names the session and the worktree, or a title; a first prompt, with
//            the project's recent first prompts one click away; whether to trust the folder.
// Resuming one of the board's ended sessions is the second tab. Each entry point opens it with
// what it knows filled in (src/lib/new-session.ts works out the rest). Enter starts it from any
// field (⌘/Ctrl+Enter in the prompt); a combobox opens with the arrow keys or by typing.
import type {
  HostedSession,
  HostedStartFolder,
  HostedWorktree,
  ProjectSummary,
  WorkItemSummary,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronsUpDown,
  CornerDownLeft,
  Folder,
  FolderPlus,
  GitBranch,
  History,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useId,
  useRef,
  useState,
} from 'react';
import {
  foldersQuery,
  hostedSessionsQuery,
  projectTicketsQuery,
  startQuery,
  useCreateHosted,
  useCreateWorktree,
} from '@/api/hosted';
import { boardQuery, projectsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { TERMINAL } from '@/lib/glossary-terminal';
import { folderName, folderSuggestions, shortPath } from '@/lib/hosted';
import { titleText } from '@/lib/names';
import {
  defaultProject,
  defaultWhere,
  type NewSessionSeed,
  orderTickets,
  projectFolders,
  projectOfFolder,
  startableProjects,
  ticketTitle,
  trustByDefault,
  typedTicketKey,
  type WhereChoice,
  type WhereKind,
  worktreeBranch,
  worktreeNameOf,
  worktreeNameProblem,
  worktreePath,
} from '@/lib/new-session';
import { cn } from '@/lib/utils';

/** Ended sessions offered to resume. */
const RESUMABLE = 8;

/** What the page knows when the dialog opens without a project: the open session, the filter. */
export interface NewSessionContext {
  current: HostedSession | null;
  filterKeys: readonly string[];
}

export function NewSessionDialog({
  open,
  onOpenChange,
  onStarted,
  seed,
  context,
  size,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (session: HostedSession) => void;
  seed: NewSessionSeed;
  context: NewSessionContext;
  /** The terminal's box, when known: Claude starts at that size. */
  size?: { cols: number; rows: number } | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto overscroll-contain sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{TERMINAL.newSession}</DialogTitle>
          <DialogDescription>{TERMINAL.newDescription}</DialogDescription>
        </DialogHeader>
        {/* A new form per opening: nothing typed carries over. */}
        {open && (
          <NewSessionForm
            seed={seed}
            context={context}
            size={size}
            onStarted={onStarted}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface FormProps {
  seed: NewSessionSeed;
  context: NewSessionContext;
  size?: { cols: number; rows: number } | null;
  onStarted: (session: HostedSession) => void;
  onCancel: () => void;
}

function NewSessionForm(props: FormProps) {
  const [tab, setTab] = useState(props.seed.resume ? 'resume' : 'new');
  return (
    <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
      <TabsList className="w-full sm:w-fit">
        <TabsTrigger value="new" className="px-4">
          {TERMINAL.newTab}
        </TabsTrigger>
        <TabsTrigger value="resume" className="px-4">
          <History aria-hidden="true" /> {TERMINAL.resumeTab}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="new" className="min-w-0">
        <NewTab {...props} />
      </TabsContent>
      <TabsContent value="resume" className="min-w-0">
        <ResumeTab {...props} />
      </TabsContent>
    </Tabs>
  );
}

// ------------------------------------------------------------------ new

type Mode = 'project' | 'other';

function NewTab({ seed, context, size, onStarted, onCancel }: FormProps) {
  const ids = {
    project: useId(),
    where: useId(),
    worktree: useId(),
    name: useId(),
    base: useId(),
    path: useId(),
    ticket: useId(),
    title: useId(),
    prompt: useId(),
    trust: useId(),
  };
  const form = useRef<HTMLFormElement>(null);
  const board = useQuery(boardQuery).data;
  const host = board?.host ?? null;
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const projectsData = useQuery(projectsQuery).data;
  const projects = startableProjects(projectsData?.projects ?? [], hosted, host);

  // Each choice follows its default (worked out from what is loaded) until the owner makes it.
  const seedProject = defaultProject({
    seed,
    current: context.current,
    filterKeys: context.filterKeys,
    projects,
    host,
  });
  const seedIsOther = Boolean(seed.folder && projectsData && !seedProject);
  const [modeChosen, setMode] = useState<Mode | null>(null);
  const mode: Mode = modeChosen ?? (seedIsOther ? 'other' : 'project');
  const [projectChosen, setProject] = useState<string | null>(null);
  const projectId = projectChosen ?? seedProject;
  const project = projects.find((p) => p.id === projectId) ?? null;

  const info = useQuery({
    ...startQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  });
  const ticketsData = useQuery({
    ...projectTicketsQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  }).data;
  const tickets = orderTickets(ticketsData?.workItems ?? []);

  // The seed's folder counts for the project it was found in (or given with) only.
  const seedFolder = seed.folder && !projectChosen ? seed.folder : null;
  const [whereChosen, setWhere] = useState<WhereChoice | null>(null);
  const where: WhereChoice | null =
    whereChosen ?? (info.data ? defaultWhere(info.data, seedFolder) : null);
  const folders = info.data?.folders ?? [];
  const folderOf = (path: string | null) => folders.find((f) => f.path === path) ?? null;
  const whereFolder = folderOf(where?.folder ?? null);

  const [ticketChosen, setTicket] = useState<{ key: string; title: string | null } | null>(
    seed.ticket ? { key: seed.ticket.toUpperCase(), title: null } : null,
  );
  const ticketKnown = ticketChosen
    ? tickets.find((t) => t.key.toUpperCase() === ticketChosen.key.toUpperCase())
    : undefined;
  const ticket = ticketChosen
    ? { key: ticketChosen.key, title: ticketChosen.title ?? ticketKnown?.title ?? null }
    : null;

  const [titleTyped, setTitle] = useState<string | null>(seed.title ?? null);
  const title = titleTyped ?? (ticket ? ticketTitle(ticket.key, ticket.title) : '');
  const [nameTyped, setName] = useState<string | null>(null);
  const name = nameTyped ?? (ticket ? worktreeNameOf(ticket.key) : '');
  const [baseTyped, setBase] = useState<string | null>(null);
  const base = baseTyped ?? whereFolder?.base ?? '';
  const [path, setPath] = useState(seedIsOther ? (seed.folder ?? '') : '');
  const [prompt, setPrompt] = useState('');
  const [trustChosen, setTrust] = useState<boolean | null>(null);

  const allWorktrees = folders.flatMap((f) =>
    f.worktrees.map((w) => ({ folder: f.path, tree: w })),
  );
  const taken = (whereFolder?.worktrees ?? []).filter((w) => w.claude).map((w) => w.name);
  const nameProblem = where?.kind === 'new' && name ? worktreeNameProblem(name, taken) : null;

  // Where Claude starts: the folder, the worktree, the one to be made, or the folder typed.
  const otherPath = path.trim().replace(/(.)\/+$/, '$1');
  const cwd =
    mode === 'other'
      ? otherPath || null
      : !where?.folder
        ? null
        : where.kind === 'folder'
          ? where.folder
          : where.kind === 'worktree'
            ? where.worktree
            : name && !nameProblem
              ? worktreePath(where.folder, name)
              : null;
  const trust =
    trustChosen ??
    (mode === 'project'
      ? !!project
      : trustByDefault(otherPath || null, projectsData?.projects ?? [], host));

  const createWorktree = useCreateWorktree();
  const create = useCreateHosted();
  const [made, setMade] = useState<string | null>(null);
  const busy = createWorktree.isPending || create.isPending;
  const error = createWorktree.error ?? create.error;
  const ready = !!cwd && !busy && (mode === 'other' || (!!project && !!where));

  const submit = async () => {
    if (!ready || !cwd) return;
    let folder = cwd;
    if (mode === 'project' && where?.kind === 'new' && where.folder && project) {
      if (made === cwd) folder = made;
      else {
        try {
          const done = await createWorktree.mutateAsync({
            project: project.id,
            folder: where.folder,
            name,
            base: base.trim() || null,
          });
          folder = done.worktree.path;
          setMade(folder);
          // A second try (the session did not start) uses the worktree now there.
          setWhere({ kind: 'worktree', folder: where.folder, worktree: folder });
        } catch {
          return;
        }
      }
    }
    create.mutate(
      {
        cwd: folder,
        title: title.trim() || null,
        prompt: prompt.trim() || null,
        trust,
        ...(size ? { cols: size.cols, rows: size.rows } : {}),
      },
      { onSuccess: onStarted },
    );
  };
  const enter = () => form.current?.requestSubmit();

  const runningIn = (tree: HostedWorktree) =>
    hosted.some(
      (s) => s.state === 'running' && (s.cwd === tree.path || s.cwd.startsWith(`${tree.path}/`)),
    );

  const recent = mode === 'project' ? (info.data?.recentPrompts ?? []) : [];
  const placeholder = cwd ? folderName(cwd) : TERMINAL.titlePlaceholder;

  return (
    <form
      ref={form}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {/* Project */}
      <Part label={TERMINAL.project} htmlFor={ids.project}>
        {!projectsData ? (
          <Skeleton className="h-9 rounded-xl" />
        ) : (
          <ProjectCombo
            id={ids.project}
            projects={projects}
            host={host}
            value={mode === 'other' ? null : project}
            other={mode === 'other'}
            onEnter={enter}
            onPick={(p) => {
              setMode('project');
              setProject(p.id);
              setWhere(null);
              setBase(null);
              setTrust(null);
              setMade(null);
              // A ticket of another project means nothing here.
              if (p.id !== projectId) setTicket(null);
            }}
            onOther={() => {
              setMode('other');
              setTrust(null);
            }}
          />
        )}
        {mode === 'other' && (
          <FolderField
            id={ids.path}
            value={path}
            onChange={setPath}
            hosted={hosted}
            projects={projectsData?.projects ?? []}
          />
        )}
      </Part>

      {/* Where */}
      {mode === 'project' && project && (
        <Part label={TERMINAL.where} htmlFor={ids.where} as="group">
          {info.isPending ? (
            <Skeleton className="h-9 rounded-full" />
          ) : info.error ? (
            <p role="alert" className="text-destructive text-sm">
              {info.error.message}
            </p>
          ) : folders.length === 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-muted-foreground text-sm">
              <span>{TERMINAL.noFolderHere(project.name)}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => setMode('other')}>
                <FolderPlus aria-hidden="true" /> {TERMINAL.anotherFolder}
              </Button>
            </div>
          ) : (
            <WherePicker
              ids={ids}
              where={where}
              folders={folders}
              allWorktrees={allWorktrees}
              runningIn={runningIn}
              name={name}
              base={base}
              nameProblem={nameProblem}
              onEnter={enter}
              onWhere={(next) => {
                setWhere(next);
                setMade(null);
              }}
              onName={setName}
              onBase={setBase}
            />
          )}
        </Part>
      )}

      {/* What */}
      <Part label={TERMINAL.what} as="group">
        <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Field id={ids.ticket} label={TERMINAL.ticket}>
            <TicketCombo
              id={ids.ticket}
              autoFocus={!seed.resume}
              tickets={mode === 'project' ? tickets : []}
              value={ticket}
              onEnter={enter}
              onPick={(next) => setTicket(next)}
              onTitle={(text) => {
                setTicket(null);
                setTitle(text);
              }}
            />
          </Field>
          <Field id={ids.title} label={TERMINAL.title}>
            <Input
              id={ids.title}
              autoComplete="off"
              value={title}
              placeholder={placeholder}
              onChange={(event) => setTitle(event.target.value)}
              className="h-9"
            />
          </Field>
        </div>
        <Field id={ids.prompt} label={TERMINAL.firstPrompt}>
          <Textarea
            id={ids.prompt}
            rows={2}
            value={prompt}
            placeholder={TERMINAL.firstPromptPlaceholder}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                enter();
              }
            }}
            className="min-h-16"
          />
          {recent.length > 0 && (
            <ul aria-label={TERMINAL.recentPrompts} className="flex min-w-0 flex-wrap gap-1.5">
              {recent.map((text) => (
                <li key={text} className="min-w-0 max-w-full sm:max-w-[calc(50%-0.1875rem)]">
                  <button
                    type="button"
                    title={text}
                    aria-label={TERMINAL.takePrompt(text)}
                    aria-pressed={prompt === text}
                    onClick={() => setPrompt(text)}
                    className="block h-7 max-w-full truncate rounded-full bg-fill px-3 text-left text-[13px] outline-none transition-colors hover:bg-fill-strong focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-tint aria-pressed:text-tint-ink pointer-coarse:h-11"
                  >
                    {text.replace(/\s+/g, ' ')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Field>
        <div className="flex items-start gap-3">
          <Checkbox
            id={ids.trust}
            checked={trust}
            onCheckedChange={(checked) => setTrust(checked === true)}
            className="mt-0.5"
          />
          <div className="grid gap-0.5">
            <Label htmlFor={ids.trust} className="font-medium">
              {TERMINAL.trust}
            </Label>
            <p className="text-muted-foreground text-xs">{TERMINAL.trustHint}</p>
          </div>
        </div>
      </Part>

      {error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {error.message}
        </p>
      )}

      <DialogFooter className="items-center">
        <Button type="button" variant="outline" onClick={onCancel}>
          {TERMINAL.cancel}
        </Button>
        <Button type="submit" disabled={!ready}>
          {busy ? <Spinner /> : null}
          {createWorktree.isPending
            ? TERMINAL.makingWorktree
            : create.isPending
              ? TERMINAL.starting2
              : TERMINAL.start}
          {!busy && <CornerDownLeft aria-hidden="true" className="opacity-60" />}
        </Button>
      </DialogFooter>
    </form>
  );
}

function WherePicker({
  ids,
  where,
  folders,
  allWorktrees,
  runningIn,
  name,
  base,
  nameProblem,
  onEnter,
  onWhere,
  onName,
  onBase,
}: {
  ids: { where: string; worktree: string; name: string; base: string };
  where: WhereChoice | null;
  folders: HostedStartFolder[];
  allWorktrees: { folder: string; tree: HostedWorktree }[];
  runningIn: (tree: HostedWorktree) => boolean;
  name: string;
  base: string;
  nameProblem: string | null;
  onEnter: () => void;
  onWhere: (where: WhereChoice) => void;
  onName: (name: string) => void;
  onBase: (base: string) => void;
}) {
  const repo = folders.find((f) => f.path === where?.folder && f.git) ?? folders.find((f) => f.git);
  const kinds: WhereKind[] = ['folder', 'worktree', 'new'];
  const disabled = (kind: WhereKind) =>
    (kind === 'worktree' && allWorktrees.length === 0) || (kind === 'new' && !repo);
  const choose = (kind: WhereKind) => {
    const folder = where?.folder ?? folders[0]?.path ?? null;
    if (kind === 'folder') onWhere({ kind, folder, worktree: null });
    else if (kind === 'new') onWhere({ kind, folder: repo?.path ?? folder, worktree: null });
    else {
      const first = allWorktrees.find((w) => !runningIn(w.tree)) ?? allWorktrees[0];
      onWhere({ kind, folder: first?.folder ?? folder, worktree: first?.tree.path ?? null });
    }
  };
  const folderChoice = folders.find((f) => f.path === where?.folder) ?? folders[0];
  // Without git there is nowhere else to choose: its folder.
  const plain = !repo && allWorktrees.length === 0;

  return (
    <div className="grid min-w-0 gap-2.5">
      {!plain && (
        <ToggleGroup
          id={ids.where}
          type="single"
          size="sm"
          spacing={0.5}
          aria-label={TERMINAL.where}
          value={where?.kind ?? ''}
          onValueChange={(next) => {
            const kind = kinds.find((k) => k === next);
            if (kind) choose(kind);
          }}
          className="segmented grid w-full auto-cols-fr grid-flow-col"
        >
          {kinds.map((kind) => (
            <ToggleGroupItem
              key={kind}
              value={kind}
              disabled={disabled(kind)}
              // As a radio group: the arrow keys choose as they move.
              onFocus={() => {
                if (where?.kind !== kind) choose(kind);
              }}
              title={
                disabled(kind)
                  ? kind === 'new'
                    ? TERMINAL.notGit
                    : TERMINAL.noWorktrees
                  : undefined
              }
              className="h-8 px-2 text-[13px] pointer-coarse:h-11"
            >
              {TERMINAL.whereKind[kind]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {where?.kind === 'folder' &&
        (folders.length > 1 ? (
          <FolderCombo
            folders={folders}
            value={folderChoice?.path ?? null}
            onEnter={onEnter}
            onPick={(path) => onWhere({ kind: 'folder', folder: path, worktree: null })}
          />
        ) : (
          <PathLine icon={Folder} path={folderChoice?.path ?? ''} />
        ))}

      {where?.kind === 'worktree' && (
        <WorktreeCombo
          id={ids.worktree}
          worktrees={allWorktrees}
          value={where.worktree}
          runningIn={runningIn}
          onEnter={onEnter}
          onPick={(folder, tree) => onWhere({ kind: 'worktree', folder, worktree: tree.path })}
        />
      )}

      {where?.kind === 'new' && where.folder && (
        <div className="grid min-w-0 gap-2">
          <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
            <Field id={ids.name} label={TERMINAL.worktreeName} small>
              <Input
                id={ids.name}
                autoComplete="off"
                spellCheck={false}
                value={name}
                placeholder={TERMINAL.worktreeNamePlaceholder}
                aria-invalid={nameProblem ? true : undefined}
                aria-describedby={`${ids.name}-where`}
                onChange={(event) => onName(event.target.value)}
                className="h-9"
              />
            </Field>
            <Field id={ids.base} label={TERMINAL.worktreeBase} small>
              <Input
                id={ids.base}
                autoComplete="off"
                spellCheck={false}
                value={base}
                onChange={(event) => onBase(event.target.value)}
                className="h-9"
              />
            </Field>
          </div>
          <p
            id={`${ids.name}-where`}
            className={cn(
              'flex min-w-0 items-start gap-1.5 text-xs',
              nameProblem ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            <GitBranch aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 break-words">
              {nameProblem ??
                (name
                  ? TERMINAL.worktreeWhere(
                      shortPath(worktreePath(where.folder, name)),
                      worktreeBranch(name),
                    )
                  : TERMINAL.worktreeWhere(
                      shortPath(worktreePath(where.folder, '…')),
                      worktreeBranch('…'),
                    ))}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------- resume

function ResumeTab({ seed, size, onStarted, onCancel }: FormProps) {
  const ids = { find: useId(), title: useId(), trust: useId() };
  const now = useNow();
  const board = useQuery(boardQuery).data;
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(seed.resume ?? null);
  const [titleTyped, setTitle] = useState<string | null>(seed.resume ? (seed.title ?? null) : null);
  const [trustChosen, setTrust] = useState<boolean | null>(null);
  const create = useCreateHosted();

  const hostedIds = new Set(hosted.map((s) => s.claudeSessionId));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const ended = (board?.sessions ?? [])
    .filter(
      (s) =>
        s.status === 'ended' &&
        s.cwd &&
        !hostedIds.has(s.id) &&
        (!s.host || !board?.host || s.host === board.host),
    )
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const shown = ended
    .filter((s) => {
      const text = `${titleText(s)} ${s.project ?? ''} ${s.id}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, RESUMABLE);
  const chosenSession = ended.find((s) => s.id === chosen) ?? null;
  const cwd =
    chosenSession?.cwd ?? (chosen && seed.resume === chosen ? (seed.folder ?? null) : null);
  const title = titleTyped ?? (chosenSession ? titleText(chosenSession) : '');
  const trust = trustChosen ?? trustByDefault(cwd, projects, board?.host ?? null);
  const ready = !!chosen && !!cwd && !create.isPending;

  const submit = () => {
    if (!ready || !chosen || !cwd) return;
    create.mutate(
      {
        cwd,
        resume: chosen,
        title: title.trim() || null,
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
      <Field id={ids.find} label={TERMINAL.resumeLabel}>
        <Input
          id={ids.find}
          autoFocus={!!seed.resume}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={TERMINAL.resumePlaceholder}
          onChange={(event) => {
            setQuery(event.target.value);
            // A pasted id chooses itself when it names an ended session.
            const id = event.target.value.trim();
            if (ended.some((s) => s.id === id)) setChosen(id);
          }}
          className="h-9"
        />
        <fieldset aria-label={TERMINAL.resumeSuggestions} className="grid min-w-0 gap-0.5">
          {shown.length === 0 && !chosenSession ? (
            <p className="px-2 py-2 text-muted-foreground text-sm">{TERMINAL.resumeNone}</p>
          ) : (
            [
              ...(chosenSession && !shown.includes(chosenSession) ? [chosenSession] : []),
              ...shown,
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={s.id === chosen}
                onClick={() => {
                  setChosen(s.id);
                  setTitle(null);
                }}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-tint aria-pressed:text-tint-ink pointer-coarse:py-3"
              >
                <History aria-hidden="true" className="size-4 shrink-0 opacity-60" />
                <span className="min-w-0 flex-1 truncate">{titleText(s)}</span>
                <span className="shrink-0 text-xs opacity-70">
                  {s.project ? `${s.project} · ` : ''}
                  {ago(s.updatedAt ?? s.startedAt ?? now, now)}
                </span>
              </button>
            ))
          )}
        </fieldset>
        {cwd && (
          <p className="text-muted-foreground text-xs">{TERMINAL.resumeIn(shortPath(cwd))}</p>
        )}
      </Field>
      <Field id={ids.title} label={TERMINAL.title}>
        <Input
          id={ids.title}
          autoComplete="off"
          value={title}
          placeholder={cwd ? folderName(cwd) : TERMINAL.titlePlaceholder}
          onChange={(event) => setTitle(event.target.value)}
          className="h-9"
        />
      </Field>
      <div className="flex items-start gap-3">
        <Checkbox
          id={ids.trust}
          checked={trust}
          onCheckedChange={(checked) => setTrust(checked === true)}
          className="mt-0.5"
        />
        <div className="grid gap-0.5">
          <Label htmlFor={ids.trust} className="font-medium">
            {TERMINAL.trust}
          </Label>
          <p className="text-muted-foreground text-xs">{TERMINAL.trustHint}</p>
        </div>
      </div>
      {create.error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {create.error.message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {TERMINAL.cancel}
        </Button>
        <Button type="submit" disabled={!ready}>
          {create.isPending ? <Spinner /> : null}
          {create.isPending ? TERMINAL.starting2 : TERMINAL.resume}
          {!create.isPending && <CornerDownLeft aria-hidden="true" className="opacity-60" />}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ----------------------------------------------------------- the parts

function Part({
  label,
  htmlFor,
  as = 'label',
  children,
}: {
  label: string;
  htmlFor?: string;
  /** A label for one control, or a group's name. */
  as?: 'label' | 'group';
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2"
      role={as === 'group' ? 'group' : undefined}
    >
      {as === 'label' && htmlFor ? (
        <Label id={id} htmlFor={htmlFor} className="font-semibold text-[15px]">
          {label}
        </Label>
      ) : (
        <h3 id={id} className="font-semibold text-[15px] leading-none">
          {label}
        </h3>
      )}
      {children}
    </section>
  );
}

function Field({
  id,
  label,
  small,
  children,
}: {
  id: string;
  label: string;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5">
      <Label htmlFor={id} className={cn('font-medium', small ? 'text-xs' : 'text-[13px]')}>
        {label}
      </Label>
      {children}
    </div>
  );
}

function PathLine({ icon: Icon, path }: { icon: typeof Folder; path: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 rounded-xl bg-fill/60 px-3 py-2 text-sm">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate" title={path}>
        {shortPath(path)}
      </span>
    </p>
  );
}

// ---------------------------------------------------------- comboboxes

/**
 * A combobox: a button that opens a searchable list (stock popover + command). The arrow keys or
 * typing open it, what is typed going into its search (keys typed while it opens are kept); Enter
 * on it, closed, starts the session. `children` draws the list for the search typed.
 */
/** Whether every word typed is in one of the texts. */
const matches = (query: string, ...texts: (string | null | undefined)[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
};

function Combo({
  id,
  label,
  autoFocus,
  display,
  placeholder,
  search,
  onEnter,
  children,
}: {
  id?: string;
  label?: string;
  autoFocus?: boolean;
  display: ReactNode;
  placeholder: string;
  search: string;
  onEnter: () => void;
  children: (query: string, close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Opened by typing, until its search has the focus: later keys add to what was typed.
  const opening = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const show = (next: boolean) => {
    if (!next) opening.current = false;
    setOpen(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (open && !opening.current) return;
    if (event.key === 'Enter' && !open) {
      event.preventDefault();
      onEnter();
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
      event.preventDefault();
      setQuery('');
      show(true);
    } else if (event.key.length === 1 && event.key !== ' ') {
      event.preventDefault();
      const key = event.key;
      setQuery((q) => (opening.current ? q + key : key));
      opening.current = true;
      setOpen(true);
    }
  };
  return (
    <Popover open={open} onOpenChange={show} modal>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          autoFocus={autoFocus}
          onKeyDown={onKeyDown}
          onClick={() => setQuery('')}
          className="h-9 w-full min-w-0 justify-between gap-2 px-3 font-normal"
        >
          <span
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2 text-left',
              !display && 'text-muted-foreground',
            )}
          >
            {display || placeholder}
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-72 max-w-[calc(100vw-2rem)] p-0"
        // The search takes the focus with the caret after what was typed (not all of it selected,
        // which the next key would replace).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const el = input.current;
          el?.focus();
          el?.setSelectionRange(el.value.length, el.value.length);
        }}
      >
        {/* Each list filters itself, in its own order (the most recent, the open ones first). */}
        <Command loop shouldFilter={false}>
          <CommandInput
            ref={input}
            value={query}
            onValueChange={setQuery}
            onFocus={() => {
              opening.current = false;
            }}
            placeholder={search}
          />
          <CommandList className="max-h-[min(18rem,45dvh)] overscroll-contain">
            {children(query, () => show(false))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ProjectCombo({
  id,
  projects,
  host,
  value,
  other,
  onPick,
  onOther,
  onEnter,
}: {
  id: string;
  projects: ProjectSummary[];
  host: string | null;
  value: ProjectSummary | null;
  other: boolean;
  onPick: (project: ProjectSummary) => void;
  onOther: () => void;
  onEnter: () => void;
}) {
  const pathOf = (p: ProjectSummary) => projectFolders(p, host)[0] ?? '';
  return (
    <Combo
      id={id}
      display={
        other ? (
          <>
            <FolderPlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            {TERMINAL.anotherFolderLabel}
          </>
        ) : value ? (
          <>
            <span className="max-w-[60%] shrink-0 truncate font-medium">{value.name}</span>
            <span className="min-w-0 truncate text-muted-foreground text-xs">
              {shortPath(pathOf(value))}
            </span>
          </>
        ) : null
      }
      placeholder={TERMINAL.chooseProject}
      search={TERMINAL.findProject}
      onEnter={onEnter}
    >
      {(query, close) => (
        <>
          <CommandEmpty>{TERMINAL.noProjectMatch}</CommandEmpty>
          <CommandGroup>
            {projects
              .filter((p) => matches(query, p.name, shortPath(pathOf(p)), p.repoPath))
              .map((p) => (
                <CommandItem
                  key={p.id}
                  value={`project:${p.id}`}
                  onSelect={() => {
                    onPick(p);
                    close();
                  }}
                  className="gap-2.5 pointer-coarse:py-3"
                >
                  <span className="max-w-[60%] shrink-0 truncate font-medium">{p.name}</span>
                  <span className="ml-auto min-w-0 truncate text-muted-foreground text-xs">
                    {shortPath(pathOf(p))}
                  </span>
                </CommandItem>
              ))}
            {matches(query, TERMINAL.anotherFolder, 'other path') && (
              <CommandItem
                value="another-folder"
                onSelect={() => {
                  onOther();
                  close();
                }}
                className="gap-2.5 pointer-coarse:py-3"
              >
                <FolderPlus aria-hidden="true" /> {TERMINAL.anotherFolder}
              </CommandItem>
            )}
          </CommandGroup>
        </>
      )}
    </Combo>
  );
}

function FolderCombo({
  folders,
  value,
  onPick,
  onEnter,
}: {
  folders: HostedStartFolder[];
  value: string | null;
  onPick: (path: string) => void;
  onEnter: () => void;
}) {
  return (
    <Combo
      label={TERMINAL.chooseFolder}
      display={
        value ? (
          <>
            <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{shortPath(value)}</span>
          </>
        ) : null
      }
      placeholder={TERMINAL.chooseFolder}
      search={TERMINAL.chooseFolder}
      onEnter={onEnter}
    >
      {(query, close) => (
        <CommandGroup>
          {folders
            .filter((f) => matches(query, shortPath(f.path)))
            .map((f) => (
              <CommandItem
                key={f.path}
                value={f.path}
                onSelect={() => {
                  onPick(f.path);
                  close();
                }}
              >
                <Folder aria-hidden="true" />
                <span className="truncate">{shortPath(f.path)}</span>
              </CommandItem>
            ))}
        </CommandGroup>
      )}
    </Combo>
  );
}

function WorktreeCombo({
  id,
  worktrees,
  value,
  runningIn,
  onPick,
  onEnter,
}: {
  id: string;
  worktrees: { folder: string; tree: HostedWorktree }[];
  value: string | null;
  runningIn: (tree: HostedWorktree) => boolean;
  onPick: (folder: string, tree: HostedWorktree) => void;
  onEnter: () => void;
}) {
  const chosen = worktrees.find((w) => w.tree.path === value)?.tree ?? null;
  const line = (tree: HostedWorktree) => (
    <>
      <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate font-medium">{tree.name}</span>
      <span className="min-w-0 truncate text-muted-foreground text-xs">
        {tree.branch ?? TERMINAL.detached}
      </span>
      {runningIn(tree) && (
        <span className="ml-auto shrink-0 rounded-full bg-tint px-1.5 font-medium text-[11px] text-tint-ink">
          {TERMINAL.inUse}
        </span>
      )}
    </>
  );
  return (
    <Combo
      id={id}
      label={TERMINAL.chooseWorktree}
      display={chosen ? line(chosen) : null}
      placeholder={TERMINAL.chooseWorktree}
      search={TERMINAL.findWorktree}
      onEnter={onEnter}
    >
      {(query, close) => (
        <>
          <CommandEmpty>{TERMINAL.noWorktreeMatch}</CommandEmpty>
          <CommandGroup>
            {worktrees
              .filter(({ tree }) => matches(query, tree.name, tree.branch))
              .map(({ folder, tree }) => (
                <CommandItem
                  key={tree.path}
                  value={tree.path}
                  onSelect={() => {
                    onPick(folder, tree);
                    close();
                  }}
                  className="gap-2 pointer-coarse:py-3"
                >
                  {line(tree)}
                </CommandItem>
              ))}
          </CommandGroup>
        </>
      )}
    </Combo>
  );
}

function TicketCombo({
  id,
  autoFocus,
  tickets,
  value,
  onPick,
  onTitle,
  onEnter,
}: {
  id: string;
  autoFocus: boolean;
  tickets: WorkItemSummary[];
  value: { key: string; title: string | null } | null;
  onPick: (ticket: { key: string; title: string | null } | null) => void;
  onTitle: (title: string) => void;
  onEnter: () => void;
}) {
  const openOnes = tickets.filter((t) => t.stateCategory !== 'done');
  const doneOnes = tickets.filter((t) => t.stateCategory === 'done');
  return (
    <Combo
      id={id}
      autoFocus={autoFocus}
      display={
        value ? (
          <>
            <span className="shrink-0 font-semibold tabular-nums">{value.key}</span>
            {value.title && <span className="min-w-0 truncate">{value.title}</span>}
          </>
        ) : null
      }
      placeholder={TERMINAL.noTicket}
      search={TERMINAL.findTicket}
      onEnter={onEnter}
    >
      {(query, close) => {
        const typed = query.trim();
        const key = typedTicketKey(typed);
        const known = key ? tickets.some((t) => t.key.toUpperCase() === key) : false;
        const pick = (next: { key: string; title: string | null } | null) => {
          onPick(next);
          close();
        };
        const shown = (t: WorkItemSummary) => matches(query, t.key, t.title);
        const openShown = openOnes.filter(shown);
        const doneShown = doneOnes.filter(shown);
        const item = (t: WorkItemSummary) => (
          <CommandItem
            key={t.id}
            value={`ticket:${t.id}`}
            onSelect={() => pick({ key: t.key, title: t.title })}
            className="gap-2 pointer-coarse:py-3"
          >
            <span className="shrink-0 font-semibold tabular-nums">{t.key}</span>
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            {t.state && <span className="shrink-0 text-muted-foreground text-xs">{t.state}</span>}
          </CommandItem>
        );
        return (
          <>
            <CommandEmpty>{TERMINAL.noTicketMatch}</CommandEmpty>
            {key && !known && (
              <CommandGroup>
                <CommandItem value={`key:${key}`} onSelect={() => pick({ key, title: null })}>
                  {TERMINAL.takeKey(key)}
                </CommandItem>
              </CommandGroup>
            )}
            {openShown.length > 0 && (
              <CommandGroup heading={TERMINAL.openTickets}>{openShown.map(item)}</CommandGroup>
            )}
            {doneShown.length > 0 && (
              <CommandGroup heading={TERMINAL.doneTickets}>{doneShown.map(item)}</CommandGroup>
            )}
            {typed && !key && (
              <CommandGroup>
                <CommandItem
                  value={`title:${typed}`}
                  onSelect={() => {
                    onTitle(typed);
                    close();
                  }}
                >
                  {TERMINAL.takeAsTitle(typed)}
                </CommandItem>
              </CommandGroup>
            )}
            {value && !typed && (
              <CommandGroup>
                <CommandItem value="no-ticket" onSelect={() => pick(null)}>
                  {TERMINAL.clearTicket}
                </CommandItem>
              </CommandGroup>
            )}
          </>
        );
      }}
    </Combo>
  );
}

// ------------------------------------------------------- another folder

function FolderField({
  id,
  value,
  onChange,
  hosted,
  projects,
}: {
  id: string;
  value: string;
  onChange: (path: string) => void;
  hosted: HostedSession[];
  projects: ProjectSummary[];
}) {
  const typed = useDeferredValue(value.trim());
  const board = useQuery(boardQuery).data;
  const asking = typed.startsWith('/') || typed.startsWith('~');
  const listed = useQuery({ ...foldersQuery(typed), enabled: asking }).data;
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const known = folderSuggestions(
    hosted,
    board?.sessions ?? [],
    projects.flatMap((p) => p.roots.filter((r) => !r.worktree).map((r) => r.path)),
    '',
  );
  const choices = asking
    ? (listed?.folders ?? []).map((f) => ({ path: f.path, name: f.name, git: f.git }))
    : known.map((path) => ({ path, name: folderName(path), git: false }));
  const inProject = projectOfFolder(
    projects,
    value.trim().replace(/(.)\/+$/, '$1'),
    board?.host ?? null,
  );

  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="sr-only">
        {TERMINAL.folder}
      </Label>
      <Input
        ref={input}
        id={id}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={TERMINAL.folderPlaceholder}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            list.current?.querySelector('button')?.focus();
          }
        }}
        className="h-9"
      />
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {inProject ? `${TERMINAL.project}: ${inProject.name}` : TERMINAL.folderHint}
      </p>
      {choices.length > 0 && (
        <ul
          ref={list}
          aria-label={TERMINAL.folderSuggestions}
          className="grid max-h-48 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto overscroll-contain rounded-xl bg-fill/50 p-1"
          onKeyDown={(event) => {
            const buttons = [...(list.current?.querySelectorAll('button') ?? [])];
            const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = at + (event.key === 'ArrowDown' ? 1 : -1);
              if (next < 0) input.current?.focus();
              else buttons[Math.min(next, buttons.length - 1)]?.focus();
            }
          }}
        >
          {choices.slice(0, 30).map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => {
                  onChange(`${f.path}/`);
                  input.current?.focus();
                }}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:py-3"
              >
                <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                {f.git && (
                  <GitBranch
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
                {!asking && (
                  <span className="min-w-0 max-w-[50%] truncate text-muted-foreground text-xs">
                    {shortPath(f.path)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
