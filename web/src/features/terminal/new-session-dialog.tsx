// Starting a session in a Vitrine terminal, keyboard first. Two tabs: New starts a session, Resume
// lists those of this machine's Claude Code. New is the first prompt, with the focus, and under it
// one line of buttons that say where and how it starts (StartFacts, FACT): the project, where in it,
// the model, the permissions, the ticket. What one of them needs besides stands under the line.
//   Project  the projects Vitrine knows, the most recently used first (or another folder, with
//            the server's folder completion; the server says whether the folder typed is one a
//            session can start in, and which git repository holds it; or a repository from
//            GitHub, cloned first into a folder the person confirms: github-source.tsx, after
//            which the dialog goes on in that folder as for another folder);
//   Where    the project's folder (or the folder typed), one of its repository's worktrees (the
//            most recently used first, those subagents left last, the one chosen marked; a session
//            running or asleep there is what Enter opens, another one starting only when asked:
//            the fields only a new session takes show then, or once anything is typed in them),
//            or a new worktree made as `claude --worktree <name>` makes one, from a base the server
//            checks as it is typed. Its button opens and closes these choices; they are open by
//            themselves while they ask for something (WhereFact);
//   Team     none, one of the teams, or a new one named under the row, which it leads
//            (team-field.tsx, docs/teams.md);
//   Ticket   the project's own (open ones first where states are known, else most recently active)
//            and what its ticket sources (GitHub, Jira) find as it is typed (ticket-field.tsx; an
//            unknown key typed is taken; cleared with its button, Backspace or No ticket), which
//            names the session and the worktree, and picks the worktree it already has.
// Whether to trust the folder is asked in the waiting ink, only for a folder no known project holds;
// for any other it is among the Start options (start-options-part.tsx), with the title, the effort
// and the rest. The project's recent first prompts are one click away under the line.
// The Resume tab has the project as its scope: the project's sessions, every project's grouped by
// project (All projects, a choice on this tab), or the folder's typed (src/core/resumable.ts). A
// search finds a title, summary, first prompt, ticket key, folder or worktree name, or id; offers
// matches in other projects when the project has none; and says which matches are held back and why.
// A session whose worktree is gone resumes in its repository's checkout, saying so
// (src/lib/resume-list.ts).
// Each entry point opens the dialog with what it knows filled in (src/lib/new-session.ts works out
// the rest), on its own page. Enter starts it from the first prompt (Shift+Enter adds a line there)
// and from any other field, or opens the session already there, as the foot says; with no folder
// chosen yet it goes to that choice instead. A combobox opens with the arrow keys or by typing, on
// the entry chosen. Closed without starting, it gives the focus back to what opened it.

import { loadWords } from '@shared/load-words';
import { settingOf } from '@shared/settings-registry';
import { fitSnippet } from '@shared/snippet';
import type {
  HostedCloneHere,
  HostedResumable,
  HostedResumableSearchResponse,
  HostedSession,
  HostedStartFolder,
  HostedWorktree,
  ProjectSummary,
} from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  Check,
  ChevronRight,
  CloudDownload,
  CornerDownLeft,
  Folder,
  FolderPlus,
  GitBranch,
  History,
  Info,
  Layers,
} from 'lucide-react';
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  baseQuery,
  foldersQuery,
  hostedSessionsQuery,
  placeQuery,
  projectTicketsQuery,
  recentFoldersQuery,
  resumableQuery,
  resumableSearchQuery,
  startQuery,
  useCreateHosted,
  useCreateWorktree,
} from '@/api/hosted';
import { machineLoadQuery } from '@/api/machine-load';
import { boardQuery, projectsQuery, settingsQuery } from '@/api/queries';
import { CopyButton } from '@/components/copy-button';
import { IconMark } from '@/components/icon-mark';
import { LINE_GRID, Line } from '@/components/line';
import { StateShape } from '@/components/state-shape';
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
import { keepFirstPrompt } from '@/features/chat/first-prompts';
import { VoiceButton } from '@/features/voice/voice-button';
import { useIsMobile } from '@/hooks/use-mobile';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useSettled } from '@/hooks/use-settled';
import { useStayInView } from '@/hooks/use-stay-in-view';
import { modEnter } from '@/lib/composing';
import { chooseFolder, desktopBridge } from '@/lib/desktop-app';
import { ago } from '@/lib/format';
import { LOAD } from '@/lib/glossary-load';
import { TERMINAL } from '@/lib/glossary-terminal';
import { WORKTREES } from '@/lib/glossary-worktrees';
import { folderName, hostedTitle, shortPath } from '@/lib/hosted';
import {
  defaultProject,
  defaultWhere,
  findTicket,
  folderProblemShown,
  keyPrefixOf,
  type NewAction,
  type NewSessionSeed,
  needsPlace,
  newAction,
  orderWorktrees,
  projectFolders,
  projectOfFolder,
  sessionToOpen,
  startableProjects,
  ticketTitle,
  ticketWhere,
  ticketWorktrees,
  trustByDefault,
  typedForNew,
  type WhereChoice,
  type WhereKind,
  worktreeBranch,
  worktreeNameOf,
  worktreeNameProblem,
  worktreePath,
} from '@/lib/new-session';
import { projectChoices } from '@/lib/project-choices';
import {
  byId,
  type ResumeChoice,
  resumableTitle,
  resumeAction,
  resumeNote,
  resumeScope,
  resumeView,
  searchSize,
  stillChosen,
} from '@/lib/resume-list';
import { kindRefusal } from '@/lib/start-options';
import { shortAgo } from '@/lib/terminal-list';
import {
  promptFollows,
  promptIsTickets,
  promptOnPick,
  promptOpened,
  promptOwn,
  promptRequest,
  promptTyped,
  ticketPrompt,
} from '@/lib/ticket-prompt';
import { whereAfterTicket } from '@/lib/ticket-search';
import { cn } from '@/lib/utils';
import { HitSnippet } from '../search/hit-snippet';
import {
  Chosen,
  Combo,
  Field,
  matches,
  Note,
  PathLine,
  PathText,
  ROW,
  ROW_VALUE,
  RowName,
  RowWaits,
  SEARCH_FIELD,
  TEXT_FIELD,
} from './dialog-parts';
import { type Cloned, GitHubSource, useGitHubSource } from './github-source';
import { StartFacts, StartOptionsPart, useFolderWhy, useStartOptions } from './start-options-part';
import { TeamFact, useTeamChoice } from './team-field';
import { type Ticket, TicketField } from './ticket-field';

/** The setting that holds a ticket's first prompt, by its name on the Settings page. */
const TICKET_WORDS = settingOf('ticketStartPrompt')?.label ?? '';

/** How long typing rests before the server checks a folder or a base. */
const CHECK_MS = 300;
/** How long typing rests before a folder typed that is not there is said to be so. */
const PAUSE_MS = 700;
/**
 * The actions stay at the dialog's foot, below what scrolls (never over it), beside what Enter
 * does, in one row with the primary one last and always on screen; on a phone they share the row's
 * width. Each tab's form puts them there through a portal (Footer); its submit button names the
 * form.
 */
const FOOTER =
  'shrink-0 flex-row flex-wrap items-center justify-end max-sm:[&>button]:min-w-fit max-sm:[&>button]:flex-1';

/** Where the tab shown puts its actions: the dialog's foot, outside the part that scrolls. */
const FooterSlot = createContext<HTMLElement | null>(null);

/** The actions of a tab's form, at the dialog's foot (in place until the foot is there). */
function Footer({ children }: { children: ReactNode }) {
  const slot = useContext(FooterSlot);
  const footer = <DialogFooter className={FOOTER}>{children}</DialogFooter>;
  return slot ? createPortal(footer, slot) : footer;
}

/** What a person starts is never held: they are told, on a line of its own under the foot's row. */
function UnderLoad() {
  const load = useQuery({ ...machineLoadQuery, retry: false }).data?.load;
  if (!load || load.heldSince === null) return null;
  return (
    <p data-load-warning="" className="w-full text-muted-foreground text-xs sm:text-right">
      {LOAD.startAnyway(loadWords(load))}
    </p>
  );
}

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
  const [does, setDoes] = useState<Does>(
    seed.resume ? 'resume' : seed.from === 'github' ? 'clone' : 'start',
  );
  const wasOpen = useRef(open);
  if (open && !wasOpen.current) started.current = false;
  wasOpen.current = open;
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Where the person goes on: the first prompt, the ticket it was opened on, or the resume
        // search on Resume, however it opened;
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
        // Everything between the title and the actions scrolls; the actions stay at the foot.
        // Held by its top at a desk, so New and Resume, and what opens in them, do not move it. On a
        // phone it is the whole screen; its Close stands level with the title on each.
        className="grouped-float flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden bg-(--group-ground) p-0 sm:top-[12dvh] sm:max-h-[84dvh] sm:max-w-[40rem] sm:translate-y-0 max-sm:top-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)] [&>[data-slot=dialog-close]]:top-[1.3125rem] pointer-coarse:[&>[data-slot=dialog-close]]:top-[0.4375rem] max-sm:pointer-coarse:[&>[data-slot=dialog-close]]:top-[calc(env(safe-area-inset-top)+0.1875rem)] pointer-coarse:[&>[data-slot=dialog-close]]:right-2 pointer-coarse:[&>[data-slot=dialog-close]]:grid pointer-coarse:[&>[data-slot=dialog-close]]:size-11 pointer-coarse:[&>[data-slot=dialog-close]]:place-items-center"
      >
        {/* Its title stays over what scrolls, so nothing passes under the Close beside it. */}
        <DialogHeader className="shrink-0 px-5 pt-5 pb-3 max-sm:px-4 max-sm:pt-4">
          <DialogTitle>{TERMINAL.newSession}</DialogTitle>
        </DialogHeader>
        <div
          data-dialog-body=""
          className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-3 overflow-y-auto overscroll-contain px-5 pb-5 max-sm:px-4 max-sm:pb-4"
        >
          {/* A new form per opening: nothing typed carries over. */}
          {open && (
            <FooterSlot.Provider value={foot}>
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
            </FooterSlot.Provider>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-3 border-t px-5 py-3 sm:flex-row sm:flex-wrap sm:items-center max-sm:px-4">
          <DialogDescription className="min-w-0 flex-1 text-xs phone:sr-only">
            <span className="sr-only">{TERMINAL.newDescription}</span>
            {/* A phone's keyboard starts nothing: its button does. */}
            <span className="phone:hidden">
              {' '}
              {TERMINAL.newEnter(does)} {TERMINAL.newFromPrompt(does)}
            </span>
          </DialogDescription>
          <div ref={setFoot} className="shrink-0 empty:hidden" />
          <UnderLoad />
        </div>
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

/**
 * The projects a session can start in here, and the one the dialog opens on. That one stays: which
 * project was used last changes while the dialog is open, as sessions of others start and work, and
 * what is being written would start in another folder.
 */
function useProjects(seed: NewSessionSeed, context: NewSessionContext) {
  const board = useQuery(boardQuery).data;
  const host = board?.host ?? null;
  const hostedRead = useQuery(hostedSessionsQuery);
  const hosted = hostedRead.data?.sessions ?? [];
  const projectsData = useQuery(projectsQuery).data;
  const projects = startableProjects(projectsData?.projects ?? [], hosted, host);
  const first = defaultProject({
    seed,
    current: context.current,
    filterKeys: context.filterKeys,
    projects,
    host,
  });
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  // Both lists say which was used last: kept once both are read.
  if (openedOn === null && first !== null && projectsData && hostedRead.isFetched) {
    setOpenedOn(first);
  }
  const seedProject = projects.some((p) => p.id === openedOn) ? openedOn : first;
  return { board, host, hosted, projectsData, projects, seedProject };
}

type Tab = 'new' | 'resume';
type Does = NewAction | 'resume' | 'reopen' | 'clone';

function NewSessionForm({ onDoes, ...props }: FormProps & { onDoes: (does: Does) => void }) {
  const [tab, setTab] = useState<Tab>(props.seed.resume ? 'resume' : 'new');
  const [action, setAction] = useState<NewAction | 'clone'>(
    props.seed.from === 'github' ? 'clone' : 'start',
  );
  const [resumeDoes, setResumeDoes] = useState<'resume' | 'reopen'>('resume');
  // Before the first paint: the description never says what an earlier opening did.
  useLayoutEffect(
    () => onDoes(tab === 'resume' ? resumeDoes : action),
    [tab, action, resumeDoes, onDoes],
  );
  const known = useProjects(props.seed, props.context);
  const choice = useProjectChoice(props.seed, known, tab);
  // Asked for as the dialog opens, so the Resume tab lists what can be resumed at once.
  useQuery(resumableQuery);
  const newForm = useRef<HTMLFormElement>(null);
  const resumeForm = useRef<HTMLFormElement>(null);
  const resumeSearch = useRef<HTMLInputElement>(null);
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => setTab(next === 'resume' ? 'resume' : 'new')}
      className="min-w-0 gap-3"
    >
      <TabsList className="w-full sm:w-fit pointer-coarse:group-data-[orientation=horizontal]/tabs:h-auto">
        <TabsTrigger value="new" className="px-4 pointer-coarse:h-11">
          {TERMINAL.newTab}
        </TabsTrigger>
        <TabsTrigger
          value="resume"
          className="px-4 pointer-coarse:h-11"
          // Chosen by a click (or Enter, Space), the search takes the focus. Reached by the arrow
          // keys, the focus stays on the tab so the arrows go on working, and a key typed there
          // goes to the search; Tab goes to the project, then to it.
          onClick={() => resumeSearch.current?.focus()}
          onKeyDown={(event) => {
            const typed =
              event.key.length === 1 &&
              event.key !== ' ' &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey;
            if (typed) resumeSearch.current?.focus();
          }}
        >
          <History aria-hidden="true" /> {TERMINAL.resumeTab}
        </TabsTrigger>
      </TabsList>
      {/* The panels take no focus of their own: Tab goes from the tabs to the first field. */}
      <TabsContent value="new" tabIndex={-1} className="min-w-0">
        <NewTab {...props} form={newForm} onAction={setAction} known={known} choice={choice} />
      </TabsContent>
      <TabsContent value="resume" tabIndex={-1} className="min-w-0">
        <ResumeTab
          {...props}
          form={resumeForm}
          search={resumeSearch}
          onDoes={setResumeDoes}
          known={known}
          choice={choice}
        />
      </TabsContent>
    </Tabs>
  );
}

// -------------------------------------------------------------- project

/**
 * Where the dialog's sessions are: a project, another folder, a repository from GitHub (cloned
 * first, for a new session), or every project (the Resume tab's list).
 */
type Mode = 'project' | 'other' | 'github' | 'all';

/** What a choice of the project resets on the New tab; counted, so the tab sees each one. */
interface Picked {
  n: number;
  /** The place the choice names (a folder the repository is in already); null for the default. */
  where: WhereChoice | null;
  base: boolean;
  trust: boolean;
  ticket: boolean;
}

type ProjectChoice = ReturnType<typeof useProjectChoice>;

/** The project chosen, which both tabs follow; switching tabs keeps it. */
function useProjectChoice(seed: NewSessionSeed, known: ReturnType<typeof useProjects>, tab: Tab) {
  const seedIsOther = Boolean(seed.folder && known.projectsData && !known.seedProject);
  const [modeChosen, setMode] = useState<Mode | null>(null);
  const mode: Mode =
    modeChosen ?? (seed.from === 'github' ? 'github' : seedIsOther ? 'other' : 'project');
  const [projectChosen, setProjectChosen] = useState<string | null>(null);
  const projectId = projectChosen ?? known.seedProject;
  const project = known.projects.find((p) => p.id === projectId) ?? null;
  // A repository cloned: the folder it went to is the one typed, its owner says whether to trust it.
  const [cloned, setCloned] = useState<Cloned | null>(null);
  // Choosing From GitHub moves the focus to the repository once its list shows.
  const [focusRepository, setFocusRepository] = useState(seed.from === 'github');

  // Another folder: what the server finds of it once typing rests.
  const [path, setPath] = useState(seedIsOther ? (seed.folder ?? '') : '');
  const otherPath = path.trim().replace(/(.)\/+$/, '$1');
  const settledPath = useSettled(otherPath, CHECK_MS);
  const place = useQuery({
    ...placeQuery(settledPath),
    enabled: mode === 'other' && !!settledPath,
  });
  const placeNow = mode === 'other' && settledPath === otherPath ? (place.data ?? null) : null;
  const placeChecking = mode === 'other' && !!otherPath && !placeNow && !place.error;
  const placePath = placeNow && !placeNow.problem ? placeNow.path : null;
  const clonedHere = mode === 'other' && cloned && placePath === cloned.path ? cloned : null;

  const [picked, setPicked] = useState<Picked>({
    n: 0,
    where: null,
    base: false,
    trust: false,
    ticket: false,
  });
  const pick = (reset: Omit<Picked, 'n'>) => setPicked((p) => ({ ...reset, n: p.n + 1 }));

  // From GitHub: once cloned, the dialog goes on in that folder as for another folder.
  const github = useGitHubSource(mode === 'github' && tab === 'new', (done) => {
    setCloned(done);
    setMode('other');
    setPath(shortPath(done.path));
    pick({ where: null, base: false, trust: true, ticket: false });
  });
  const otherFolder = (start: string) => {
    setMode('other');
    setPath(start);
    pick({ where: null, base: false, trust: true, ticket: false });
  };
  return {
    mode,
    projectChosen,
    projectId,
    project,
    path,
    otherPath,
    place,
    placeNow,
    placeChecking,
    placePath,
    cloned,
    clonedHere,
    focusRepository,
    picked,
    github,
    otherFolder,
    onPick: (p: ProjectSummary) => {
      setMode('project');
      setProjectChosen(p.id);
      // A ticket of another project means nothing here.
      pick({ where: null, base: true, trust: true, ticket: p.id !== projectId });
    },
    onOther: (typed: string | null) => {
      setMode('other');
      setCloned(null);
      if (typed !== null) setPath(typed);
      pick({ where: null, base: false, trust: true, ticket: false });
    },
    onGitHub: () => {
      setMode('github');
      setFocusRepository(true);
    },
    onAll: () => setMode('all'),
    onPath: (next: string) => {
      setPath(next);
      pick({ where: null, base: false, trust: false, ticket: false });
    },
    // A folder the repository is in already, used instead of cloning: its project, when it has one.
    takeFolder: (here: HostedCloneHere) => {
      const holder = here.project
        ? known.projects.find((p) => p.id === here.project?.id)
        : undefined;
      if (!holder) {
        otherFolder(shortPath(here.path));
        return;
      }
      setMode('project');
      setProjectChosen(holder.id);
      pick({
        where: { kind: 'folder', folder: here.path, worktree: null },
        base: true,
        trust: true,
        ticket: holder.id !== projectId,
      });
    },
  };
}

/** The mode as a tab takes it: New has no "every project", Resume clones nothing. */
const modeOn = (tab: Tab, mode: Mode): Mode =>
  tab === 'new' ? (mode === 'all' ? 'project' : mode) : mode === 'github' ? 'all' : mode;

interface ProjectIds {
  project: string;
  path: string;
  repository: string;
  destination: string;
}

const useProjectIds = (): ProjectIds => ({
  project: useId(),
  path: useId(),
  repository: useId(),
  destination: useId(),
});

interface ProjectProps {
  ids: ProjectIds;
  tab: Tab;
  known: ReturnType<typeof useProjects>;
  choice: ProjectChoice;
  onEnter: () => void;
}

/** The project, as the first row of its group. */
function ProjectFact({ ids, tab, known, choice, onEnter }: ProjectProps) {
  const mode = modeOn(tab, choice.mode);
  const resume = tab === 'resume';
  if (!known.projectsData) return <RowWaits />;
  return (
    <ProjectCombo
      id={ids.project}
      projects={known.projects}
      host={known.host}
      value={mode === 'project' ? choice.project : null}
      mode={mode}
      cloned={choice.clonedHere}
      onEnter={onEnter}
      onPick={choice.onPick}
      onOther={choice.onOther}
      onGitHub={resume ? null : choice.onGitHub}
      onAll={resume ? choice.onAll : null}
      pathField={ids.path}
      githubField={ids.repository}
    />
  );
}

/** What the project's choice needs besides, under its row: a folder's path, a repository. */
function ProjectSource({ ids, tab, known, choice, onEnter }: ProjectProps) {
  const mode = modeOn(tab, choice.mode);
  const resume = tab === 'resume';
  const placeNow = choice.placeNow;
  const repositoryProblem = placeNow?.repositoryProblem ?? null;
  if (mode !== 'github' && mode !== 'other' && !choice.clonedHere) return null;
  return (
    <div className="grid min-w-0 gap-2.5 p-(--group-pad)">
      {mode === 'github' && (
        <GitHubSource
          source={choice.github}
          ids={{ repository: ids.repository, destination: ids.destination }}
          autoFocus={choice.focusRepository}
          onEnter={onEnter}
          onUse={choice.takeFolder}
        />
      )}
      {/* A folder just cloned is shown in the Project field; Another folder… types another. */}
      {mode === 'other' && !choice.clonedHere && (
        <FolderField
          id={ids.path}
          value={choice.path}
          onChange={choice.onPath}
          resolved={placeNow?.path ?? null}
          // Resume lists a folder's sessions even when the folder is gone.
          problem={
            resume
              ? null
              : (placeNow?.problem ?? (choice.place.error ? choice.place.error.message : null))
          }
          checking={choice.placeChecking}
          note={!resume && repositoryProblem ? TERMINAL.noWorktreesHere(repositoryProblem) : null}
          projects={known.projectsData?.projects ?? []}
        />
      )}
      {choice.clonedHere && (
        <Note icon={Check}>{TERMINAL.cloned(choice.clonedHere.name, choice.clonedHere.path)}</Note>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ new

function NewTab({
  seed,
  size,
  onStarted,
  onCancel,
  form,
  onAction,
  known,
  choice,
}: FormProps & {
  form: RefObject<HTMLFormElement | null>;
  /** What Enter does as the tab stands. */
  onAction: (action: NewAction | 'clone') => void;
  known: ReturnType<typeof useProjects>;
  choice: ProjectChoice;
}) {
  const ids = {
    where: useId(),
    worktree: useId(),
    name: useId(),
    base: useId(),
    ticket: useId(),
    title: useId(),
    prompt: useId(),
    trust: useId(),
    place: useId(),
  };
  const projectIds = useProjectIds();
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const { host, hosted, projectsData } = known;
  const mode = modeOn('new', choice.mode);
  const { projectChosen, projectId, project, otherPath, placeNow, placePath, cloned } = choice;
  const clonedHere = choice.clonedHere;
  const github = choice.github;
  // Not before the projects are read: one of them may be the one it opens on.
  const noPlace = !!projectsData && needsPlace(mode, !!project, otherPath);

  const info = useQuery({
    ...startQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  });
  const ticketsAnswer = useQuery({
    ...projectTicketsQuery(projectId ?? ''),
    enabled: mode === 'project' && !!projectId,
  }).data;
  const tickets = ticketsAnswer?.tickets;
  // The sources its Ticket field searches (an older server sends none: its own tickets only).
  const ticketSources = mode === 'project' ? (ticketsAnswer?.sources ?? []) : [];

  // The seed's folder counts for the project it was found in (or given with) only.
  const seedFolder = seed.folder && !projectChosen ? seed.folder : null;
  const folders: HostedStartFolder[] =
    mode === 'project'
      ? (info.data?.folders ?? [])
      : placeNow?.repository
        ? [placeNow.repository]
        : [];

  const [ticketChosen, setTicket] = useState<Ticket | null>(
    seed.ticket
      ? {
          key: seed.ticket.trim().toUpperCase(),
          title: seed.ticketTitle ?? null,
          url: seed.ticketUrl ?? null,
        }
      : null,
  );
  const ticketList = mode === 'project' ? (tickets ?? []) : [];
  // The project's own entry for it, by its key or by another of the same issue's (#1614 for
  // WEB-1614): the session takes the entry's key.
  const ticketKnown = ticketChosen ? findTicket(ticketList, ticketChosen.key) : undefined;
  const ticket = ticketChosen
    ? {
        key: ticketKnown?.key ?? ticketChosen.key,
        title: ticketChosen.title ?? ticketKnown?.title ?? null,
        url: ticketChosen.url ?? ticketKnown?.url ?? null,
      }
    : null;

  const [whereChosen, setWhere] = useState<WhereChoice | null>(null);
  // The place a ticket's worktree took over, given back when that ticket is cleared.
  const [whereBefore, setWhereBefore] = useState<WhereChoice | null | undefined>(undefined);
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
  // The First prompt: with a ticket picked (and ticketStartsWork on) the prompt the session starts
  // with, as the server makes it, until the person changes it (lib/ticket-prompt.ts).
  const settings = useQuery(settingsQuery).data?.settings;
  const ticketWords = ticketPrompt(ticket, settings);
  const [promptField, setPromptField] = useState(() => promptOpened(seed.prompt));
  const following = promptFollows(promptField, ticketWords);
  if (following !== promptField) setPromptField(following);
  const prompt = following.text;
  const setPrompt = (text: string) => setPromptField(promptTyped(text));
  const [trustChosen, setTrust] = useState<boolean | null>(null);
  // The worktree made for this session already, when starting it failed after.
  const [made, setMade] = useState<string | null>(null);
  // A choice in the Project part: the place chosen goes (or becomes the one it names), and with it
  // what belonged to the project before.
  const [pickSeen, setPickSeen] = useState(choice.picked.n);
  if (pickSeen !== choice.picked.n) {
    const picked = choice.picked;
    setPickSeen(picked.n);
    setWhere(picked.where);
    setWhereBefore(undefined);
    setMade(null);
    if (picked.base) setBase(null);
    if (picked.trust) setTrust(null);
    if (picked.ticket) setTicket(null);
  }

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
  const trustDefault =
    mode === 'project'
      ? !!project
      : clonedHere
        ? clonedHere.trust
        : trustByDefault(placePath ?? (otherPath || null), projectsData?.projects ?? [], host);
  const trust = trustChosen ?? trustDefault;
  // No known project holds the folder: whether to trust it is the person's to say, in sight.
  const asksTrust = mode === 'other' && !!placePath && !trustDefault;

  // Once cloned, the person goes on at what the session starts on.
  useEffect(() => {
    if (cloned) document.getElementById(ids.prompt)?.focus();
  }, [cloned, ids.prompt]);
  // Opened on a ticket (its page, its group on the list), the dialog goes on at that ticket, where
  // Enter starts it.
  const onTicket = !!seed.ticket && !seed.resume;
  useStayInView(onTicket, ids.ticket, form);

  const createWorktree = useCreateWorktree();
  const create = useCreateHosted();
  const startOptions = useStartOptions();
  const team = useTeamChoice(useQuery(hostedSessionsQuery).data?.teams, seed.team);
  const busy = createWorktree.isPending || create.isPending;
  const error = createWorktree.error ?? create.error;
  // Refused for what it runs in: said under that row, while the row shows.
  const refusal = startOptions.runsIn && !createWorktree.error ? kindRefusal(create.error) : null;
  const folderWhy = useFolderWhy(startOptions, cwd, where?.kind === 'new' ? where.folder : null);
  const ready =
    !!cwd && !busy && !baseChecking && !baseProblem && (mode === 'other' || (!!project && !!where));
  // A session runs or sleeps in the worktree chosen: opening it is what Enter does; another one
  // starts only when asked (Start another here), or once something is typed for one, which is
  // never dropped. Only then do the fields a new session takes show.
  const here = sessionToOpen(hosted, where);
  const [anotherBeside, setAnotherBeside] = useState<string | null>(null);
  const action: NewAction | 'clone' =
    mode === 'github'
      ? 'clone'
      : newAction({
          here,
          where,
          another: !!here && anotherBeside === here.id,
          typed: typedForNew(promptOwn(following), titleTyped, seed.title),
        });
  const opening = action === 'open';
  useLayoutEffect(() => onAction(action), [action, onAction]);
  // The first prompt goes as opening becomes what Enter does: the focus it held goes to Open it,
  // where Enter still opens.
  const openButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (opening && document.activeElement === document.body) openButton.current?.focus();
  }, [opening]);
  // Start another here moves the focus to the first prompt once it shows.
  const toPrompt = useRef(false);
  const promptEdited = useRef(following.edited);
  promptEdited.current = following.edited;
  useEffect(() => {
    if (opening || !toPrompt.current) return;
    toPrompt.current = false;
    promptBox.current?.focus();
    // The ticket's prompt shown: chosen whole, so what is typed replaces it.
    if (promptBox.current && !promptEdited.current) promptBox.current.select();
  }, [opening]);

  const submit = async () => {
    if (!ready || !cwd || team.asks()) return;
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
        // A ticket's prompt is made by the server; a typed one goes as typed.
        ...promptRequest(following, ticket),
        trust,
        ...startOptions.request(prompt),
        ...team.request(),
        ...(size ? { cols: size.cols, rows: size.rows } : {}),
      },
      {
        onSuccess: (session) => {
          // The chat shows it until the transcript does (features/chat/first-prompts.ts).
          keepFirstPrompt(session.id, following.text);
          onStarted(session);
        },
      },
    );
  };
  const enter = () => form.current?.requestSubmit();
  const formId = useId();
  // Where's choices are open while the person has them open, or while they ask for something.
  const [whereOpen, setWhereOpen] = useState(false);
  const whereAsks =
    (where?.kind === 'worktree' && (!where.worktree || !!here)) ||
    (where?.kind === 'new' && (!name || !!nameProblem || nameTaken || !!baseProblem)) ||
    (mode === 'project' && !info.isPending && folders.length === 0);
  const whereShown = whereOpen || whereAsks;
  const hasWhere = mode === 'project' ? !!project : mode === 'other' && !!placeNow?.repository;
  /** Enter with no folder to start in goes to the choice that is missing. */
  const toPlace = () =>
    document.getElementById(mode === 'other' ? projectIds.path : projectIds.project)?.focus();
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

  // A ticket picked takes the worktree it already has; another ticket, or none, lets it go and
  // gives back the place it took over: cleared, the dialog is as it was before the ticket.
  const pickTicket = (next: Ticket | null) => {
    const match = next ? ticketWhere(folders, next.key) : null;
    const tree = whereChosen?.kind === 'worktree' ? whereChosen.worktree : null;
    const ticketsOwn =
      !!tree &&
      !!ticket &&
      ticketWorktrees(
        ticket.key,
        allWorktrees.map((w) => w.tree).filter((w) => w.path === tree),
      ).length > 0;
    const after = whereAfterTicket({ chosen: whereChosen, before: whereBefore, match, ticketsOwn });
    setWhere(after.chosen);
    setWhereBefore(after.before);
    setMade(null);
    setTicket(next);
    setPromptField(promptOnPick);
  };

  const otherFolder = choice.otherFolder;

  const recent = mode === 'project' ? (info.data?.recentPrompts ?? []) : [];
  const phone = usePhoneLayout();
  /** On a phone: every recent first prompt shows, not the latest alone. */
  const [everyRecent, setEveryRecent] = useState(false);
  const recentShown = phone && !everyRecent ? recent.slice(0, 1) : recent;
  const placeholder = ticket
    ? ticket.title
      ? TERMINAL.titleFromTicket
      : ticket.key
    : cwd
      ? folderName(cwd)
      : TERMINAL.titlePlaceholder;

  return (
    <form
      ref={form}
      id={formId}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === 'github') void github.start();
        else if (opening) openHere();
        else if (noPlace) toPlace();
        else void submit();
      }}
    >
      {/* What Claude starts on comes first, with the focus. */}
      {mode !== 'github' && !opening && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
          <div className="relative">
            <Textarea
              ref={promptBox}
              id={ids.prompt}
              aria-label={TERMINAL.firstPrompt}
              rows={4}
              // Where the person goes on; a dialog opened on a ticket stays on it, where Enter starts.
              data-first-focus={onTicket ? undefined : ''}
              value={prompt}
              placeholder={TERMINAL.firstPromptPlaceholder}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                // Enter starts it, as it sends in the chat; Shift+Enter, and Enter on a phone's
                // keyboard, add a line. Enter that ends a composition is the composition's.
                const plain =
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !phone &&
                  !event.nativeEvent.isComposing;
                if (plain || modEnter(event.nativeEvent)) {
                  event.preventDefault();
                  enter();
                }
              }}
              className="max-h-[40dvh] min-h-26 resize-none rounded-(--card-radius) bg-(--group-card) py-2.5 pr-11 text-base md:text-base phone:min-h-28 dark:bg-(--group-card)"
            />
            <VoiceButton
              field={promptBox}
              text={prompt}
              className="absolute right-1.5 bottom-1.5 size-9"
            />
          </div>
          {promptIsTickets(following, ticketWords) && (
            // One quiet line: what the words do, and where they are set.
            <p className="px-(--group-pad) text-muted-foreground text-xs">
              {TERMINAL.ticketStarts}{' '}
              <Link
                to="/settings"
                search={{ q: TICKET_WORDS }}
                className="rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {TERMINAL.ticketStartsWhere}
              </Link>
              .
            </p>
          )}
        </div>
      )}

      {/* Where and how it starts, one group: a row for each, what a choice needs under its row.
          Opening the session already there takes only the project, where and the ticket: they
          chose it. */}
      <fieldset
        aria-label={TERMINAL.startFacts}
        data-start-facts=""
        className="grouped grouped-rows min-w-0"
      >
        <ProjectFact ids={projectIds} tab="new" known={known} choice={choice} onEnter={enter} />
        <ProjectSource ids={projectIds} tab="new" known={known} choice={choice} onEnter={enter} />
        {hasWhere &&
          (mode === 'project' && info.isPending ? (
            <RowWaits />
          ) : (
            <div className="min-w-0">
              <WhereFact
                controls={`${ids.where}-choices`}
                where={where}
                name={name}
                tree={allWorktrees.find((w) => w.tree.path === where?.worktree)?.tree ?? null}
                open={whereShown}
                onToggle={() => setWhereOpen(!whereShown)}
              />
            </div>
          ))}
        {hasWhere && whereShown && !(mode === 'project' && info.isPending) && (
          <fieldset
            id={`${ids.where}-choices`}
            aria-label={TERMINAL.where}
            className="min-w-0 p-(--group-pad)"
          >
            {mode === 'project' && info.error ? (
              <p role="alert" className="text-destructive text-sm">
                {info.error.message}
              </p>
            ) : mode === 'project' && project && !info.isPending && folders.length === 0 ? (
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
                namePlaceholder={TERMINAL.worktreeNamePlaceholder(
                  mode === 'project' ? keyPrefixOf(ticketList) : null,
                )}
                folderPath={mode === 'other' ? placeNow?.path : null}
                onEnter={enter}
                onWhere={(next) => {
                  setWhere(next);
                  setWhereBefore(undefined);
                  setMade(null);
                }}
                onName={setName}
                onBase={setBase}
                onInside={
                  mode === 'project' ? (folder) => otherFolder(`${shortPath(folder)}/`) : null
                }
              />
            )}
          </fieldset>
        )}
        {/* What the project's new worktrees need first: shown, and never run by Vitrine. */}
        {mode === 'project' && where?.kind === 'new' && info.data?.setup && (
          <div data-worktree-setup="" className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-xs">{WORKTREES.setupHint}</p>
              <code className="block truncate font-mono text-xs" title={info.data.setup}>
                {info.data.setup}
              </code>
            </div>
            <CopyButton
              text={info.data.setup}
              what="the setup command"
              label={WORKTREES.setupCopy}
              className="pointer-coarse:size-11"
            />
          </div>
        )}
        {mode !== 'github' && !opening && <TeamFact choice={team} />}
        {mode !== 'github' && !opening && <StartFacts state={startOptions} prompt={prompt} />}
        {mode !== 'github' && (
          <TicketField
            id={ids.ticket}
            autoFocus={onTicket}
            projectId={mode === 'project' ? projectId : null}
            sources={ticketSources}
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
        )}
      </fieldset>

      {mode !== 'github' && !opening && asksTrust && (
        <div className="grouped grouped-rows min-w-0">
          <Trust
            id={ids.trust}
            checked={trust}
            asks
            onChange={setTrust}
            className="p-(--group-pad)"
          />
        </div>
      )}
      {mode !== 'github' && !opening && (
        <div className="grid min-w-0 gap-3">
          {/* The title leads the rest of how it starts. */}
          <StartOptionsPart
            state={startOptions}
            refusal={refusal ?? folderWhy}
            startOpen={!!seed.title}
            filled={titleTyped?.trim() || null}
          >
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
            {!asksTrust && cwd && (
              <Trust id={ids.trust} checked={trust} asks={false} onChange={setTrust} />
            )}
          </StartOptionsPart>
          {/* Last: what a press fills in, not what there is to decide. */}
          {recent.length > 0 && (
            <div className="grid min-w-0 gap-1">
              <p
                aria-hidden="true"
                className="grouped-head font-semibold text-muted-foreground text-xs"
              >
                {TERMINAL.recentPrompts}
              </p>
              {/* The latest first prompts, one line each: a click takes one. A phone shows the latest
                alone until the rest are asked for. */}
              <ul aria-label={TERMINAL.recentPrompts} className="grouped grouped-rows min-w-0">
                {recentShown.map((text) => (
                  <li key={text} className="min-w-0">
                    <button
                      type="button"
                      title={text}
                      aria-label={TERMINAL.takePrompt(text)}
                      aria-pressed={prompt === text}
                      onClick={() => setPrompt(text)}
                      className="flex h-(--group-row-h) w-full min-w-0 items-center gap-2 px-(--group-pad) text-left text-sm outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-tint aria-pressed:text-tint-ink"
                    >
                      <History
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 truncate">{text.replace(/\s+/g, ' ')}</span>
                    </button>
                  </li>
                ))}
                {recentShown.length < recent.length && (
                  <li>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-(--group-row-h) w-full justify-start rounded-none px-(--group-pad) text-muted-foreground"
                      onClick={() => setEveryRecent(true)}
                    >
                      {TERMINAL.moreRecent(recent.length - 1)}
                    </Button>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}

      {error && !refusal && (
        <p
          role="alert"
          className="rounded-(--card-radius) bg-destructive/10 px-(--group-pad) py-2 text-destructive text-sm"
        >
          {error.message}
        </p>
      )}

      <Footer>
        {/* Why Start session is off: left of the buttons, over them where they are stacked. */}
        {noPlace && !opening && (
          <p
            id={ids.place}
            className="text-muted-foreground text-xs max-sm:w-full max-sm:text-center"
          >
            {TERMINAL.chooseFirst}
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          className="pointer-coarse:h-11"
          onClick={onCancel}
        >
          {TERMINAL.cancel}
        </Button>
        {mode === 'github' ? (
          // Enter clones; once cloned, the dialog goes on in the folder and starts the session.
          <Button
            type="submit"
            form={formId}
            disabled={!github.ready}
            className="pointer-coarse:h-11"
          >
            {github.cloning ? <Spinner /> : null}
            {github.cloning
              ? TERMINAL.cloning
              : github.clone.kind === 'failed'
                ? TERMINAL.retry
                : TERMINAL.clone}
            {!github.cloning && <CornerDownLeft aria-hidden="true" className="opacity-60" />}
          </Button>
        ) : opening ? (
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
            <Button
              ref={openButton}
              type="submit"
              form={formId}
              disabled={busy}
              data-first-focus=""
              className="pointer-coarse:h-11"
            >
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
            <Button
              type="submit"
              form={formId}
              disabled={!ready}
              aria-describedby={noPlace ? ids.place : undefined}
              className="pointer-coarse:h-11"
            >
              {busy ? <Spinner /> : null}
              {createWorktree.isPending
                ? TERMINAL.makingWorktree
                : create.isPending
                  ? TERMINAL.starting2
                  : TERMINAL.start}
              {!busy && <CornerDownLeft aria-hidden="true" className="opacity-60 phone:hidden" />}
            </Button>
          </>
        )}
      </Footer>
    </form>
  );
}

/** Where in the project, as a row: it shows and hides the choices under it. */
function WhereFact({
  controls,
  where,
  name,
  tree,
  open,
  onToggle,
}: {
  controls: string;
  where: WhereChoice | null;
  /** A new worktree's name. */
  name: string;
  /** The worktree chosen. */
  tree: HostedWorktree | null;
  open: boolean;
  onToggle: () => void;
}) {
  const kind = where?.kind ?? 'folder';
  const path = kind === 'folder' && where?.folder ? shortPath(where.folder) : null;
  const words =
    kind === 'worktree' && tree
      ? tree.name
      : [TERMINAL.whereKind[kind], kind === 'new' ? name : null].filter(Boolean).join(' ');
  const Icon = kind === 'folder' ? Folder : GitBranch;
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={TERMINAL.whereIs(path ? `${words} ${path}` : words)}
      title={path ?? undefined}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      data-where-fact=""
      className={ROW}
      onClick={onToggle}
    >
      <RowName>{TERMINAL.where}</RowName>
      <span className={ROW_VALUE}>
        <Icon aria-hidden="true" className="size-3.5" />
        {/* Open, its choices say the path under it. */}
        {path && !open ? (
          <PathText path={path} />
        ) : (
          <span className="min-w-0 truncate">{words}</span>
        )}
      </span>
      <ChevronRight
        aria-hidden="true"
        className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')}
      />
    </Button>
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
          // Each as wide as its words ask: of three equal ones the longest filled its own on a phone.
          className="segmented grid w-full auto-cols-auto grid-flow-col"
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
              className="h-8 px-2 text-sm pointer-coarse:h-11"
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
            <p className="min-w-0 break-words rounded-md bg-tint px-3 py-2 text-sm text-tint-ink">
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

/** Sessions listed at most before a search (it finds the rest), and each time more are asked for. */
const RESUMABLE = 100;
/** Sessions a search lists at first. */
const FOUND = 50;
/** How long typing rests before the server searches. */
const SEARCH_MS = 150;
/** A snippet's length at most on a phone: two lines of its list, beside where it was found. */
const SNIPPET_NARROW = 64;

function ResumeTab({
  seed,
  size,
  onStarted,
  onCancel,
  form,
  search: searchField,
  onDoes,
  known,
  choice,
}: FormProps & {
  form: RefObject<HTMLFormElement | null>;
  /** The search field, which the Resume tab hands the focus to. */
  search: RefObject<HTMLInputElement | null>;
  onDoes: (does: 'resume' | 'reopen') => void;
  known: ReturnType<typeof useProjects>;
  choice: ProjectChoice;
}) {
  const projectIds = useProjectIds();
  const ids = { title: useId(), trust: useId(), place: useId(), where: useId(), form: useId() };
  const now = useNow();
  const narrow = useIsMobile();
  const client = useQueryClient();
  const host = useQuery(boardQuery).data?.host ?? null;
  const hosted = useQuery(hostedSessionsQuery).data?.sessions ?? [];
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  // Every session of this machine's Claude Code, each offered or held back with why.
  const answer = useQuery(resumableQuery).data;
  const sessions = answer?.sessions ?? [];
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ResumeChoice | null>(
    seed.resume ? { id: seed.resume, query: '' } : null,
  );
  const [titleTyped, setTitle] = useState<string | null>(seed.resume ? (seed.title ?? null) : null);
  const [trustChosen, setTrust] = useState<boolean | null>(null);
  const [showHeld, setShowHeld] = useState(false);
  // A worktree gone: resume in a new worktree on the branch it had, rather than in the checkout.
  const [inNewWorktree, setInNewWorktree] = useState(false);
  // More rows asked for, for the words typed then.
  const [more, setMore] = useState<{ query: string; limit: number } | null>(null);
  // The server's last answer, which says how many it found outside the scope.
  const [lastAnswer, setLastAnswer] = useState<HostedResumableSearchResponse | null>(null);
  const create = useCreateHosted();
  const createWorktree = useCreateWorktree();
  const startOptions = useStartOptions();
  // Refused for what it runs in: said under that row, while the row shows.
  const refusal = startOptions.runsIn && !createWorktree.error ? kindRefusal(create.error) : null;

  const mode = modeOn('resume', choice.mode);
  const scope = resumeScope(
    mode,
    choice.projectId,
    mode === 'other' ? (choice.place.data?.path ?? null) : null,
  );
  // The server searches what the sessions said once typing rests; until it answers for the very
  // words typed, the rows' own words are searched.
  const searching = query.trim() !== '';
  const limit = more?.query === query ? more.limit : searching ? FOUND : RESUMABLE;
  const settled = useSettled(query, SEARCH_MS);
  const search = useQuery({
    ...resumableSearchQuery(
      settled,
      searchSize(limit, scope, lastAnswer?.query === settled ? lastAnswer : null),
    ),
    enabled: searching && settled.trim() !== '',
    placeholderData: keepPreviousData,
  });
  const found = search.data;
  useEffect(() => {
    if (found) setLastAnswer(found);
  }, [found]);
  const searched = searching && found?.query === query ? found : null;
  const view = resumeView(sessions, scope, query, limit, searched, RESUMABLE);
  // Once the list stands for the words typed, the one chosen stays chosen only while it has it.
  const keep = !chosen || !answer || (searching && !searched) || stillChosen(chosen, query, view);
  useEffect(() => {
    if (!keep) setChosen(null);
  }, [keep]);
  const chosenSession = (keep && sessions.find((s) => s.id === chosen?.id)) || null;
  const action = chosenSession ? resumeAction(chosenSession, inNewWorktree) : null;
  const reopens = action?.kind === 'open';
  useLayoutEffect(() => onDoes(reopens ? 'reopen' : 'resume'), [reopens, onDoes]);
  const cwd = action?.kind === 'resume' || action?.kind === 'reopen' ? action.cwd : null;
  const named = (s: HostedResumable) =>
    s.ticket ? ticketTitle(s.ticket, resumableTitle(s)) : resumableTitle(s);
  const title = titleTyped ?? (chosenSession ? named(chosenSession) : '');
  const trustDefault = trustByDefault(cwd, projects, host);
  const trust = trustChosen ?? trustDefault;
  const folderWhy = useFolderWhy(startOptions, cwd);
  const opens = action?.kind === 'open' ? hosted.find((h) => h.id === action.hostedId) : undefined;
  // Running in another terminal, asleep in Vitrine: its page, which shows its last screen.
  const asleep =
    chosenSession?.held === 'running' && chosenSession.hostedId
      ? hosted.find((h) => h.id === chosenSession.hostedId)
      : undefined;
  const busy = create.isPending || createWorktree.isPending;
  const ready = !busy && (!!cwd || !!opens);

  const choose = (id: string, typed: string) => {
    setChosen({ id, query: typed });
    setTitle(null);
    setInNewWorktree(false);
  };
  const submit = async () => {
    if (!ready || !chosenSession) return;
    if (opens) {
      onStarted(opens);
      return;
    }
    if (!cwd || !action) return;
    if (action.kind === 'reopen') {
      try {
        await createWorktree.mutateAsync({
          project: chosenSession.projectId ?? '',
          folder: action.folder,
          name: action.name,
          branch: action.branch,
        });
      } catch {
        return;
      }
      // Made: resuming again, should starting fail, goes on in it.
      setInNewWorktree(false);
    }
    create.mutate(
      {
        cwd,
        resume: chosenSession.id,
        title: title.trim() || null,
        trust,
        ...startOptions.request(),
        ...(size ? { cols: size.cols, rows: size.rows } : {}),
      },
      {
        onSuccess: onStarted,
        // Refused (it runs elsewhere since the list was read, say): the list says so again.
        onError: () => void client.invalidateQueries({ queryKey: resumableQuery.queryKey }),
      },
    );
  };

  const heldShown = showHeld ? view.heldSessions.slice(0, limit) : [];
  const listed = new Set(
    [...view.groups.flatMap((g) => g.sessions), ...view.elsewhere, ...heldShown].map((s) => s.id),
  );
  // Which project a row names: one of another project than the one chosen, or a folder's (every
  // project's are under their project's heading).
  const inOtherProject = (s: HostedResumable) =>
    scope.kind === 'folder' || (scope.kind === 'project' && s.projectId !== scope.id);
  const row = (s: HostedResumable) => {
    const place = s.worktree ?? folderName(s.cwd ?? s.gone ?? '');
    const why = view.found.get(s.id);
    // Cut shorter on a phone, at spaces, so two lines hold it whole.
    const said = why?.snippet
      ? fitSnippet(why.snippet, why.highlights, narrow ? SNIPPET_NARROW : why.snippet.length)
      : null;
    const isChosen = s.id === chosenSession?.id;
    return (
      <CommandItem
        key={s.id}
        value={s.id}
        data-chosen={isChosen ? '' : undefined}
        onSelect={() => {
          // Enter on the one chosen resumes it.
          if (isChosen) void submit();
          else choose(s.id, query);
        }}
        className={cn(
          LINE_GRID,
          'items-start gap-y-0 rounded-sm py-1 pointer-coarse:min-h-11 pointer-coarse:py-2',
        )}
      >
        <Line
          mark={
            isChosen ? (
              <Check
                aria-hidden="true"
                strokeWidth={2.25}
                // Over the stock item's size and ink for an icon.
                className="size-3.5! text-link!"
              />
            ) : (
              <StateShape
                shape={s.held === 'running' ? 'elsewhere' : 'asleep'}
                label={s.held ? TERMINAL.heldShort(s.held) : TERMINAL.sleeping}
              />
            )
          }
          wrap={narrow}
          facts={<time title={ago(s.lastAt || now, now)}>{shortAgo(s.lastAt || now, now)}</time>}
          // What tells two sessions of one ticket apart: where it worked, how long it ran.
          second={
            [
              inOtherProject(s) ? s.project : null,
              // Its project's own folder says nothing the project's name does not.
              place && (s.gone || place !== s.project)
                ? s.gone && s.resumeIn
                  ? TERMINAL.placeGone(place, folderName(s.resumeIn), s.resumeBranch ?? null)
                  : place
                : null,
              s.prompts !== null && s.prompts > 0 ? TERMINAL.prompts(s.prompts) : null,
              s.held ? TERMINAL.heldShort(s.held) : null,
            ]
              .filter(Boolean)
              .join(' · ') || null
          }
        >
          <span data-resume-title="" title={resumableTitle(s)}>
            {s.ticket && (
              <>
                <span className="font-mono text-muted-foreground text-xs">{s.ticket}</span>{' '}
              </>
            )}
            {resumableTitle(s)}
          </span>
        </Line>
        {/* Found by what it said rather than by its title: where, and the words in their place. */}
        {why && said && (
          <span className="col-start-2 col-end-4 line-clamp-2 min-w-0 text-muted-foreground text-xs">
            <span className="font-medium text-foreground">{TERMINAL.foundIn(why.source)}</span>{' '}
            <HitSnippet snippet={said.snippet} highlights={said.highlights} />
          </span>
        )}
      </CommandItem>
    );
  };

  // The one chosen, when its row is scrolled out of the list: said in a line under it.
  const list = useRef<HTMLDivElement>(null);
  const [chosenOut, setChosenOut] = useState(false);
  useEffect(() => {
    const box = list.current;
    const shown = box?.querySelector<HTMLElement>('[data-chosen]');
    if (!box || !shown) {
      setChosenOut(false);
      return;
    }
    const watch = new IntersectionObserver(
      ([entry]) => setChosenOut(entry ? !entry.isIntersecting : false),
      { root: box, threshold: 0.6 },
    );
    watch.observe(shown);
    return () => watch.disconnect();
  });

  // Where the one chosen resumes, and why there when its own folder is gone; or why not.
  const placeNote =
    chosenSession && action ? resumeNote(chosenSession, action, opens?.state ?? null) : null;
  const reopen = chosenSession?.gone ? (chosenSession.reopen ?? null) : null;
  const resumeBranch = chosenSession?.resumeBranch ?? null;

  return (
    <form
      ref={form}
      id={ids.form}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {/* Whose sessions are listed. */}
      <div className="grouped grouped-rows min-w-0">
        <ProjectFact
          ids={projectIds}
          tab="resume"
          known={known}
          choice={choice}
          onEnter={() => form.current?.requestSubmit()}
        />
        <ProjectSource
          ids={projectIds}
          tab="resume"
          known={known}
          choice={choice}
          onEnter={() => form.current?.requestSubmit()}
        />
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
        <Command
          loop
          shouldFilter={false}
          label={TERMINAL.resumeLabel}
          className="rounded-(--card-radius) border pointer-coarse:**:data-[slot=command-input-wrapper]:h-11"
        >
          <CommandInput
            ref={searchField}
            autoFocus={!!seed.resume}
            data-first-focus={seed.resume ? '' : undefined}
            spellCheck={false}
            className={SEARCH_FIELD}
            value={query}
            placeholder={TERMINAL.resumePlaceholder}
            aria-describedby={chosenSession ? ids.place : undefined}
            onValueChange={(next) => {
              setQuery(next);
              // An id pasted, whole or its start, chooses the one session it names, any project.
              const [only, ...others] = byId(sessions, next);
              if (only && others.length === 0) choose(only.id, next);
            }}
          />
          <CommandList
            ref={list}
            label={TERMINAL.resumeSuggestions}
            className="max-h-[min(18rem,40dvh)] overscroll-contain"
          >
            {!answer ? (
              <div className="grid gap-2 p-2">
                <Skeleton className="h-7 rounded-sm" />
                <Skeleton className="h-7 rounded-sm" />
              </div>
            ) : (
              <CommandEmpty>
                {scope.kind === 'folder' && !scope.path
                  ? TERMINAL.resumeNoFolder
                  : TERMINAL.resumeNone}
              </CommandEmpty>
            )}
            {chosenSession && !listed.has(chosenSession.id) && (
              <CommandGroup>{row(chosenSession)}</CommandGroup>
            )}
            {view.groups.map((group) => (
              <CommandGroup
                key={group.projectId ?? ''}
                heading={
                  scope.kind === 'all' ? (
                    // Its name, and how many it has for the search typed, listed or not.
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate">{group.project ?? TERMINAL.noProject}</span>{' '}
                      <span className="tabular-nums">{group.total}</span>
                    </span>
                  ) : undefined
                }
              >
                {group.sessions.map(row)}
              </CommandGroup>
            ))}
            {view.elsewhere.length > 0 && (
              <CommandGroup heading={TERMINAL.resumeOtherProjects}>
                {view.elsewhere.map(row)}
              </CommandGroup>
            )}
            {heldShown.length > 0 && (
              <CommandGroup heading={TERMINAL.resumeHeldHeading}>{heldShown.map(row)}</CommandGroup>
            )}
            {view.next > 0 && (
              <CommandItem
                value="show-more"
                onSelect={() => setMore({ query, limit: limit + RESUMABLE })}
                className="justify-center py-2 text-muted-foreground text-xs pointer-coarse:py-3"
              >
                {TERMINAL.resumeMore(view.next, view.more)}
              </CommandItem>
            )}
          </CommandList>
        </Command>
        {chosenSession && chosenOut && (
          <p className="break-words text-xs max-sm:line-clamp-2 sm:truncate">
            {TERMINAL.resumeChosen(named(chosenSession))}
          </p>
        )}
        {view.held.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
            <span>
              {searching
                ? TERMINAL.resumeHeldFound(view.held)
                : TERMINAL.resumeHeldListed(view.held)}
            </span>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs pointer-coarse:h-11"
              aria-expanded={showHeld}
              onClick={() => setShowHeld((shown) => !shown)}
            >
              {showHeld ? TERMINAL.hideHeld : TERMINAL.showHeld}
            </Button>
          </div>
        )}
        {placeNote && (
          <p id={ids.place} className="text-muted-foreground text-xs">
            {placeNote}
            {asleep && (
              <>
                {' '}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs pointer-coarse:h-11"
                  onClick={() => onStarted(asleep)}
                >
                  {TERMINAL.openLastScreen}
                </Button>
              </>
            )}
          </p>
        )}
      </div>
      {reopen && chosenSession?.resumeIn && (
        // Its worktree is gone, its branch is not: the checkout (as Claude Code would) or a new
        // worktree on that branch.
        <Field id={ids.where} label={TERMINAL.resumeWhere}>
          <ToggleGroup
            id={ids.where}
            type="single"
            size="sm"
            spacing={0.5}
            aria-label={TERMINAL.resumeWhere}
            value={inNewWorktree ? 'worktree' : 'checkout'}
            onValueChange={(next) => {
              if (next) setInNewWorktree(next === 'worktree');
            }}
            className="segmented grid w-full auto-cols-fr grid-flow-col"
          >
            {[
              {
                value: 'checkout',
                label: TERMINAL.resumeInCheckout(folderName(chosenSession.resumeIn), resumeBranch),
                place: folderName(chosenSession.resumeIn),
                branch: resumeBranch,
              },
              {
                value: 'worktree',
                label: TERMINAL.resumeInNewWorktree(reopen.name, reopen.branch),
                place: TERMINAL.newWorktreeNamed(reopen.name),
                branch: reopen.branch,
              },
            ].map((option) => (
              <ToggleGroupItem
                key={option.value}
                value={option.value}
                aria-label={option.label}
                title={option.label}
                onFocus={() => setInNewWorktree(option.value === 'worktree')}
                className="h-auto min-h-8 min-w-0 px-3 py-1 text-sm pointer-coarse:min-h-11"
              >
                {/* Where, then on which branch: a branch name too long is cut, never wrapped. */}
                <span className="grid min-w-0 text-center leading-tight">
                  <span className="truncate">{option.place}</span>
                  {option.branch && (
                    <span className="truncate text-xs opacity-70">
                      {TERMINAL.onBranch(option.branch)}
                    </span>
                  )}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      )}
      {cwd && (
        <>
          <div className="grouped grouped-rows min-w-0">
            <div className="flex min-w-0 items-center gap-3 px-(--group-pad) py-1.5">
              <Label htmlFor={ids.title} className="shrink-0 font-normal text-sm">
                {TERMINAL.title}
              </Label>
              <Input
                id={ids.title}
                autoComplete="off"
                value={title}
                placeholder={folderName(cwd)}
                onChange={(event) => setTitle(event.target.value)}
                className={cn(TEXT_FIELD, 'min-w-0 flex-1')}
              />
            </div>
            <StartFacts state={startOptions} />
          </div>
          {!trustDefault && (
            <div className="grouped grouped-rows min-w-0">
              <Trust
                id={ids.trust}
                checked={trust}
                asks
                onChange={setTrust}
                className="p-(--group-pad)"
              />
            </div>
          )}
          <StartOptionsPart state={startOptions} refusal={refusal ?? folderWhy}>
            {trustDefault && (
              <Trust id={ids.trust} checked={trust} asks={false} onChange={setTrust} />
            )}
          </StartOptionsPart>
        </>
      )}
      {(createWorktree.error ?? create.error) && !refusal && (
        <p
          role="alert"
          className="rounded-(--card-radius) bg-destructive/10 px-(--group-pad) py-2 text-destructive text-sm"
        >
          {(createWorktree.error ?? create.error)?.message}
        </p>
      )}
      <Footer>
        <Button
          type="button"
          variant="secondary"
          className="pointer-coarse:h-11"
          onClick={onCancel}
        >
          {TERMINAL.cancel}
        </Button>
        <Button type="submit" form={ids.form} disabled={!ready} className="pointer-coarse:h-11">
          {busy ? <Spinner /> : null}
          {createWorktree.isPending
            ? TERMINAL.makingWorktree
            : create.isPending
              ? TERMINAL.starting2
              : opens
                ? TERMINAL.openIt
                : TERMINAL.resume}
          {!busy && <CornerDownLeft aria-hidden="true" className="opacity-60" />}
        </Button>
      </Footer>
    </form>
  );
}

// ----------------------------------------------------------- the parts

function Trust({
  id,
  checked,
  asks,
  onChange,
  className,
}: {
  id: string;
  checked: boolean;
  /** No known project holds the folder: asked in the waiting ink; left unticked, Claude Code asks. */
  asks: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}) {
  const hint = asks && !checked;
  // What it answers, on demand: a click (or a tap) on the sign beside it.
  const row = (
    <div className="flex items-center gap-3">
      <Checkbox
        id={id}
        checked={checked}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onCheckedChange={(next) => onChange(next === true)}
        // 44 px to a finger: the box stays 16 px, what takes the touch grows around it.
        className="relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5"
      />
      <div className="flex min-w-0 items-center gap-1">
        <Label htmlFor={id} className={cn('font-medium', asks && 'text-waiting-ink')}>
          {TERMINAL.trust}
        </Label>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={TERMINAL.trustAbout}
              className="text-muted-foreground pointer-coarse:size-11"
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
  // What happens else, under it: its words start under the label's.
  return (
    <div className={cn('grid gap-1', className)}>
      {row}
      {hint && (
        <p id={`${id}-hint`} className="pl-7 text-muted-foreground text-xs">
          {TERMINAL.trustUnticked}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------- comboboxes

const FACT_ICON = 'size-3.5 shrink-0 text-muted-foreground';

function ProjectCombo({
  id,
  projects,
  host,
  value,
  mode,
  cloned,
  onPick,
  onOther,
  onGitHub,
  onAll,
  onEnter,
  pathField,
  githubField,
}: {
  id: string;
  projects: ProjectSummary[];
  host: string | null;
  value: ProjectSummary | null;
  mode: Mode;
  /** The repository just cloned into the folder chosen, named in its place. */
  cloned: Cloned | null;
  onPick: (project: ProjectSummary) => void;
  /** Another folder: with the path typed in the search, or null to type it in its field. */
  onOther: (path: string | null) => void;
  /** From GitHub… (the New tab); null where it is not offered. */
  onGitHub: (() => void) | null;
  /** All projects (the Resume tab); null where it is not offered. */
  onAll: (() => void) | null;
  onEnter: () => void;
  /** The path field's id: choosing Another folder moves the focus there. */
  pathField: string;
  /** The repository field's id: choosing From GitHub moves the focus there (once it shows). */
  githubField: string;
}) {
  const pathOf = (p: ProjectSummary) => projectFolders(p, host)[0] ?? '';
  const other = mode === 'other';
  return (
    <Combo
      id={id}
      fact
      label={TERMINAL.project}
      display={
        mode === 'github' ? (
          <>
            <CloudDownload aria-hidden="true" className={FACT_ICON} />
            {TERMINAL.fromGitHubLabel}
          </>
        ) : other && cloned ? (
          <>
            <CloudDownload aria-hidden="true" className={FACT_ICON} />
            <span title={shortPath(cloned.path)} className="min-w-0 truncate">
              {cloned.name}
            </span>
          </>
        ) : other ? (
          <>
            <FolderPlus aria-hidden="true" className={FACT_ICON} />
            {TERMINAL.anotherFolderLabel}
          </>
        ) : mode === 'all' ? (
          <>
            <Layers aria-hidden="true" className={FACT_ICON} />
            {TERMINAL.allProjects}
          </>
        ) : value ? (
          <span title={shortPath(pathOf(value))} className="min-w-0 truncate">
            {value.name}
          </span>
        ) : null
      }
      placeholder={TERMINAL.chooseProject}
      search={TERMINAL.findProject}
      selected={
        mode === 'github'
          ? 'from-github'
          : other
            ? 'another-folder'
            : mode === 'all'
              ? 'all-projects'
              : value
                ? `project:${value.id}`
                : undefined
      }
      onEnter={onEnter}
    >
      {(query, close) => {
        const { rows, none } = projectChoices({
          query,
          projects,
          textsOf: (p) => [p.name, shortPath(pathOf(p)), p.repoPath],
          all: onAll ? `${TERMINAL.allProjects} every project` : null,
          other: `${TERMINAL.anotherFolder} other path`,
          github: onGitHub ? `${TERMINAL.fromGitHub} clone repository repo` : null,
        });
        const toPath = () => close(() => document.getElementById(pathField)?.focus());
        return (
          <>
            {none && (
              <p role="presentation" className="px-3 pt-3 pb-1 text-muted-foreground text-sm">
                {TERMINAL.noProjectMatch}
              </p>
            )}
            <CommandGroup>
              {rows.map((row) => {
                if (row.kind === 'use-folder') {
                  return (
                    <CommandItem
                      key="use-folder"
                      value="use-folder"
                      onSelect={() => {
                        onOther(row.path);
                        toPath();
                      }}
                      className="gap-2.5 pointer-coarse:py-3"
                    >
                      <Chosen on={false} />
                      <Folder aria-hidden="true" />
                      <span title={row.path} className="min-w-0 truncate">
                        {TERMINAL.folderTyped(row.path)}
                      </span>
                    </CommandItem>
                  );
                }
                if (row.kind === 'all') {
                  return (
                    <CommandItem
                      key="all-projects"
                      value="all-projects"
                      onSelect={() => {
                        onAll?.();
                        close();
                      }}
                      className="gap-2.5 pointer-coarse:py-3"
                    >
                      <Chosen on={mode === 'all'} />
                      <Layers aria-hidden="true" /> {TERMINAL.allProjects}
                    </CommandItem>
                  );
                }
                if (row.kind === 'other') {
                  return (
                    <CommandItem
                      key="another-folder"
                      value="another-folder"
                      onSelect={() => {
                        onOther(null);
                        toPath();
                      }}
                      className="gap-2.5 pointer-coarse:py-3"
                    >
                      <Chosen on={other} />
                      <FolderPlus aria-hidden="true" /> {TERMINAL.anotherFolder}
                    </CommandItem>
                  );
                }
                if (row.kind === 'github') {
                  return (
                    <CommandItem
                      key="from-github"
                      value="from-github"
                      onSelect={() => {
                        onGitHub?.();
                        close(() => document.getElementById(githubField)?.focus());
                      }}
                      className="gap-2.5 pointer-coarse:py-3"
                    >
                      <Chosen on={mode === 'github'} />
                      <CloudDownload aria-hidden="true" /> {TERMINAL.fromGitHub}
                    </CommandItem>
                  );
                }
                const p = row.project;
                return (
                  <CommandItem
                    key={p.id}
                    value={`project:${p.id}`}
                    onSelect={() => {
                      onPick(p);
                      close();
                    }}
                    className="gap-2.5 pointer-coarse:py-3"
                  >
                    <Chosen on={mode === 'project' && value?.id === p.id} />
                    <IconMark icon={p.icon} label={p.name} seed={p.name} size="xs" />
                    <span className="max-w-[60%] shrink-0 truncate font-medium">{p.name}</span>
                    <span className="ml-auto min-w-0 truncate text-muted-foreground text-xs">
                      {shortPath(pathOf(p))}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </>
        );
      }}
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
        <span className="shrink-0 rounded-sm bg-tint px-1.5 font-medium text-tint-ink text-xs">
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
  const choose = useRef<HTMLButtonElement>(null);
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
      next instanceof Node &&
      (next === input.current || next === choose.current || !!list.current?.contains(next));
    if (!stays) setLeft(true);
  };
  // As if the path had been typed; none chosen changes nothing.
  const fromDialog = async () => {
    const path = await chooseFolder(window);
    if (path === null) return;
    setLeft(false);
    onChange(path);
    input.current?.focus();
  };

  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="sr-only">
        {TERMINAL.folder}
      </Label>
      <div className="flex min-w-0 items-center gap-2">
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
        {desktopBridge(window) && (
          <Button ref={choose} type="button" variant="outline" onClick={fromDialog}>
            {TERMINAL.chooseInDialog}
          </Button>
        )}
      </div>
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
          className="grid max-h-48 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto overscroll-contain rounded-md bg-fill p-1"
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
                className="flex w-full min-w-0 items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:py-3"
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
