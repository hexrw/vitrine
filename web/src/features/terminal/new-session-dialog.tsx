// Starting a session in a Vitrine terminal, keyboard first, in three short parts:
//   Project  the projects Vitrine knows, the most recently used first (or another folder, with
//            the server's folder completion; the server says whether the folder typed is one a
//            session can start in, and which git repository holds it);
//   Where    the project's folder (or the folder typed), one of its repository's worktrees (the
//            most recently used first, those subagents left last, the one chosen marked; a session
//            running or asleep there is what Enter opens, another one starting only when asked:
//            the fields only a new session takes show then, or once anything is typed in them),
//            or a new worktree made as `claude --worktree <name>` makes one, from a base the server
//            checks as it is typed;
//   What     a ticket of the project (open ones first where states are known, else most recently
//            active; by key or words; an unknown key typed is taken), which names the session and
//            the worktree, and picks the worktree it already has; or a title; a first prompt, with
//            the project's recent first prompts one click away; whether to trust the folder.
// Resuming one of the board's ended sessions is the second tab (those whose folders are still
// there). Each entry point opens it with what it knows filled in (src/lib/new-session.ts works out
// the rest), on its own page. Enter starts it from any field (⌘/Ctrl+Enter in the prompt), or
// opens the session already there, as the description says; a combobox opens with the arrow keys
// or by typing, on the entry chosen. Closed without starting, it gives the focus back to what
// opened it.
import type {
  HostedSession,
  HostedStartFolder,
  HostedTicket,
  HostedWorktree,
  ProjectSummary,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronsUpDown,
  CornerDownLeft,
  Folder,
  FolderPlus,
  GitBranch,
  History,
  Info,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  baseQuery,
  foldersQuery,
  hostedSessionsQuery,
  placeQuery,
  projectTicketsQuery,
  recentFoldersQuery,
  resumableQuery,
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
import { folderName, hostedTitle, shortPath } from '@/lib/hosted';
import {
  defaultProject,
  defaultWhere,
  findTicket,
  folderProblemShown,
  keyPrefixOf,
  lastWorked,
  type NewAction,
  type NewSessionSeed,
  newAction,
  orderWorktrees,
  projectFolders,
  projectOfFolder,
  resumable,
  resumeTitle,
  sessionToOpen,
  startableProjects,
  type TicketGroup,
  ticketGroups,
  ticketTitle,
  ticketWhere,
  ticketWorktrees,
  trustByDefault,
  typedForNew,
  typedTicketKey,
  type WhereChoice,
  type WhereKind,
  worktreeBranch,
  worktreeNameOf,
  worktreeNameProblem,
  worktreePath,
} from '@/lib/new-session';
import { cn } from '@/lib/utils';

/** Ended sessions listed to resume at most (the search finds the rest). */
const RESUMABLE = 60;
/** How long typing rests before the server checks a folder or a base. */
const CHECK_MS = 300;
/** A control's height, and 44 px for a finger. */
const FIELD = 'h-9 pointer-coarse:h-11';
/** A text field: as FIELD, its text 16 px to a finger (iOS zooms into smaller text on focus). */
const TEXT_FIELD = `${FIELD} pointer-coarse:text-base`;
/** A list's search field (cmdk's), likewise. */
const SEARCH_FIELD = 'pointer-coarse:h-11 pointer-coarse:text-base';
/** How long typing rests before a folder typed that is not there is said to be so. */
const PAUSE_MS = 700;
/**
 * The actions stay in view at the dialog's foot while what is above scrolls under them (in the
 * dialog's glass), the primary one always on screen; on a phone, one full-width button a row.
 */
const FOOTER =
  'sticky -bottom-6 z-10 -mx-6 -mb-6 bg-[var(--glass-sheet)] px-6 pt-3 pb-6 [-webkit-backdrop-filter:var(--glass-blur-thick)] [backdrop-filter:var(--glass-blur-thick)] sm:items-center';

/** What the page knows when the dialog opens without a project: the open session, the filter. */
export interface NewSessionContext {
  current: HostedSession | null;
  filterKeys: readonly string[];
}

/** A value once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function NewSessionDialog({
  open,
  onOpenChange,
  onStarted,
  seed,
  context,
  size,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A session started, resumed, or (one already running where it would start) chosen instead. */
  onStarted: (session: HostedSession) => void;
  seed: NewSessionSeed;
  context: NewSessionContext;
  /** The terminal's box, when known: Claude starts at that size. */
  size?: { cols: number; rows: number } | null;
  /** What takes the focus back when it closes without a session (what opened it). */
  returnFocus?: () => HTMLElement | null;
}) {
  // A session opened takes the focus itself (its terminal); otherwise what opened the dialog does.
  const started = useRef(false);
  // What Enter does as the form stands, which the description says.
  const [does, setDoes] = useState<NewAction | 'resume'>(seed.resume ? 'resume' : 'start');
  const wasOpen = useRef(open);
  if (open && !wasOpen.current) started.current = false;
  wasOpen.current = open;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Where the person goes on: the ticket (the resume search on Resume), however it opened;
        // a menu it was opened from must not leave the focus on the first tab.
        onOpenAutoFocus={(event) => {
          const first = event.currentTarget;
          const target =
            first instanceof HTMLElement
              ? first.querySelector<HTMLElement>('[data-first-focus]')
              : null;
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (started.current) return;
          const target = returnFocus?.();
          if (target?.isConnected) target.focus();
        }}
        // A field focused is kept clear of the actions pinned at the foot (stacked on a phone).
        className="max-h-[calc(100dvh-2rem)] scroll-pb-24 gap-4 overflow-y-auto overscroll-contain max-sm:scroll-pb-52 sm:max-w-xl pointer-coarse:[&>[data-slot=dialog-close]]:top-2 pointer-coarse:[&>[data-slot=dialog-close]]:right-2 pointer-coarse:[&>[data-slot=dialog-close]]:grid pointer-coarse:[&>[data-slot=dialog-close]]:size-11 pointer-coarse:[&>[data-slot=dialog-close]]:place-items-center"
      >
        <DialogHeader>
          <DialogTitle>{TERMINAL.newSession}</DialogTitle>
          <DialogDescription>{TERMINAL.newDescription(does)}</DialogDescription>
        </DialogHeader>
        {/* A new form per opening: nothing typed carries over. */}
        {open && (
          <NewSessionForm
            seed={seed}
            context={context}
            size={size}
            onDoes={setDoes}
            onStarted={(session) => {
              started.current = true;
              onStarted(session);
            }}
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

/** The projects a session can start in here, and the one the dialog opens on. */
function useProjects(seed: NewSessionSeed, context: NewSessionContext) {
  const board = useQuery(boardQuery).data;
  const host = board?.host ?? null;
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const projectsData = useQuery(projectsQuery).data;
  const projects = startableProjects(projectsData?.projects ?? [], hosted, host);
  const seedProject = defaultProject({
    seed,
    current: context.current,
    filterKeys: context.filterKeys,
    projects,
    host,
  });
  return { board, host, hosted, projectsData, projects, seedProject };
}

function NewSessionForm({
  onDoes,
  ...props
}: FormProps & { onDoes: (does: NewAction | 'resume') => void }) {
  const [tab, setTab] = useState(props.seed.resume ? 'resume' : 'new');
  const [action, setAction] = useState<NewAction>('start');
  // Before the first paint: the description never says what an earlier opening did.
  useLayoutEffect(() => onDoes(tab === 'resume' ? 'resume' : action), [tab, action, onDoes]);
  // The project chosen on the New tab: the Resume tab lists its sessions first.
  const [projectChosen, setProject] = useState<string | null>(null);
  const known = useProjects(props.seed, props.context);
  const projectId = projectChosen ?? known.seedProject;
  // Asked for as the dialog opens, so the Resume tab lists only what can be resumed at once.
  useQuery(resumableQuery);
  return (
    <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
      <TabsList className="w-full sm:w-fit pointer-coarse:group-data-[orientation=horizontal]/tabs:h-auto">
        <TabsTrigger value="new" className="px-4 pointer-coarse:h-11">
          {TERMINAL.newTab}
        </TabsTrigger>
        <TabsTrigger value="resume" className="px-4 pointer-coarse:h-11">
          <History aria-hidden="true" /> {TERMINAL.resumeTab}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="new" className="min-w-0">
        <NewTab
          {...props}
          onAction={setAction}
          known={known}
          projectChosen={projectChosen}
          projectId={projectId}
          onProject={setProject}
        />
      </TabsContent>
      <TabsContent value="resume" className="min-w-0">
        <ResumeTab
          {...props}
          projectId={projectId}
          projectName={known.projects.find((p) => p.id === projectId)?.name ?? null}
        />
      </TabsContent>
    </Tabs>
  );
}

// ------------------------------------------------------------------ new

type Mode = 'project' | 'other';
type Ticket = { key: string; title: string | null };

function NewTab({
  seed,
  size,
  onStarted,
  onCancel,
  onAction,
  known,
  projectChosen,
  projectId,
  onProject,
}: FormProps & {
  /** What Enter does as the tab stands. */
  onAction: (action: NewAction) => void;
  known: ReturnType<typeof useProjects>;
  projectChosen: string | null;
  projectId: string | null;
  onProject: (id: string) => void;
}) {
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
  const promptField = useRef<HTMLTextAreaElement>(null);
  const { host, hosted, projectsData, projects } = known;

  // Each choice follows its default (worked out from what is loaded) until the owner makes it.
  const seedIsOther = Boolean(seed.folder && projectsData && !known.seedProject);
  const [modeChosen, setMode] = useState<Mode | null>(null);
  const mode: Mode = modeChosen ?? (seedIsOther ? 'other' : 'project');
  const project = projects.find((p) => p.id === projectId) ?? null;

  const info = useQuery({
    ...startQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  });
  const tickets = useQuery({
    ...projectTicketsQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  }).data?.tickets;

  // Another folder: what the server finds of it once typing rests.
  const [path, setPath] = useState(seedIsOther ? (seed.folder ?? '') : '');
  const otherPath = path.trim().replace(/(.)\/+$/, '$1');
  const settledPath = useSettled(otherPath, CHECK_MS);
  const placeAsked = mode === 'other' && !!settledPath;
  const place = useQuery({ ...placeQuery(settledPath), enabled: placeAsked });
  const placeNow = mode === 'other' && settledPath === otherPath ? (place.data ?? null) : null;
  const placeChecking = mode === 'other' && !!otherPath && !placeNow && !place.error;

  // The seed's folder counts for the project it was found in (or given with) only.
  const seedFolder = seed.folder && !projectChosen ? seed.folder : null;
  const folders: HostedStartFolder[] =
    mode === 'project'
      ? (info.data?.folders ?? [])
      : placeNow?.repository
        ? [placeNow.repository]
        : [];

  const [ticketChosen, setTicket] = useState<Ticket | null>(
    seed.ticket ? { key: seed.ticket.trim().toUpperCase(), title: seed.ticketTitle ?? null } : null,
  );
  const ticketList = mode === 'project' ? (tickets ?? []) : [];
  // The project's own entry for it, by its key or by another of the same issue's (#1614 for
  // PRJ-1614): the session takes the entry's key.
  const ticketKnown = ticketChosen ? findTicket(ticketList, ticketChosen.key) : undefined;
  const ticket = ticketChosen
    ? {
        key: ticketKnown?.key ?? ticketChosen.key,
        title: ticketChosen.title ?? ticketKnown?.title ?? null,
      }
    : null;

  const [whereChosen, setWhere] = useState<WhereChoice | null>(null);
  const whereDefault: WhereChoice | null =
    mode === 'project'
      ? info.data
        ? defaultWhere(info.data, seedFolder, ticket?.key ?? null)
        : null
      : placeNow?.repository
        ? placeNow.worktree
          ? { kind: 'worktree', folder: placeNow.repository.path, worktree: placeNow.worktree }
          : (ticketWhere(folders, ticket?.key ?? null) ?? {
              kind: 'folder',
              folder: placeNow.repository.path,
              worktree: null,
            })
        : null;
  const where = whereChosen ?? whereDefault;
  const whereFolder = folders.find((f) => f.path === where?.folder) ?? null;

  // The Title field holds only a title of the person's own; left empty, the ticket's key and title
  // name the session (the field says so), as the Ticket field shows them.
  const [titleTyped, setTitle] = useState<string | null>(seed.title ?? null);
  const title = titleTyped?.trim() || (ticket ? ticketTitle(ticket.key, ticket.title) : '');
  const [nameTyped, setName] = useState<string | null>(null);
  const name = nameTyped ?? (ticket ? worktreeNameOf(ticket.key) : '');
  const [baseTyped, setBase] = useState<string | null>(null);
  const base = baseTyped ?? whereFolder?.base ?? '';
  const [prompt, setPrompt] = useState('');
  const [trustChosen, setTrust] = useState<boolean | null>(null);

  const allWorktrees = folders.flatMap((f) =>
    f.worktrees.map((w) => ({ folder: f.path, tree: w })),
  );
  const taken = (whereFolder?.worktrees ?? []).filter((w) => w.claude).map((w) => w.name);
  const nameTaken = where?.kind === 'new' && !!name && taken.includes(name);
  const nameProblem =
    where?.kind === 'new' && name && !nameTaken ? worktreeNameProblem(name) : null;

  // A base other than the default is asked of the server once typing rests.
  const baseWanted =
    where?.kind === 'new' && whereFolder && base.trim() && base.trim() !== whereFolder.base
      ? base.trim()
      : '';
  const settledBase = useSettled(baseWanted, CHECK_MS);
  const baseCheck = useQuery({
    ...baseQuery(whereFolder?.path ?? '', settledBase),
    enabled: !!settledBase && !!whereFolder,
  });
  const baseNow = baseWanted && settledBase === baseWanted ? baseCheck : null;
  const baseProblem = baseNow
    ? (baseNow.data?.problem ?? (baseNow.error ? baseNow.error.message : null))
    : null;
  const baseChecking = !!baseWanted && (!baseNow || baseNow.isPending);

  // Where Claude starts: the folder (or the one typed), the worktree, the one to be made.
  const placePath = placeNow && !placeNow.problem ? placeNow.path : null;
  const cwd =
    mode === 'other' && !placeNow?.repository
      ? placePath
      : !where
        ? null
        : where.kind === 'folder'
          ? mode === 'other'
            ? placePath
            : where.folder
          : where.kind === 'worktree'
            ? where.worktree
            : name && !nameProblem && !nameTaken && where.folder
              ? worktreePath(where.folder, name)
              : null;
  const trust =
    trustChosen ??
    (mode === 'project'
      ? !!project
      : trustByDefault(placePath ?? (otherPath || null), projectsData?.projects ?? [], host));

  const createWorktree = useCreateWorktree();
  const create = useCreateHosted();
  const [made, setMade] = useState<string | null>(null);
  const busy = createWorktree.isPending || create.isPending;
  const error = createWorktree.error ?? create.error;
  const ready =
    !!cwd && !busy && !baseChecking && !baseProblem && (mode === 'other' || (!!project && !!where));
  // A session runs or sleeps in the worktree chosen: opening it is what Enter does; another one
  // starts only when asked (Start another here), or once something is typed for one, which is
  // never dropped. Only then do the fields a new session takes show.
  const here = sessionToOpen(hosted, where);
  const [anotherBeside, setAnotherBeside] = useState<string | null>(null);
  const action = newAction({
    here,
    where,
    another: !!here && anotherBeside === here.id,
    typed: typedForNew(prompt, titleTyped, seed.title),
  });
  const opening = action === 'open';
  useLayoutEffect(() => onAction(action), [action, onAction]);
  // Start another here moves the focus to the first prompt once it shows.
  const toPrompt = useRef(false);
  useEffect(() => {
    if (opening || !toPrompt.current) return;
    toPrompt.current = false;
    promptField.current?.focus();
  }, [opening]);

  const submit = async () => {
    if (!ready || !cwd) return;
    let folder = cwd;
    if (where?.kind === 'new' && where.folder) {
      if (made === cwd) folder = made;
      else {
        try {
          const done = await createWorktree.mutateAsync({
            project: mode === 'project' && project ? project.id : '',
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
        title: title || null,
        prompt: prompt.trim() || null,
        trust,
        ...(size ? { cols: size.cols, rows: size.rows } : {}),
      },
      { onSuccess: onStarted },
    );
  };
  const enter = () => form.current?.requestSubmit();
  const openHere = () => {
    if (here && !busy) onStarted(here);
  };
  const startAnother = () => {
    if (!here) return;
    toPrompt.current = true;
    setAnotherBeside(here.id);
  };

  const runningIn = (tree: HostedWorktree) =>
    hosted.some(
      (s) => s.state === 'running' && (s.cwd === tree.path || s.cwd.startsWith(`${tree.path}/`)),
    );

  // A ticket picked takes the worktree it already has; another ticket, or none, lets it go.
  const pickTicket = (next: Ticket | null) => {
    const match = next ? ticketWhere(folders, next.key) : null;
    const tree = whereChosen?.kind === 'worktree' ? whereChosen.worktree : null;
    const wasTickets =
      !!tree &&
      !!ticket &&
      ticketWorktrees(
        ticket.key,
        allWorktrees.map((w) => w.tree).filter((w) => w.path === tree),
      ).length > 0;
    if (match && whereChosen) setWhere(match);
    else if (!match && wasTickets) setWhere(null);
    setMade(null);
    setTicket(next);
  };

  const otherFolder = (start: string) => {
    setMode('other');
    setPath(start);
    setWhere(null);
    setTrust(null);
    setMade(null);
  };

  const recent = mode === 'project' ? (info.data?.recentPrompts ?? []) : [];
  const placeholder = ticket
    ? ticket.title
      ? TERMINAL.titleFromTicket
      : ticket.key
    : cwd
      ? folderName(cwd)
      : TERMINAL.titlePlaceholder;
  const repositoryProblem = placeNow?.repositoryProblem ?? null;

  return (
    <form
      ref={form}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (opening) openHere();
        else void submit();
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
              onProject(p.id);
              setWhere(null);
              setBase(null);
              setTrust(null);
              setMade(null);
              // A ticket of another project means nothing here.
              if (p.id !== projectId) setTicket(null);
            }}
            onOther={() => {
              setMode('other');
              setWhere(null);
              setTrust(null);
              setMade(null);
            }}
            pathField={ids.path}
          />
        )}
        {mode === 'other' && (
          <FolderField
            id={ids.path}
            value={path}
            onChange={(next) => {
              setPath(next);
              setWhere(null);
              setMade(null);
            }}
            resolved={placeNow?.path ?? null}
            problem={placeNow?.problem ?? (place.error ? place.error.message : null)}
            checking={placeChecking}
            note={repositoryProblem ? TERMINAL.noWorktreesHere(repositoryProblem) : null}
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
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="pointer-coarse:h-11"
                onClick={() => otherFolder('')}
              >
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
              nameTaken={nameTaken}
              base={base}
              baseProblem={baseProblem}
              baseChecking={baseChecking && !!baseNow}
              nameProblem={nameProblem}
              ticket={ticket?.key ?? null}
              here={here}
              opening={opening}
              namePlaceholder={TERMINAL.worktreeNamePlaceholder(keyPrefixOf(ticketList))}
              onEnter={enter}
              onWhere={(next) => {
                setWhere(next);
                setMade(null);
              }}
              onName={setName}
              onBase={setBase}
              onInside={(folder) => otherFolder(`${shortPath(folder)}/`)}
            />
          )}
        </Part>
      )}
      {mode === 'other' && placeNow?.repository && (
        <Part label={TERMINAL.where} htmlFor={ids.where} as="group">
          <WherePicker
            ids={ids}
            where={where}
            folders={folders}
            allWorktrees={allWorktrees}
            runningIn={runningIn}
            name={name}
            nameTaken={nameTaken}
            base={base}
            baseProblem={baseProblem}
            baseChecking={baseChecking && !!baseNow}
            nameProblem={nameProblem}
            ticket={ticket?.key ?? null}
            here={here}
            opening={opening}
            namePlaceholder={TERMINAL.worktreeNamePlaceholder(null)}
            folderPath={placeNow.path}
            onEnter={enter}
            onWhere={(next) => {
              setWhere(next);
              setMade(null);
            }}
            onName={setName}
            onBase={setBase}
            onInside={null}
          />
        </Part>
      )}

      {/* What: the ticket (which also picks the worktree), and what only a new session takes. */}
      <Part label={TERMINAL.what} as="group">
        <div className="grid min-w-0 gap-3.5">
          <Field id={ids.ticket} label={TERMINAL.ticket}>
            <TicketCombo
              id={ids.ticket}
              autoFocus={!seed.resume}
              tickets={ticketList}
              value={ticket}
              chosenId={ticketKnown?.id ?? null}
              onEnter={enter}
              onPick={pickTicket}
              onTitle={(text) => {
                pickTicket(null);
                setTitle(text);
              }}
            />
          </Field>
          {!opening && (
            <>
              <Field id={ids.title} label={TERMINAL.title}>
                <Input
                  id={ids.title}
                  autoComplete="off"
                  value={titleTyped ?? ''}
                  placeholder={placeholder}
                  onChange={(event) => setTitle(event.target.value)}
                  className={TEXT_FIELD}
                />
              </Field>
              <Field id={ids.prompt} label={TERMINAL.firstPrompt}>
                <Textarea
                  ref={promptField}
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
                  className="min-h-16 pointer-coarse:text-base"
                />
                {recent.length > 0 && (
                  // The latest first prompts, one line each: a click takes one.
                  <ul aria-label={TERMINAL.recentPrompts} className="grid min-w-0 gap-0.5">
                    {recent.map((text) => (
                      <li key={text} className="min-w-0">
                        <button
                          type="button"
                          title={text}
                          aria-label={TERMINAL.takePrompt(text)}
                          aria-pressed={prompt === text}
                          onClick={() => setPrompt(text)}
                          className="flex h-7 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-fill hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-tint aria-pressed:text-tint-ink pointer-coarse:h-11"
                        >
                          <History aria-hidden="true" className="size-3.5 shrink-0 opacity-70" />
                          <span className="min-w-0 truncate">{text.replace(/\s+/g, ' ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Field>
              <Trust id={ids.trust} checked={trust} onChange={setTrust} />
            </>
          )}
        </div>
      </Part>

      {error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {error.message}
        </p>
      )}

      <DialogFooter className={FOOTER}>
        <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={onCancel}>
          {TERMINAL.cancel}
        </Button>
        {opening ? (
          <>
            {/* One session per ticket: another one in the same worktree only when asked for. */}
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              className="pointer-coarse:h-11"
              onClick={startAnother}
            >
              {TERMINAL.startAnother}
            </Button>
            <Button type="submit" disabled={busy} className="pointer-coarse:h-11">
              {TERMINAL.openIt}
              <CornerDownLeft aria-hidden="true" className="opacity-60" />
            </Button>
          </>
        ) : (
          <>
            {/* Back to the session there, in one step. */}
            {here && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                className="pointer-coarse:h-11"
                onClick={openHere}
              >
                {TERMINAL.openIt}
              </Button>
            )}
            <Button type="submit" disabled={!ready} className="pointer-coarse:h-11">
              {busy ? <Spinner /> : null}
              {createWorktree.isPending
                ? TERMINAL.makingWorktree
                : create.isPending
                  ? TERMINAL.starting2
                  : TERMINAL.start}
              {!busy && <CornerDownLeft aria-hidden="true" className="opacity-60" />}
            </Button>
          </>
        )}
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
  nameTaken,
  base,
  baseProblem,
  baseChecking,
  nameProblem,
  ticket,
  here,
  opening,
  namePlaceholder,
  folderPath,
  onEnter,
  onWhere,
  onName,
  onBase,
  onInside,
}: {
  ids: { where: string; worktree: string; name: string; base: string };
  where: WhereChoice | null;
  folders: HostedStartFolder[];
  allWorktrees: { folder: string; tree: HostedWorktree }[];
  runningIn: (tree: HostedWorktree) => boolean;
  name: string;
  nameTaken: boolean;
  base: string;
  baseProblem: string | null;
  baseChecking: boolean;
  nameProblem: string | null;
  /** The ticket chosen, whose worktree may be the one chosen. */
  ticket: string | null;
  /** A session Vitrine runs or keeps asleep in the worktree chosen. */
  here: HostedSession | null;
  /** Enter opens that session (else a second one starts beside it). */
  opening: boolean;
  /** The new worktree's name, as a hint (never a value). */
  namePlaceholder: string;
  /** Another folder typed: Folder is that folder rather than the repository's checkout. */
  folderPath?: string | null;
  onEnter: () => void;
  onWhere: (where: WhereChoice) => void;
  onName: (name: string) => void;
  onBase: (base: string) => void;
  /** A project folder that is no repository: type a folder in it instead. */
  onInside: ((folder: string) => void) | null;
}) {
  const repo = folders.find((f) => f.path === where?.folder && f.git) ?? folders.find((f) => f.git);
  const kinds: WhereKind[] = ['folder', 'worktree', 'new'];
  const disabled = (kind: WhereKind) =>
    (kind === 'worktree' && allWorktrees.length === 0) || (kind === 'new' && !repo);
  // No worktree is chosen for the person: they, or a ticket, choose one.
  const choose = (kind: WhereKind) => {
    const folder = where?.folder ?? folders[0]?.path ?? null;
    if (kind === 'folder') onWhere({ kind, folder, worktree: null });
    else if (kind === 'new') onWhere({ kind, folder: repo?.path ?? folder, worktree: null });
    else onWhere({ kind, folder: repo?.path ?? folder, worktree: null });
  };
  const folderChoice = folders.find((f) => f.path === where?.folder) ?? folders[0];
  // Without git there is nowhere else to choose: its folder (or a folder in it).
  const plain = !repo && allWorktrees.length === 0;
  const chosenTree = allWorktrees.find((w) => w.tree.path === where?.worktree)?.tree ?? null;
  const ticketsOwn = !!ticket && !!chosenTree && ticketWorktrees(ticket, [chosenTree]).length > 0;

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
        (folderPath ? (
          <PathLine icon={Folder} path={folderPath} />
        ) : folders.length > 1 ? (
          <FolderCombo
            folders={folders}
            value={folderChoice?.path ?? null}
            onEnter={onEnter}
            onPick={(path) => onWhere({ kind: 'folder', folder: path, worktree: null })}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">
              <PathLine icon={Folder} path={folderChoice?.path ?? ''} />
            </div>
            {plain && onInside && folderChoice && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="shrink-0 pointer-coarse:h-11"
                onClick={() => onInside(folderChoice.path)}
              >
                <FolderPlus aria-hidden="true" /> {TERMINAL.folderInIt}
              </Button>
            )}
          </div>
        ))}

      {where?.kind === 'worktree' && (
        <div className="grid min-w-0 gap-2">
          <WorktreeCombo
            id={ids.worktree}
            worktrees={allWorktrees}
            value={where.worktree}
            runningIn={runningIn}
            onEnter={onEnter}
            onPick={(folder, tree) => onWhere({ kind: 'worktree', folder, worktree: tree.path })}
          />
          {ticketsOwn && ticket && (
            <Note icon={GitBranch}>{TERMINAL.ticketWorktree(ticket, !here)}</Note>
          )}
          {here && (
            // What Open it (and Enter) opens, or the session a second one starts beside.
            <p className="min-w-0 break-words rounded-xl bg-tint/60 px-3 py-2 text-sm text-tint-ink">
              {opening
                ? TERMINAL.sessionHere(hostedTitle(here), here.state === 'sleeping')
                : TERMINAL.anotherHere(hostedTitle(here))}
            </p>
          )}
        </div>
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
                placeholder={namePlaceholder}
                aria-invalid={nameProblem || nameTaken ? true : undefined}
                aria-describedby={`${ids.name}-where`}
                onChange={(event) => onName(event.target.value)}
                className={TEXT_FIELD}
              />
            </Field>
            <Field id={ids.base} label={TERMINAL.worktreeBase} small>
              <Input
                id={ids.base}
                autoComplete="off"
                spellCheck={false}
                value={base}
                aria-invalid={baseProblem ? true : undefined}
                aria-describedby={`${ids.base}-check`}
                onChange={(event) => onBase(event.target.value)}
                className={TEXT_FIELD}
              />
            </Field>
          </div>
          {(baseProblem || baseChecking) && (
            <p
              id={`${ids.base}-check`}
              role={baseProblem ? 'alert' : undefined}
              className={cn(
                'flex min-w-0 items-center gap-1.5 text-xs',
                baseProblem ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {baseChecking && !baseProblem && <Spinner className="size-3" />}
              <span className="min-w-0 break-words">{baseProblem ?? TERMINAL.checking}</span>
            </p>
          )}
          {nameTaken ? (
            <div
              id={`${ids.name}-where`}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-destructive text-xs"
            >
              <span className="min-w-0 break-words">{TERMINAL.worktreeTaken(name)}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 pointer-coarse:h-11"
                onClick={() => {
                  const tree = allWorktrees.find(
                    (w) => w.folder === where.folder && w.tree.name === name && w.tree.claude,
                  );
                  if (tree)
                    onWhere({ kind: 'worktree', folder: tree.folder, worktree: tree.tree.path });
                }}
              >
                {TERMINAL.chooseIt}
              </Button>
            </div>
          ) : (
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
                  TERMINAL.worktreeWhere(
                    shortPath(worktreePath(where.folder, name || '…')),
                    worktreeBranch(name || '…'),
                  )}
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------- resume

function ResumeTab({
  seed,
  size,
  onStarted,
  onCancel,
  projectId,
  projectName,
}: FormProps & { projectId: string | null; projectName: string | null }) {
  const ids = { title: useId(), trust: useId() };
  const now = useNow();
  const board = useQuery(boardQuery).data;
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  // Which still have their folder (not a temporary one): the server's word, before any is listed.
  const usableIds = useQuery(resumableQuery).data?.ids;
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(seed.resume ?? null);
  const [titleTyped, setTitle] = useState<string | null>(seed.resume ? (seed.title ?? null) : null);
  const [trustChosen, setTrust] = useState<boolean | null>(null);
  const create = useCreateHosted();

  const ended = usableIds
    ? resumable(board?.sessions ?? [], hosted, board?.host ?? null, projectId, new Set(usableIds))
    : [];
  const loading = !usableIds || !board;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ended
    .filter((s) => {
      const text = `${resumeTitle(s)} ${s.name ?? ''} ${s.ticket ?? ''} ${s.project ?? ''} ${s.id}`;
      return words.every((w) => text.toLowerCase().includes(w));
    })
    .slice(0, RESUMABLE);
  // The session a page asked to resume, listed even where it is not offered (nobody typed in it).
  const chosenSession =
    ended.find((s) => s.id === chosen) ??
    (chosen && chosen === seed.resume
      ? (board?.sessions.find((s) => s.id === chosen && s.status === 'ended') ?? null)
      : null);
  const cwd =
    chosenSession?.cwd ?? (chosen && seed.resume === chosen ? (seed.folder ?? null) : null);
  const title =
    titleTyped ??
    (chosenSession
      ? chosenSession.ticket
        ? ticketTitle(chosenSession.ticket, resumeTitle(chosenSession))
        : resumeTitle(chosenSession)
      : '');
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

  const inProject = shown.filter((s) => projectId && s.projectId === projectId);
  const elsewhere = shown.filter((s) => !(projectId && s.projectId === projectId));
  const row = (s: (typeof ended)[number]) => (
    <CommandItem
      key={s.id}
      value={s.id}
      onSelect={() => {
        // Enter on the one chosen resumes it.
        if (s.id === chosen) submit();
        setChosen(s.id);
        setTitle(null);
      }}
      className="gap-2.5 py-2 pointer-coarse:py-3"
    >
      <Check
        aria-hidden="true"
        className={cn('size-4 shrink-0', s.id === chosen ? 'opacity-100' : 'opacity-0')}
      />
      <span className="min-w-0 flex-1 truncate">
        {s.ticket && <span className="mr-1.5 font-semibold tabular-nums">{s.ticket}</span>}
        {resumeTitle(s)}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {s.project && !(projectId && s.projectId === projectId) ? `${s.project} · ` : ''}
        {ago(lastWorked(s) || now, now)}
      </span>
    </CommandItem>
  );

  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
        {/* Shown as a label; cmdk names its search field itself, from `label`. */}
        <p aria-hidden="true" className="font-medium text-[13px] leading-none">
          {TERMINAL.resumeLabel}
        </p>
        <Command
          loop
          shouldFilter={false}
          label={TERMINAL.resumeLabel}
          className="rounded-xl border pointer-coarse:**:data-[slot=command-input-wrapper]:h-11"
        >
          <CommandInput
            autoFocus={!!seed.resume}
            data-first-focus={seed.resume ? '' : undefined}
            spellCheck={false}
            className={SEARCH_FIELD}
            value={query}
            placeholder={TERMINAL.resumePlaceholder}
            onValueChange={(next) => {
              setQuery(next);
              // A pasted id chooses itself when it names an ended session.
              const id = next.trim();
              if (ended.some((s) => s.id === id)) {
                setChosen(id);
                setTitle(null);
              }
            }}
          />
          <CommandList
            aria-label={TERMINAL.resumeSuggestions}
            className="max-h-[min(16rem,36dvh)] overscroll-contain"
          >
            {loading ? (
              <div className="grid gap-2 p-2">
                <Skeleton className="h-7 rounded-lg" />
                <Skeleton className="h-7 rounded-lg" />
              </div>
            ) : (
              <CommandEmpty>{TERMINAL.resumeNone}</CommandEmpty>
            )}
            {chosenSession && !shown.includes(chosenSession) && (
              <CommandGroup>{row(chosenSession)}</CommandGroup>
            )}
            {inProject.length > 0 && (
              <CommandGroup
                heading={projectName ? TERMINAL.resumeInProject(projectName) : undefined}
              >
                {inProject.map(row)}
              </CommandGroup>
            )}
            {elsewhere.length > 0 && (
              <CommandGroup heading={inProject.length > 0 ? TERMINAL.resumeElsewhere : undefined}>
                {elsewhere.map(row)}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {cwd && (
          <p className="text-muted-foreground text-xs">{TERMINAL.resumeIn(shortPath(cwd))}</p>
        )}
      </div>
      <Field id={ids.title} label={TERMINAL.title}>
        <Input
          id={ids.title}
          autoComplete="off"
          value={title}
          placeholder={cwd ? folderName(cwd) : TERMINAL.titlePlaceholder}
          onChange={(event) => setTitle(event.target.value)}
          className={TEXT_FIELD}
        />
      </Field>
      <Trust id={ids.trust} checked={trust} onChange={setTrust} />
      {create.error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm">
          {create.error.message}
        </p>
      )}
      <DialogFooter className={FOOTER}>
        <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={onCancel}>
          {TERMINAL.cancel}
        </Button>
        <Button type="submit" disabled={!ready} className="pointer-coarse:h-11">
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

function Note({ icon: Icon, children }: { icon: typeof Folder; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-xs">
      <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

function Trust({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  // What it answers, on demand: a click (or a tap) on the sign beside it.
  return (
    <div className="flex items-center gap-3">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        // 44 px to a finger: the box stays 16 px, what takes the touch grows around it.
        className="relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5"
      />
      <div className="flex min-w-0 items-center gap-1">
        <Label htmlFor={id} className="font-medium">
          {TERMINAL.trust}
        </Label>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={TERMINAL.trustAbout}
              className="rounded-full text-muted-foreground pointer-coarse:size-11"
            >
              <Info aria-hidden="true" className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            collisionPadding={8}
            className="w-72 max-w-[calc(100vw-2rem)] p-3 text-sm"
          >
            {TERMINAL.trustHint}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

// ---------------------------------------------------------- comboboxes

/** Whether every word typed is in one of the texts. */
const matches = (query: string, ...texts: (string | null | undefined)[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
};

/** The mark of the entry chosen in a list, in a slot every entry has (the rows stay aligned). */
function Chosen({ on }: { on: boolean }) {
  return (
    <Check
      aria-hidden="true"
      className={cn('size-4 shrink-0 text-primary', on ? 'opacity-100' : 'opacity-0')}
    />
  );
}

/**
 * A combobox: a button that opens a searchable list (stock popover + command). The arrow keys or
 * typing open it, what is typed going into its search (keys typed while it opens are kept); Enter
 * on it, closed, starts the session. `children` draws the list for the search typed; `close` may
 * name where the focus goes next (else back to the button). Opened, the list's highlight starts
 * on the entry chosen (`selected`, its item value), scrolled into view; a search typed moves it to
 * the first match.
 */
function Combo({
  id,
  label,
  autoFocus,
  firstFocus,
  display,
  placeholder,
  search,
  selected,
  wide,
  onEnter,
  children,
}: {
  id?: string;
  label?: string;
  autoFocus?: boolean;
  /** The field the dialog opens on. */
  firstFocus?: boolean;
  display: ReactNode;
  placeholder: string;
  search: string;
  /** The item value of the entry chosen; undefined when none is. */
  selected?: string;
  /** Its list wider than the button (28rem at most): room for whole titles. */
  wide?: boolean;
  onEnter: () => void;
  children: (query: string, close: (focusNext?: () => void) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Opened by typing, until its search has the focus: later keys add to what was typed.
  const opening = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const focusNext = useRef<(() => void) | null>(null);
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
          data-first-focus={firstFocus ? '' : undefined}
          onKeyDown={onKeyDown}
          onClick={() => setQuery('')}
          className={cn('w-full min-w-0 justify-between gap-2 px-3 font-normal', FIELD)}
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
        // Inside the window, whatever room the field leaves: the list gives way to it.
        collisionPadding={8}
        className={cn(
          'flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)] flex-col p-0',
          wide ? 'min-w-[min(28rem,calc(100vw-2rem))]' : 'min-w-72',
        )}
        // The search takes the focus with the caret after what was typed (not all of it selected,
        // which the next key would replace).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const el = input.current;
          el?.focus();
          el?.setSelectionRange(el.value.length, el.value.length);
        }}
        onCloseAutoFocus={(event) => {
          const next = focusNext.current;
          focusNext.current = null;
          if (!next) return;
          event.preventDefault();
          next();
        }}
      >
        {/* Each list filters itself, in its own order (the most recent, the open ones first). */}
        <Command
          loop
          shouldFilter={false}
          defaultValue={query ? undefined : selected}
          className="min-h-0 pointer-coarse:**:data-[slot=command-input-wrapper]:h-11"
        >
          <CommandInput
            ref={input}
            value={query}
            onValueChange={setQuery}
            className={SEARCH_FIELD}
            onFocus={() => {
              opening.current = false;
            }}
            placeholder={search}
          />
          <CommandList className="max-h-[min(18rem,45dvh)] min-h-0 flex-1 overscroll-contain">
            {children(query, (next) => {
              focusNext.current = next ?? null;
              show(false);
            })}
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
  pathField,
}: {
  id: string;
  projects: ProjectSummary[];
  host: string | null;
  value: ProjectSummary | null;
  other: boolean;
  onPick: (project: ProjectSummary) => void;
  onOther: () => void;
  onEnter: () => void;
  /** The path field's id: choosing Another folder moves the focus there. */
  pathField: string;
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
      selected={other ? 'another-folder' : value ? `project:${value.id}` : undefined}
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
                  <Chosen on={!other && value?.id === p.id} />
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
                  close(() => document.getElementById(pathField)?.focus());
                }}
                className="gap-2.5 pointer-coarse:py-3"
              >
                <Chosen on={other} />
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
      selected={value ?? undefined}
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
                className="pointer-coarse:py-3"
              >
                <Chosen on={f.path === value} />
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
  const now = useNow();
  const chosen = worktrees.find((w) => w.tree.path === value)?.tree ?? null;
  const folderOf = new Map(worktrees.map((w) => [w.tree.path, w.folder]));
  const { mine, agents } = orderWorktrees(worktrees.map((w) => w.tree));
  // The name wins the room: its column takes its whole width before the branch gets any, so it is
  // cut only once the branch is gone (a flex shrink, however small, cuts it at once). The branch is
  // left out where it only repeats the name (worktree-<name>, as Claude Code makes them).
  const line = (tree: HostedWorktree, listed: boolean) => (
    <>
      {listed && <Chosen on={tree.path === value} />}
      <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="grid min-w-0 flex-1 grid-cols-[fit-content(calc(100%_-_0.5rem))_minmax(0,1fr)] items-baseline gap-2">
        <span className="truncate font-medium">{tree.name}</span>
        {tree.branch !== `worktree-${tree.name}` && (
          <span className="truncate text-muted-foreground text-xs">
            {tree.branch ?? TERMINAL.detached}
          </span>
        )}
      </span>
      {runningIn(tree) ? (
        <span className="shrink-0 rounded-full bg-tint px-1.5 font-medium text-[11px] text-tint-ink">
          {TERMINAL.inUse}
        </span>
      ) : listed && tree.usedAt ? (
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {ago(tree.usedAt, now)}
        </span>
      ) : null}
    </>
  );
  return (
    <Combo
      id={id}
      label={TERMINAL.chooseWorktree}
      display={chosen ? line(chosen, false) : null}
      placeholder={TERMINAL.chooseWorktree}
      search={TERMINAL.findWorktree}
      selected={chosen?.path}
      onEnter={onEnter}
    >
      {(query, close) => {
        const item = (tree: HostedWorktree) => (
          <CommandItem
            key={tree.path}
            value={tree.path}
            onSelect={() => {
              onPick(folderOf.get(tree.path) ?? '', tree);
              close();
            }}
            data-chosen={tree.path === value ? '' : undefined}
            className="gap-2 pointer-coarse:py-3"
          >
            {line(tree, true)}
          </CommandItem>
        );
        const shown = (tree: HostedWorktree) => matches(query, tree.name, tree.branch);
        const mineShown = mine.filter(shown);
        const agentsShown = agents.filter(shown);
        return (
          <>
            <CommandEmpty>{TERMINAL.noWorktreeMatch}</CommandEmpty>
            {mineShown.length > 0 && <CommandGroup>{mineShown.map(item)}</CommandGroup>}
            {agentsShown.length > 0 && (
              <CommandGroup
                heading={TERMINAL.agentWorktrees}
                className="opacity-80 [&_[cmdk-group-heading]]:font-normal"
              >
                {agentsShown.map(item)}
              </CommandGroup>
            )}
          </>
        );
      }}
    </Combo>
  );
}

const GROUP_HEADING: Record<Exclude<TicketGroup, null>, string> = {
  open: TERMINAL.openTickets,
  unknown: TERMINAL.unknownTickets,
  done: TERMINAL.doneTickets,
};

function TicketCombo({
  id,
  autoFocus,
  tickets,
  value,
  chosenId,
  onPick,
  onTitle,
  onEnter,
}: {
  id: string;
  autoFocus: boolean;
  tickets: HostedTicket[];
  value: Ticket | null;
  /** The project's entry for the ticket chosen; null when it has none (a key typed). */
  chosenId: string | null;
  onPick: (ticket: Ticket | null) => void;
  onTitle: (title: string) => void;
  onEnter: () => void;
}) {
  return (
    <Combo
      id={id}
      autoFocus={autoFocus}
      firstFocus={autoFocus}
      display={
        value ? (
          // The ticket as the tracker names it; the session's own title is the Title field's.
          <>
            <span className="shrink-0 font-semibold tabular-nums">{value.key}</span>
            {value.title && (
              <span className="min-w-0 truncate text-muted-foreground">{value.title}</span>
            )}
          </>
        ) : null
      }
      placeholder={TERMINAL.noTicket}
      search={TERMINAL.findTicket}
      selected={chosenId ? `ticket:${chosenId}` : undefined}
      wide
      onEnter={onEnter}
    >
      {(query, close) => {
        const typed = query.trim();
        const key = typedTicketKey(typed);
        const known = key ? tickets.some((t) => t.key.toUpperCase() === key) : false;
        const pick = (next: Ticket | null) => {
          onPick(next);
          close();
        };
        const groups = ticketGroups(tickets.filter((t) => matches(query, t.key, t.title)));
        const item = (t: HostedTicket, heading: string | null) => (
          <CommandItem
            key={t.id}
            value={`ticket:${t.id}`}
            onSelect={() => pick({ key: t.key, title: t.title })}
            className="items-start gap-2 pointer-coarse:py-3 [&>svg]:mt-0.5"
          >
            <Chosen on={t.id === chosenId} />
            <span className="shrink-0 font-semibold tabular-nums">{t.key}</span>
            {/* The whole title, the subject after " > " too: two lines before it is cut. */}
            <span title={t.title ?? undefined} className="line-clamp-2 min-w-0 flex-1 break-words">
              {t.title}
            </span>
            {/* Said once: not "open" again under Open. */}
            {t.state && t.state.toLowerCase() !== heading?.toLowerCase() && (
              <span className="mt-0.5 shrink-0 text-muted-foreground text-xs">{t.state}</span>
            )}
          </CommandItem>
        );
        return (
          <>
            <CommandEmpty>{TERMINAL.noTicketMatch}</CommandEmpty>
            {key && !known && (
              <CommandGroup>
                <CommandItem
                  value={`key:${key}`}
                  onSelect={() => pick({ key, title: null })}
                  className="pointer-coarse:py-3"
                >
                  {TERMINAL.takeKey(key)}
                </CommandItem>
              </CommandGroup>
            )}
            {groups.map((g) => {
              const heading = g.group ? GROUP_HEADING[g.group] : null;
              return (
                <CommandGroup key={g.group ?? 'all'} heading={heading ?? undefined}>
                  {g.tickets.map((t) => item(t, heading))}
                </CommandGroup>
              );
            })}
            {typed && !key && (
              <CommandGroup>
                <CommandItem
                  value={`title:${typed}`}
                  onSelect={() => {
                    onTitle(typed);
                    close();
                  }}
                  className="pointer-coarse:py-3"
                >
                  {TERMINAL.takeAsTitle(typed)}
                </CommandItem>
              </CommandGroup>
            )}
            {value && !typed && (
              <CommandGroup>
                <CommandItem
                  value="no-ticket"
                  onSelect={() => pick(null)}
                  className="pointer-coarse:py-3"
                >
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
  resolved,
  problem,
  checking,
  note,
  projects,
}: {
  id: string;
  value: string;
  onChange: (path: string) => void;
  /** The folder typed as the server reads it (~ in the home folder); null until it has. */
  resolved: string | null;
  /** Why no session starts in the folder typed (the server's answer); null when one can. */
  problem: string | null;
  /** The server has not answered for what is typed yet. */
  checking: boolean;
  /** What else the server says of it (why its repository gets no worktrees). */
  note: string | null;
  projects: ProjectSummary[];
}) {
  const typed = useDeferredValue(value.trim());
  const board = useQuery(boardQuery).data;
  const asking = typed.startsWith('/') || typed.startsWith('~');
  const listed = useQuery({ ...foldersQuery(typed), enabled: asking });
  // Before a path is typed: where sessions last ran, and the projects' folders, those still there.
  const recent = useQuery({ ...recentFoldersQuery, enabled: !asking }).data?.folders ?? [];
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const choices = asking ? (listed.data?.folders ?? []) : recent;
  // Only for a folder that is there (the server's word): a path that is not names no project.
  const inProject =
    resolved && !problem ? projectOfFolder(projects, resolved, board?.host ?? null) : null;
  // "No such folder" waits: not while the folders offered go on from what is typed, nor while
  // typing goes on; once it pauses with nothing offered, or once the field is left.
  const [left, setLeft] = useState(false);
  const paused = useSettled(value, PAUSE_MS) === value;
  const fresh = asking && typed === value.trim() && listed.isSuccess;
  const shownProblem = folderProblemShown({
    problem,
    typed: value,
    offered: !asking ? 0 : fresh ? choices.length : null,
    paused,
    left,
  })
    ? problem
    : null;

  // The focus going on to anything but the field and its folders.
  const leave = (next: EventTarget | null) => {
    const stays =
      next instanceof Node && (next === input.current || !!list.current?.contains(next));
    if (!stays) setLeft(true);
  };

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
        aria-invalid={shownProblem ? true : undefined}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          setLeft(false);
          onChange(event.target.value);
        }}
        onBlur={(event) => leave(event.relatedTarget)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            list.current?.querySelector('button')?.focus();
          }
        }}
        className={TEXT_FIELD}
      />
      <p
        id={`${id}-hint`}
        role={shownProblem ? 'alert' : undefined}
        className={cn(
          'flex min-w-0 items-center gap-1.5 text-xs',
          shownProblem ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {checking && value.trim() && <Spinner className="size-3" />}
        <span className="min-w-0 break-words">
          {shownProblem ??
            (note
              ? `${inProject ? `${TERMINAL.project}: ${inProject.name}. ` : ''}${note}`
              : inProject
                ? `${TERMINAL.project}: ${inProject.name}`
                : TERMINAL.folderHint)}
        </span>
      </p>
      {choices.length > 0 && (
        <ul
          ref={list}
          aria-label={TERMINAL.folderSuggestions}
          onBlur={(event) => leave(event.relatedTarget)}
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
                  setLeft(false);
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
