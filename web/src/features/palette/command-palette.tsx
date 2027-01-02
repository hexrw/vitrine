import type { HostedSession, SearchHit, Theme } from '@shared/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCommandState } from 'cmdk';
import {
  ArrowDownToLine,
  BellPlus,
  BellRing,
  Bookmark,
  BookOpen,
  Bot,
  Brain,
  Cable,
  CalendarDays,
  ChartColumn,
  ChevronsUp,
  ChevronsUpDown,
  CircleDot,
  CloudDownload,
  Coffee,
  Columns3,
  Database,
  FileText,
  FolderKanban,
  GitBranch,
  Grid3x3,
  HardDrive,
  History,
  Inbox,
  Keyboard,
  KeyRound,
  Laptop,
  Layers,
  LayoutGrid,
  Library,
  Lightbulb,
  List,
  ListChecks,
  ListOrdered,
  ListPlus,
  Lock,
  type LucideIcon,
  Mail,
  MessageCircle,
  MessageCircleQuestion,
  MessageSquare,
  Mic,
  Monitor,
  Moon,
  MoonStar,
  MousePointerClick,
  Network,
  OctagonAlert,
  PanelLeft,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  Smartphone,
  SquareTerminal,
  Sun,
  Tags,
  Ticket,
  TimerReset,
  Trash2,
  Upload,
  Users,
  Vault,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { herdrStatusQuery, hostedSessionsQuery } from '@/api/hosted';
import { useWakeUpAction } from '@/api/lifecycle';
import { searchQuery } from '@/api/page-queries';
import { boardQuery, projectsQuery, settingsQuery } from '@/api/queries';
import { lockVault } from '@/api/vault';
import { IconMark } from '@/components/icon-mark';
import { StatusDot } from '@/components/status-dot';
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
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSidebar } from '@/components/ui/sidebar';
import { useBoxActions } from '@/features/conversation/box-actions';
import { toastFailure } from '@/features/errors/toast-failure';
import { usePauseAll } from '@/features/long/use-pause';
import { askScreens, askTidy } from '@/features/map/map-ask';
import { isPairedDevice } from '@/features/remote/caller';
import { useSpeak } from '@/features/voice/voice-boxes';
import { useMarks } from '@/hooks/use-marks';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useSaveSetting } from '@/hooks/use-save-setting';
import { useKeyboardInset, useVisibleHeight } from '@/hooks/use-visible-page';
import { type BoardEntry, filterSessions, toEntries } from '@/lib/board';
import { COMPOSIO_PALETTE } from '@/lib/composio';
import { COMPOSIO_CONNECT_PALETTE } from '@/lib/composio-apps';
import { CONNECTIONS_PALETTE } from '@/lib/connections';
import {
  ASK_HELPER,
  CHECK_IN_FAILED,
  CHECK_IN_NOW,
  COLUMN,
  EMPTY,
  EVERYTHING,
  GROUP_BY,
  GROUP_LABEL,
  IMPROVE_ACTIONS,
  IMPROVEMENTS_PAGE,
  INBOX_PAGE,
  LAYOUT_LABEL,
  MAP_PAGE,
  MAP_SCREENS,
  MAP_TIDY,
  MASTER,
  MASTER_EARLIER,
  MASTER_MEMORY,
  NEEDS_YOU,
  PALETTE_NAME,
  SESSIONS_PAGE,
  SKILLS_PAGE,
  SWITCHER,
  TODO_PAGE,
} from '@/lib/glossary';
import { REFUSED } from '@/lib/glossary-blocked';
import { COMPUTERS_PALETTE } from '@/lib/glossary-computers';
import { SESSION_DAEMON_PALETTE } from '@/lib/glossary-daemon';
import { PAGE_ACTION } from '@/lib/glossary-menus';
import { MODE } from '@/lib/glossary-mode';
import { PANEL } from '@/lib/glossary-panel';
import {
  AGENDA_PAGE,
  CALENDAR_PAGE,
  REMIND_ME,
  REMINDER_PALETTE_WORDS,
} from '@/lib/glossary-reminders';
import { REMOTE_PALETTE } from '@/lib/glossary-remote';
import { ROUTINES } from '@/lib/glossary-routines';
import { KEEP_MAC_AWAKE_PALETTE, NOTIFICATIONS_PALETTE } from '@/lib/glossary-settings';
import { TEAM } from '@/lib/glossary-team';
import { AFTER_SLEEP, LONG, LONG_PALETTE_WORDS, TERMINAL, WAKE_UP } from '@/lib/glossary-terminal';
import { TICKET_BOARD } from '@/lib/glossary-ticket-board';
import {
  ADD_MAILBOX,
  EXPORT_VAULT,
  IMPORT_ENTRIES,
  LOCK_VAULT,
  NEW_ENTRY,
  NEW_RECOVERY_KEY,
  VAULT,
  VAULT_PAGE,
  VAULT_PALETTE_WORDS,
} from '@/lib/glossary-vault';
import { VOICE } from '@/lib/glossary-voice';
import { WORKTREES } from '@/lib/glossary-worktrees';
import { hitKind, hitTarget } from '@/lib/hits';
import { hostedLook, hostedTitle, rowTitle, shortPath } from '@/lib/hosted';
import { hitMark, type MarkOf, projectMark } from '@/lib/icons';
import type { ShortcutId } from '@/lib/keymap';
import { keyShows, paletteShows } from '@/lib/modes';
import { displayTitle, lastActive } from '@/lib/names';
import {
  FOUND_ASKED,
  firstActions,
  foundLines,
  PALETTE,
  PHONE_TOP,
  paletteLine,
  phoneResults,
  RECENT,
  type SessionLine,
  sessionLines,
  sessionsOf,
  TITLED_BY_SESSION,
} from '@/lib/palette';
import { handFocus } from '@/lib/return-focus';
import { keyHint } from '@/lib/row-menu';
import type { BoardSearch } from '@/lib/search';
import { rowFailed } from '@/lib/session-row';
import { sessionMark } from '@/lib/session-tint';
import { findShortcuts } from '@/lib/shortcuts';
import { canWrite, inOrder, teamMark } from '@/lib/team';
import { activeAtOf, nextNeedingYou, shortAgo, sortSessions, stateOf } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { nextWakeUp } from '@/lib/wake-ups';
import { entryTitle, sessionsLabel } from '../board/entry-title';
import { lastBoardSearch } from '../board/last-search';
import { setHelperOpen } from '../helper/helper-store';
import { openRemind } from '../reminders/remind-store';
import { HitSnippet } from '../search/hit-snippet';
import { useCarryOnAction } from '../session/use-carry-on';
import { setShortcutsOpen } from '../shortcuts/help-store';
import { Keys, onMac } from '../shortcuts/keys-view';
import { PICK_GROUND } from '../switcher/pick-ground';
import { PICK_CARDS, PICK_ROW, PickIcon, PickTitle, pickCard } from '../switcher/picks';
import { setSwitcherOpen } from '../switcher/switcher-store';
import { askTeam } from '../team/team-store';
import { CardFace, cardTint } from '../terminal/session-card';
import { StateMark } from '../terminal/state-mark';
import { usePageActions } from './page-actions';
import { useSavedLines } from './saved-lines';

/** The palette's closing, after which it has handed the focus back (as in routes/root.tsx). */
const PALETTE_CLOSED_MS = 350;

/** Sessions and tickets listed at most. */
const LIMIT = 40;

interface Action {
  id: string;
  label: string;
  /** Extra words it is found by. */
  words?: string;
  /** Its icon; a project's or a team's entry shows its mark. */
  icon: LucideIcon | MarkOf;
  /** The key, as the key map has it; null when it has none. */
  hint?: string | null;
  run: () => void;
}

/** An action's icon, or the mark of the project or the team an entry names. */
function ActionIcon({ icon: Icon }: { icon: Action['icon'] }) {
  return 'seed' in Icon ? <IconMark {...Icon} size="xs" /> : <Icon aria-hidden="true" />;
}

const found = (action: Action, query: string, labelOnly = false) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${action.label} ${labelOnly ? '' : (action.words ?? '')}`.toLowerCase();
  return words.every((w) => text.includes(w));
};

/** Actions shown for a query when only their extra words match it. */
const ACTIONS = 10;

/** A card with no colour laid on it. */
const UNTINTED = { '--session-tint': 'var(--session-card)' } as CSSProperties;

const label = (entry: BoardEntry) => {
  const title = entryTitle(entry);
  return title.ticket ? `${title.ticket} ${title.name}` : title.name;
};

/** Where a session's or a ticket's line leads, for a new tab. */
const hrefOf = (entry: BoardEntry) =>
  entry.kind === 'ticket'
    ? `/t/${encodeURIComponent(entry.ticket)}`
    : `/s/${encodeURIComponent(entry.session.id)}`;

/** What Enter and ⌘Enter do on the line highlighted, and the way to every key. */
function Foot({ mac }: { mac: boolean }) {
  const line = paletteLine(useCommandState((state) => state.value) ?? '');
  const none = useCommandState((state) => state.filtered.count) === 0;
  return (
    <p
      data-palette-foot=""
      className="flex h-9 items-center gap-4 border-t px-4 text-muted-foreground text-xs max-sm:hidden"
    >
      {!none && (
        <span className="flex items-center gap-1.5">
          <Keys keys={['Enter']} mac={mac} /> {PALETTE.enter[line]}
        </span>
      )}
      {!none && line === 'opens' && (
        <span className="flex items-center gap-1.5">
          <Keys keys={['Mod+Enter']} mac={mac} /> {PALETTE.newTab}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1.5">
        <Keys keys={['?']} mac={mac} /> {PALETTE.allKeys}
      </span>
    </p>
  );
}

/** The results. On a phone they end above the on-screen keyboard, whatever stands in them. */
function Results({ phone, children }: { phone: boolean; children: ReactNode }) {
  const visible = useVisibleHeight();
  const covered = useKeyboardInset();
  return (
    <CommandList
      style={phone ? { maxHeight: phoneResults(visible, covered > 0) } : undefined}
      className="max-h-[min(28rem,60dvh)] overscroll-contain p-1"
    >
      {children}
    </CommandList>
  );
}

/**
 * Jump to any session, ticket, page or project, or run an action, by typing part of its name. With
 * nothing typed: what needs you, the sessions used last, then what the page behind offers and the
 * main pages. Typing puts the pages and actions before the sessions, then what is found in
 * everything and the keys. A session is listed once (lib/palette.ts). On a phone the box stands at
 * the top, and no key is named.
 */
export default function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  // Every opening starts empty, however it was opened (⌘K, the sidebar, the shortcuts overlay).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery('');
  }
  const { data } = useQuery(boardQuery);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const now = useNow();
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  const marks = useMarks();
  const sidebar = useSidebar();
  const saveSetting = useSaveSetting();
  const appSettings = useQuery(settingsQuery).data?.settings;
  const modes = useMode();
  const phone = usePhoneLayout();
  const helperOn = appSettings?.helper !== false;
  const masterOn = appSettings?.master !== false;
  // Sessions may be off on this server: the palette then simply has none.
  const pauseAll = usePauseAll();
  const hosted = useQuery({ ...hostedSessionsQuery, retry: false }).data;
  const hostedList = hosted?.sessions ?? [];
  // herdr's import, only where herdr is on the machine (its row in Settings opens it).
  const herdr = useQuery({ ...herdrStatusQuery, retry: false }).data?.installed === true;

  // Everything Vitrine keeps, searched a moment after typing stops; a newer query cancels the last.
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setTyped(query.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [query]);
  const searching = typed.length >= 2 && query.trim().length >= 2;
  const finding = useQuery({
    ...searchQuery(typed, null, FOUND_ASKED),
    enabled: searching,
    placeholderData: keepPreviousData,
  });
  const cardsById = new Map((data?.sessions ?? []).map((c) => [c.id, c]));

  // The board's own search decides what matches and in what order; cmdk only moves the selection.
  const sessions = filterSessions(data?.sessions ?? [], {
    query,
    project: null,
    evidenceOnly: false,
    showHidden: true,
    unreadOnly: false,
  });
  const tickets = toEntries(sessions, 'tickets').filter((e) => e.kind === 'ticket');
  const singles = toEntries(sessions, 'sessions');
  const asked = query.trim();
  // Each session once: its card in the Sessions list, else the board's entry (lib/palette.ts).
  const lines = sessionLines([...tickets, ...singles], hostedList, query).slice(0, LIMIT);
  const waiting = lines.filter((l) => l.needs);
  // With nothing typed only the last few, so that what the page offers stays in reach under them.
  const others = lines.filter((l) => !l.needs);
  const rest = asked ? others : others.slice(0, RECENT);
  const hits = searching ? foundLines(finding.data?.hits ?? [], sessionsOf(lines)) : [];
  // What was typed last has no answer of its own yet: nothing is said to be missing until it has.
  const looking =
    asked.length >= 2 && (typed !== asked || finding.isPending || finding.isPlaceholderData);
  // Shortcuts whose description matches, after the sessions: "zoom", "frame", "hide".
  // Only the keys that answer in this mode (lib/modes.ts); none on a phone, which has no keys.
  const keys =
    !phone && asked.length >= 2
      ? findShortcuts(query)
          .filter(({ group, shortcut }) => keyShows(shortcut.id, group.scope, modes.ctx))
          .slice(0, 8)
      : [];
  const mac = onMac();
  // What the page offers for what it shows (the open session): its menu's entries, by the same
  // names and keys; a few with nothing typed, every one whose name has the words once typed.
  const page = usePageActions();
  // The chat's prompt box on screen: Set aside this prompt, Prepared prompts, Saved prompts.
  const box = useBoxActions();
  // A box on screen with a microphone button.
  const speak = useSpeak();
  const runBox = (run: () => void) => () => {
    ranPageAction.current = true;
    onOpenChange(false);
    run();
  };
  // The owner's saved actions, in the desktop app: its own group, as data.
  const saved = useSavedLines(query);
  const pageWords = query.toLowerCase().split(/\s+/).filter(Boolean);
  const pageShown = !page
    ? []
    : pageWords.length === 0
      ? page.actions.slice(0, 6)
      : page.actions.filter((a) => pageWords.every((w) => a.label.toLowerCase().includes(w)));
  // A page action that handed the focus on (a dialog, a field) keeps it there as the palette goes.
  const ranPageAction = useRef(false);
  const content = useRef<HTMLDivElement>(null);

  const showShortcuts = () => {
    onOpenChange(false);
    setShortcutsOpen(true);
  };

  const then = (run: () => void) => () => {
    onOpenChange(false);
    run();
  };
  const carryOn = useCarryOnAction();
  const wakeUp = useWakeUpAction();
  // What had the focus before the palette opened: the New session dialog gives it back there.
  const before = useRef<Element | null>(null);
  const toNewSession = (search: { new: true; project?: string; from?: 'github' }) =>
    then(() => {
      handFocus(before.current);
      void navigate({ to: '/sessions/{-$id}', params: { id: undefined }, search });
    });
  const theme = (value: Theme) => then(() => saveSetting({ theme: value }));
  // A page's key, as the key map has it: the palette never says another key than the overlay.
  const hintOf = (id: ShortcutId) => (phone ? null : keyHint({ shortcut: id }, mac));
  const asking = nextNeedingYou(sortSessions(hostedList, 'attention'), null);
  // What the mode shows (lib/modes.ts): the list below is every entry, each answered there.
  const actions: Action[] = [
    {
      id: 'board',
      label: EVERYTHING,
      words: 'board history cards evidence produced all sessions',
      icon: LayoutGrid,
      hint: hintOf('goBoard'),
      run: then(() => void navigate({ to: '/everything', search: {} })),
    },
    ...(
      [
        [
          'board-layout',
          `Layout: ${LAYOUT_LABEL.board}`,
          'board view sections',
          LayoutGrid,
          { layout: 'board' },
        ],
        [
          'columns-layout',
          `Layout: ${LAYOUT_LABEL.columns}`,
          'board view status',
          Columns3,
          { layout: 'columns' },
        ],
        [
          'list-layout',
          `Layout: ${LAYOUT_LABEL.list}`,
          'board view table rows',
          List,
          { layout: 'list' },
        ],
        [
          'tickets-group',
          `${GROUP_BY}: ${GROUP_LABEL.tickets}`,
          'board cards',
          Tags,
          { group: 'tickets' },
        ],
        [
          'sessions-group',
          `${GROUP_BY}: ${GROUP_LABEL.sessions}`,
          'board cards',
          Tags,
          { group: 'sessions' },
        ],
      ] as const
    ).map(
      ([id, label, words, icon, view]): Action => ({
        id,
        label,
        words,
        icon,
        run: then(
          () =>
            void navigate({
              to: '/everything',
              search: { ...lastBoardSearch(), ...view } satisfies BoardSearch,
            }),
        ),
      }),
    ),
    {
      id: 'terminals',
      label: SESSIONS_PAGE,
      words: 'terminals running live claude code herdr hosted console shell',
      icon: SquareTerminal,
      hint: hintOf('goTerminals'),
      run: then(() => void navigate({ to: '/sessions/{-$id}', params: { id: undefined } })),
    },
    {
      id: 'new-session',
      label: TERMINAL.newSession,
      words: 'start claude code terminal folder resume worktree ticket',
      icon: Plus,
      run: toNewSession({ new: true }),
    },
    ...(asking
      ? [
          {
            id: 'next-needs',
            label: TERMINAL.nextNeeds,
            words: 'waiting asks asking now question permission trust answer',
            icon: MessageCircleQuestion,
            hint: hintOf('nextNeeds'),
            run: then(() => void navigate({ to: '/sessions/{-$id}', params: { id: asking.id } })),
          },
        ]
      : []),
    ...(herdr
      ? [
          {
            id: 'herdr-import',
            label: TERMINAL.importHerdr,
            words: 'herdr bring over panes sessions terminal',
            icon: ArrowDownToLine,
            run: then(
              () =>
                void navigate({ to: '/settings', search: { q: 'herdr', open: 'herdr' as const } }),
            ),
          },
        ]
      : []),
    {
      id: 'new-session-github',
      label: TERMINAL.newFromGitHub,
      words: 'clone repository repo git start claude code terminal',
      icon: CloudDownload,
      run: toNewSession({ new: true, from: 'github' }),
    },
    {
      id: 'inbox',
      label: INBOX_PAGE,
      words: 'notifications alerts warnings news messages bell',
      icon: Inbox,
      hint: hintOf('goInbox'),
      run: then(() => void navigate({ to: '/inbox' })),
    },
    {
      id: 'unread',
      label: 'Unread sessions',
      words: 'new',
      icon: CircleDot,
      hint: hintOf('goUnread'),
      run: then(() => void navigate({ to: '/everything', search: { unread: true } })),
    },
    {
      id: 'search',
      label: PALETTE.searchAll,
      words: 'find full text reports prompts notes',
      icon: Search,
      hint: hintOf('search'),
      run: then(() => void navigate({ to: '/search', search: asked ? { q: asked } : {} })),
    },
    {
      id: 'blocked',
      label: REFUSED.palette,
      words: REFUSED.paletteWords,
      icon: OctagonAlert,
      run: then(() => void navigate({ to: '/blocked' })),
    },
    {
      id: 'days',
      label: 'Day by day',
      words: 'today yesterday timeline calendar',
      icon: CalendarDays,
      hint: hintOf('goDays'),
      run: then(() => void navigate({ to: '/days' })),
    },
    {
      id: 'projects',
      label: 'Projects',
      words: 'repositories repos',
      icon: FolderKanban,
      hint: hintOf('goProjects'),
      run: then(() => void navigate({ to: '/projects' })),
    },
    {
      id: 'usage',
      label: 'Usage',
      words: 'tokens time turns models cost',
      icon: ChartColumn,
      hint: hintOf('goUsage'),
      run: then(() => void navigate({ to: '/usage' })),
    },
    {
      id: 'limits',
      label: 'Plan limits',
      words:
        'limits subscriptions accounts claude usage left spent reset 5-hour five hour weekly window quota',
      icon: ChartColumn,
      run: then(() => void navigate({ to: '/usage/limits' })),
    },
    {
      id: 'data',
      label: 'Data',
      words: 'database tables rows sql query browser',
      icon: Database,
      hint: hintOf('goData'),
      run: then(() => void navigate({ to: '/data' })),
    },
    {
      id: 'storage',
      label: 'Storage and backup',
      words:
        'disk space size cleanup retention download archive restore machine load strained critical cpu memory busy slow',
      icon: HardDrive,
      hint: hintOf('goStorage'),
      run: then(() => void navigate({ to: '/storage' })),
    },
    {
      id: 'worktrees',
      label: WORKTREES.palette,
      words: 'branches folders remove clean up merged disk space',
      icon: GitBranch,
      run: then(() => void navigate({ to: '/storage', hash: 'worktrees' })),
    },
    {
      id: 'guide',
      label: COLUMN.guide,
      words: 'help manual how to documentation docs instructions',
      icon: BookOpen,
      run: then(() => void navigate({ to: '/guide' })),
    },
    {
      id: 'settings',
      label: 'Settings',
      words: 'preferences density theme',
      icon: Settings,
      hint: hintOf('goSettings'),
      run: then(() => void navigate({ to: '/settings' })),
    },
    {
      id: 'notifications',
      label: NOTIFICATIONS_PALETTE.label,
      words: NOTIFICATIONS_PALETTE.words,
      icon: BellRing,
      run: then(
        () => void navigate({ to: '/settings', search: { q: NOTIFICATIONS_PALETTE.find } }),
      ),
    },
    ...Object.values(CONNECTIONS_PALETTE).map((entry) => ({
      id: entry.id,
      label: entry.label,
      words: entry.words,
      icon: entry === CONNECTIONS_PALETTE.add ? Plus : Cable,
      run: then(() => void navigate({ to: '/settings', search: entry.search })),
    })),
    // Settings' Remote access, and Pair a device there (docs/remote.md); a device sees This device.
    ...Object.values(REMOTE_PALETTE).map((entry) => ({
      id: entry.id,
      label: entry.label,
      words: entry.words,
      icon: Smartphone,
      run: then(() => void navigate({ to: '/settings', search: entry.search })),
    })),
    {
      id: KEEP_MAC_AWAKE_PALETTE.id,
      label: KEEP_MAC_AWAKE_PALETTE.label,
      words: KEEP_MAC_AWAKE_PALETTE.words,
      icon: Coffee,
      run: then(() => void navigate({ to: '/settings', search: KEEP_MAC_AWAKE_PALETTE.search })),
    },
    {
      id: SESSION_DAEMON_PALETTE.id,
      label: SESSION_DAEMON_PALETTE.label,
      words: SESSION_DAEMON_PALETTE.words,
      icon: RefreshCw,
      run: then(() => void navigate({ to: '/settings', search: SESSION_DAEMON_PALETTE.search })),
    },
    // Settings' Computers, and the two halves of linking there (docs/computers.md), which a paired
    // device cannot do.
    ...Object.values(COMPUTERS_PALETTE)
      .filter((entry) => entry === COMPUTERS_PALETTE.open || !isPairedDevice())
      .map((entry) => ({
        id: entry.id,
        label: entry.label,
        words: entry.words,
        icon: Laptop,
        run: then(() => void navigate({ to: '/settings', search: entry.search })),
      })),
    {
      id: COMPOSIO_PALETTE.id,
      label: COMPOSIO_PALETTE.label,
      words: COMPOSIO_PALETTE.words,
      icon: Cable,
      run: then(() => void navigate({ to: '/settings', search: COMPOSIO_PALETTE.search })),
    },
    // Composio's Connect an app: its dialog opens under the key (docs/composio.md, "Apps").
    ...(appSettings?.composio === true
      ? [
          {
            id: COMPOSIO_CONNECT_PALETTE.id,
            label: COMPOSIO_CONNECT_PALETTE.label,
            words: COMPOSIO_CONNECT_PALETTE.words,
            icon: Plus,
            run: then(
              () => void navigate({ to: '/settings', search: COMPOSIO_CONNECT_PALETTE.search }),
            ),
          },
        ]
      : []),
    ...(!masterOn
      ? []
      : [
          {
            id: 'master',
            label: MASTER,
            words:
              'master agent chat every session manage start wake stop sleep archive rename send',
            icon: Bot,
            hint: hintOf('goMaster'),
            run: then(() => void navigate({ to: '/master' })),
          },
          {
            id: 'master-memory',
            label: MASTER_MEMORY,
            words: 'master memory remember forget preferences decisions rules notes pin export',
            icon: Brain,
            run: then(() => void navigate({ to: '/master/memory' })),
          },
          {
            id: 'master-earlier',
            label: MASTER_EARLIER,
            words: 'master earlier old past previous conversations history continue resume deleted',
            icon: History,
            run: then(() => void navigate({ to: '/master/earlier' })),
          },
          {
            // The master's one-off check-in (docs/master.md, "Check-ins"); its calls load on use.
            id: 'master-check-in',
            label: CHECK_IN_NOW,
            words: 'master check-in check in now what changed waiting finished stuck summary',
            icon: Bot,
            run: then(
              () =>
                void import('@/api/master')
                  .then(({ masterCheckIn }) => masterCheckIn())
                  .then(
                    () => void navigate({ to: '/master' }),
                    (error: unknown) => toastFailure(CHECK_IN_FAILED, error),
                  ),
            ),
          },
        ]),
    ...(!helperOn
      ? []
      : [
          {
            id: 'helper',
            label: ASK_HELPER,
            words: 'assistant chat claude ask question find change settings help',
            icon: MessageCircle,
            hint: hintOf('helper'),
            run: then(() => setHelperOpen(true)),
          },
        ]),
    {
      id: 'remind',
      label: REMIND_ME,
      words: REMINDER_PALETTE_WORDS.remindMe,
      icon: BellPlus,
      run: then(() => openRemind()),
    },
    {
      id: 'calendar',
      label: CALENDAR_PAGE,
      words: REMINDER_PALETTE_WORDS.calendar,
      icon: CalendarDays,
      hint: hintOf('goCalendar'),
      run: then(() => void navigate({ to: '/calendar' })),
    },
    {
      id: 'map',
      label: MAP_PAGE,
      words: 'all sessions overview diagram zoom canvas',
      icon: Network,
      hint: hintOf('goMap'),
      run: then(() => void navigate({ to: '/map' })),
    },
    {
      id: 'map-screens',
      label: MAP_SCREENS,
      words: 'map grid overview windows previews tiles wall at a glance every session',
      icon: Grid3x3,
      hint: null,
      run: then(() => {
        askScreens();
        void navigate({ to: '/map' });
      }),
    },
    {
      id: 'map-tidy',
      label: MAP_TIDY,
      words: 'map arrange layout lay out sort regions',
      icon: Network,
      hint: null,
      run: then(() => {
        askTidy();
        void navigate({ to: '/map' });
      }),
    },
    {
      id: 'routines',
      label: ROUTINES.page,
      words: ROUTINES.pageWords,
      icon: Repeat,
      hint: hintOf('goRoutines'),
      run: then(() => void navigate({ to: '/routines' })),
    },
    {
      id: 'new-routine',
      label: ROUTINES.newRoutine,
      words: ROUTINES.newRoutineWords,
      icon: Repeat,
      run: then(() => void navigate({ to: '/routines', search: { new: true } })),
    },
    {
      id: 'agenda',
      label: AGENDA_PAGE,
      words: REMINDER_PALETTE_WORDS.agenda,
      icon: CalendarDays,
      run: then(() => void navigate({ to: '/calendar', search: { view: 'agenda' } })),
    },
    // No page while the improvements setting is off (docs/improvements.md).
    ...(appSettings?.improvements === false
      ? []
      : [
          {
            id: 'improvements',
            label: IMPROVEMENTS_PAGE,
            words: 'suggestions suggest improve instructions rules skills review withdraw',
            icon: Lightbulb,
            hint: hintOf('goImprovements'),
            run: then(() => void navigate({ to: '/improvements' })),
          },
          // The reviewer's two actions, by the page's button names: each opens its confirm there.
          ...(appSettings?.improveReviewer === true
            ? [
                {
                  id: 'improve-review-now',
                  label: IMPROVE_ACTIONS.reviewNow,
                  words: IMPROVE_ACTIONS.reviewNowWords,
                  icon: Lightbulb,
                  run: then(
                    () =>
                      void navigate({
                        to: '/improvements',
                        search: { view: 'reviewer', ask: 'review' },
                      }),
                  ),
                },
              ]
            : []),
          // The prompt audit, on the same view.
          ...(appSettings?.promptAudit === false
            ? []
            : [
                {
                  id: 'improve-audit-now',
                  label: IMPROVE_ACTIONS.auditNow,
                  words: IMPROVE_ACTIONS.auditNowWords,
                  icon: Lightbulb,
                  run: then(
                    () =>
                      void navigate({
                        to: '/improvements',
                        search: { view: 'reviewer', ask: 'audit' },
                      }),
                  ),
                },
              ]),
          {
            id: 'improve-approve-rest',
            label: IMPROVE_ACTIONS.approveRest,
            words: IMPROVE_ACTIONS.approveRestWords,
            icon: Lightbulb,
            run: then(
              () =>
                void navigate({ to: '/improvements', search: { view: 'batches', ask: 'rest' } }),
            ),
          },
          // Applying: opens the first batch's confirmation, which lists each file to be written.
          ...(appSettings?.improveApply === true
            ? [
                {
                  id: 'improve-apply-all',
                  label: IMPROVE_ACTIONS.applyAll,
                  words: IMPROVE_ACTIONS.applyAllWords,
                  icon: Lightbulb,
                  run: then(
                    () =>
                      void navigate({
                        to: '/improvements',
                        search: { view: 'batches', ask: 'apply' },
                      }),
                  ),
                },
              ]
            : []),
          // Pruning: opens the Rules view with Prune now's confirm (refused there with why).
          ...(appSettings?.improvePrune === true
            ? [
                {
                  id: 'improve-prune-now',
                  label: IMPROVE_ACTIONS.pruneNow,
                  words: IMPROVE_ACTIONS.pruneNowWords,
                  icon: Lightbulb,
                  run: then(
                    () =>
                      void navigate({
                        to: '/improvements',
                        search: { view: 'rules', ask: 'prune' },
                      }),
                  ),
                },
              ]
            : []),
        ]),
    // The vault's page says how to turn it on; locking and adding need the setting on.
    {
      id: 'vault',
      label: VAULT_PAGE,
      words: VAULT_PALETTE_WORDS.page,
      icon: Vault,
      hint: hintOf('goVault'),
      run: then(() => void navigate({ to: '/vault' })),
    },
    ...(hostedList.some((s) => s.long)
      ? [
          {
            id: 'long-pause-all',
            label: pauseAll.paused ? LONG.goOnAll : LONG.pauseAll,
            words: LONG_PALETTE_WORDS,
            icon: pauseAll.paused ? Play : Pause,
            run: then(() => pauseAll.set(!pauseAll.paused)),
          },
        ]
      : []),
    ...(appSettings?.vault === true
      ? [
          {
            id: 'vault-lock',
            label: LOCK_VAULT,
            words: VAULT_PALETTE_WORDS.lock,
            icon: Lock,
            run: then(
              () =>
                void lockVault(queryClient).then(
                  () => toast.success(VAULT.toast.locked),
                  (error: unknown) => toastFailure(VAULT.failed.lock, error),
                ),
            ),
          },
          {
            id: 'vault-new-entry',
            label: NEW_ENTRY,
            words: VAULT_PALETTE_WORDS.newEntry,
            icon: Vault,
            run: then(() => void navigate({ to: '/vault', search: { new: true } })),
          },
          {
            id: 'vault-new-mailbox',
            label: ADD_MAILBOX,
            words: VAULT_PALETTE_WORDS.newMailbox,
            icon: Mail,
            run: then(() => void navigate({ to: '/vault', search: { open: 'mailbox' } })),
          },
          {
            id: 'vault-import',
            label: IMPORT_ENTRIES,
            words: VAULT_PALETTE_WORDS.import,
            icon: Upload,
            run: then(() => void navigate({ to: '/vault', search: { open: 'import' } })),
          },
          {
            id: 'vault-export',
            label: EXPORT_VAULT,
            words: VAULT_PALETTE_WORDS.export,
            icon: ArrowDownToLine,
            run: then(() => void navigate({ to: '/vault', search: { open: 'export' } })),
          },
          {
            id: 'vault-recovery-key',
            label: NEW_RECOVERY_KEY,
            words: VAULT_PALETTE_WORDS.recoveryKey,
            icon: KeyRound,
            run: then(() => void navigate({ to: '/vault', search: { open: 'recovery' } })),
          },
        ]
      : []),
    // The chat's prompt box on screen (features/conversation/box-actions.ts): its own functions.
    ...(box?.sendNow
      ? [
          {
            id: 'prompt-send-now',
            label: box.sendNow.label,
            words: box.sendNow.words,
            icon: ChevronsUp,
            run: runBox(box.sendNow.run),
          },
        ]
      : []),
    ...(box?.setAside
      ? [
          {
            id: 'prompt-set-aside',
            label: box.setAside.label,
            words: box.setAside.words,
            icon: ListPlus,
            hint: hintOf('terminals.setAside'),
            run: runBox(box.setAside.run),
          },
        ]
      : []),
    ...(box?.prepared
      ? [
          {
            id: 'prompt-prepared',
            label: box.prepared.label,
            words: box.prepared.words,
            icon: ListOrdered,
            run: runBox(box.prepared.run),
          },
        ]
      : []),
    ...(box?.saved
      ? [
          {
            id: 'prompt-saved',
            label: box.saved.label,
            words: box.saved.words,
            icon: Bookmark,
            hint: hintOf('terminals.savedPrompts'),
            run: runBox(box.saved.run),
          },
        ]
      : []),
    ...(speak
      ? [
          {
            id: 'prompt-speak',
            label: VOICE.speak,
            words: 'voice dictate dictation microphone talk say prompt chat box',
            icon: Mic,
            hint: hintOf('speak'),
            // Once the palette has let the focus go, so the box keeps it.
            run: runBox(() => window.setTimeout(speak, 0)),
          },
        ]
      : []),
    {
      id: 'todo',
      label: TODO_PAGE,
      words: 'action items tasks questions inbox drafts comments messages',
      icon: ListChecks,
      hint: hintOf('goTodo'),
      run: then(() => void navigate({ to: '/todo' })),
    },
    // A phone has To do for it.
    ...(modes.phone
      ? []
      : [
          {
            id: 'panel',
            label: PANEL.title,
            words: 'waiting asking permission question plan allow answer one by one queue',
            icon: MessageCircleQuestion,
            run: then(() => void navigate({ to: '/panel' })),
          },
        ]),
    {
      id: 'skills',
      label: SKILLS_PAGE,
      words: 'skill commands slash plugins instructions SKILL.md',
      icon: Library,
      hint: hintOf('goSkills'),
      run: then(() => void navigate({ to: '/skills/{-$id}', params: { id: undefined } })),
    },
    {
      id: 'trash',
      label: 'Trash',
      words: 'removed deleted restore',
      icon: Trash2,
      hint: hintOf('goTrash'),
      run: then(() => void navigate({ to: '/trash' })),
    },
    {
      id: 'sidebar',
      label: sidebar.open ? 'Hide the sidebar' : 'Show the sidebar',
      words: 'toggle panel',
      icon: PanelLeft,
      run: then(sidebar.toggleSidebar),
    },
    {
      // The header's session switcher; opened once the palette has handed the focus back, or that
      // focus would close it at once.
      id: 'switcher',
      label: SWITCHER.name,
      words: 'sessions jump go to open find',
      icon: ChevronsUpDown,
      hint: hintOf('switcher'),
      run: then(() => window.setTimeout(() => setSwitcherOpen(true), PALETTE_CLOSED_MS)),
    },
    {
      id: 'light',
      label: 'Use the light theme',
      words: 'appearance',
      icon: Sun,
      run: theme('light'),
    },
    {
      id: 'dark',
      label: 'Use the dark theme',
      words: 'appearance night',
      icon: Moon,
      run: theme('dark'),
    },
    {
      id: 'system',
      label: 'Follow the system theme',
      words: 'appearance auto',
      icon: Monitor,
      run: theme('system'),
    },
    // The switch between the modes; a phone is always simple and has none.
    ...(modes.phone
      ? []
      : [
          {
            id: 'mode',
            label: modes.mode === 'advanced' ? MODE.turnOff : MODE.turnOn,
            words: MODE.words,
            icon: Layers,
            run: then(() => modes.turn(modes.mode !== 'advanced')),
          },
        ]),
    ...(phone
      ? []
      : [
          {
            id: 'keys',
            label: PALETTE.keys,
            words: 'keys help',
            icon: Keyboard,
            hint: hintOf('help'),
            run: showShortcuts,
          },
        ]),
    ...projects.map((p) => ({
      id: `project:${p.id}`,
      label: `Project ${p.name}`,
      words: p.repoPath ?? '',
      icon: projectMark(p),
      run: then(() => void navigate({ to: '/p/$id', params: { id: p.id } })),
    })),
    ...projects.map((p) => ({
      id: `tickets:${p.id}`,
      label: TICKET_BOARD.of(p.name),
      words: p.repoPath ?? '',
      icon: projectMark(p),
      run: then(() => void navigate({ to: '/p/$id/tickets', params: { id: p.id } })),
    })),
    // A session in each project that has a folder on this machine.
    ...projects
      .filter((p) => p.roots.some((r) => !r.worktree && (!data?.host || r.host === data.host)))
      .map((p) => ({
        id: `new-in:${p.id}`,
        label: TERMINAL.newIn(p.name),
        words: `start claude code terminal worktree ${p.repoPath ?? ''}`,
        icon: Plus,
        run: toNewSession({ new: true, project: p.id }),
      })),
    // The teams, while they are on (docs/teams.md).
    ...(hosted?.teams
      ? [
          {
            id: 'new-team',
            label: TEAM.newTeam,
            words: TEAM.newWords,
            icon: Users,
            run: then(() => askTeam({ kind: 'new', sessions: [] }, before.current)),
          },
          ...inOrder(hosted.teams).map((t) => ({
            id: `team:${t.id}`,
            label: TEAM.palette(t.name),
            words: `${TEAM.paletteWords} ${t.goal ?? ''}`,
            icon: teamMark(t),
            run: then(() => void navigate({ to: '/team/$id', params: { id: t.id } })),
          })),
          ...inOrder(hosted.teams)
            .filter(canWrite)
            .map((t) => ({
              id: `message-team:${t.id}`,
              label: TEAM.paletteMessage(t.name),
              words: `${TEAM.messageWords} ${t.goal ?? ''}`,
              icon: MessageSquare,
              run: then(() => askTeam({ kind: 'message', team: t.id, to: 'all' }, before.current)),
            })),
        ]
      : []),
    // Carry on after the Mac slept: each session with a held carry-on (docs/scheduling.md).
    ...hostedList.flatMap((h) => {
      const held = h.carryOn?.state === 'held' ? h.carryOn.id : null;
      if (!held) return [];
      return [
        {
          id: `carry-on:${h.id}`,
          label: AFTER_SLEEP.palette(hostedTitle(h)),
          words: `${AFTER_SLEEP.paletteWords} ${h.cwd}`,
          icon: MoonStar,
          run: then(() => carryOn.run(held)),
        },
      ];
    }),
    // After a plan limit: each session Vitrine is to carry on, now rather than at the reset.
    ...hostedList.flatMap((h) => {
      const next = nextWakeUp(h);
      if (!next?.limit) return [];
      return [
        {
          id: `carry-on:limit:${h.id}`,
          label: WAKE_UP.limit.palette(hostedTitle(h)),
          words: `${WAKE_UP.limit.paletteWords} ${h.cwd}`,
          icon: TimerReset,
          run: then(() =>
            wakeUp.mutate(
              { id: next.id, action: 'now' },
              {
                onSuccess: () => toast.success(WAKE_UP.limit.carriedOn),
                onError: (e) => toast.error(WAKE_UP.failed, { description: e.message }),
              },
            ),
          ),
        },
      ];
    }),
  ].filter((a) => paletteShows(a.id, modes.ctx));
  // With nothing typed, the main pages; typing finds actions and projects too: every one whose
  // label has the words (a project's name finds both of its entries), then a few found by their
  // extra words.
  const byLabel = asked ? actions.filter((a) => found(a, query, true)) : [];
  const shownActions = asked
    ? [
        ...byLabel,
        ...actions
          .filter((a) => !byLabel.includes(a) && found(a, query))
          .slice(0, Math.max(0, ACTIONS - byLabel.length)),
      ]
    : firstActions(actions);
  const nothing =
    asked !== '' &&
    lines.length + hits.length + shownActions.length + pageShown.length === 0 &&
    saved.lines.length + keys.length === 0;
  // The way to the Search page, under what is found; alone it says that nothing matches as well.
  const searchLine =
    (searching && (finding.data !== undefined || finding.isError)) || (nothing && !looking);

  /** The address openHit goes to, for a new tab. */
  const hitHref = (hit: SearchHit): string | undefined => {
    const target = hitTarget(hit);
    if (!target) return undefined;
    const page = target.kind === 'workItem' ? 'w' : 's';
    const hash = target.kind !== 'workItem' && target.hash ? `#${target.hash}` : '';
    return `/${page}/${encodeURIComponent(target.id)}${hash}`;
  };

  const openHit = (hit: SearchHit) => {
    const target = hitTarget(hit);
    onOpenChange(false);
    if (!target) return;
    if (target.kind === 'workItem') void navigate({ to: '/w/$id', params: { id: target.id } });
    else
      void navigate({
        to: '/s/$id',
        params: { id: target.id },
        hash: target.hash ?? undefined,
      });
  };

  const go = (entry: BoardEntry) => {
    onOpenChange(false);
    if (entry.kind === 'ticket')
      void navigate({ to: '/t/$ticket', params: { ticket: entry.ticket } });
    else void navigate({ to: '/s/$id', params: { id: entry.session.id } });
  };

  /** A session of the Sessions list, as its card there; it opens there. */
  const listItem = (h: HostedSession) => {
    const { ticket, name } = rowTitle(h);
    const mark = sessionMark(h, name);
    const look = hostedLook(h);
    return (
      <CommandItem
        key={h.id}
        value={`hosted:${h.id}`}
        onSelect={then(() => void navigate({ to: '/sessions/{-$id}', params: { id: h.id } }))}
        data-pick=""
        data-href={`/sessions/${encodeURIComponent(h.id)}`}
        data-needs={look.needsYou}
        data-long={Boolean(h.long)}
        style={cardTint(mark)}
        className={pickCard()}
      >
        <CardFace
          mark={mark}
          state={<StateMark state={stateOf(h)} failed={rowFailed(h, now)} label={look.label} />}
          age={<time>{shortAgo(activeAtOf(h), now)}</time>}
        >
          <PickTitle ticket={ticket} long={h.long} place={h.project?.name ?? shortPath(h.cwd)}>
            {name}
            <span className="sr-only">, {look.label}</span>
          </PickTitle>
        </CardFace>
      </CommandItem>
    );
  };

  const boardItem = (entry: BoardEntry) => {
    const own =
      entry.kind === 'session'
        ? { mark: marks.card(entry.session), ...displayTitle(entry.session) }
        : null;
    return (
      <CommandItem
        key={entry.key}
        value={entry.key}
        data-pick=""
        data-href={hrefOf(entry)}
        data-needs={entry.status === 'waiting'}
        data-long={entry.kind === 'session' && entry.session.long === true}
        onSelect={() => go(entry)}
        style={own ? cardTint(own.mark) : UNTINTED}
        className={pickCard()}
      >
        <CardFace
          mark={own?.mark ?? { icon: null, label: label(entry), seed: entry.key }}
          // A ticket has no colour of its own.
          picked={
            !own && <Ticket aria-hidden="true" className="size-(--session-icon) text-mark-quiet" />
          }
          state={<StatusDot status={entry.status} />}
          age={<time>{shortAgo(entry.lastActive, now)}</time>}
        >
          <PickTitle
            ticket={own?.ticket}
            long={entry.kind === 'session' ? entry.session.long : null}
            place={
              entry.kind === 'ticket' ? sessionsLabel(entry.sessions.length) : (entry.project ?? '')
            }
          >
            {own?.name ?? label(entry)}
          </PickTitle>
        </CardFace>
      </CommandItem>
    );
  };

  const item = (line: SessionLine) =>
    line.from === 'list' ? listItem(line.session) : boardItem(line.entry);

  const withTickets = rest.some((l) => l.from === 'board' && l.entry.kind === 'ticket');
  const sessionsGroup = rest.length > 0 && (
    <CommandGroup
      heading={asked ? PALETTE.sessions(withTickets) : PALETTE.recent}
      className={PICK_CARDS}
    >
      {rest.map(item)}
    </CommandGroup>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {saved.dialog}
      <DialogContent
        ref={content}
        showCloseButton={false}
        onOpenAutoFocus={() => {
          before.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (!ranPageAction.current) {
            // It has no trigger to give the focus to: back to what had it, such as the terminal.
            const from = before.current;
            const now = document.activeElement;
            const free = !now || now === document.body || content.current?.contains(now);
            if (free && from instanceof HTMLElement && from.isConnected) from.focus();
            return;
          }
          ranPageAction.current = false;
          const active = document.activeElement;
          if (active && active !== document.body && !content.current?.contains(active)) {
            event.preventDefault();
          }
        }}
        style={phone ? { top: PHONE_TOP } : undefined}
        className={cn(
          'top-[18%] translate-y-0 gap-0 max-sm:max-w-[calc(100%-1rem)] sm:max-w-[40rem]',
          PICK_GROUND,
        )}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{PALETTE_NAME}</DialogTitle>
          <DialogDescription>
            Type to narrow the list and search everything Vitrine keeps; arrows move, Enter opens.
          </DialogDescription>
        </DialogHeader>
        <Command
          loop
          shouldFilter={false}
          className="bg-transparent **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:px-4"
          onKeyDownCapture={(event) => {
            // ⌘Enter (Ctrl+Enter): a line with an address opens in a new tab, as such a click does.
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
            const line = event.currentTarget.querySelector<HTMLElement>(
              '[cmdk-item][data-selected="true"][data-href]',
            );
            if (!line?.dataset.href) return;
            event.preventDefault();
            event.stopPropagation();
            window.open(line.dataset.href, '_blank', 'noopener');
            onOpenChange(false);
          }}
        >
          <CommandInput
            aria-label={PALETTE.field}
            placeholder={phone ? PALETTE.askPhone : PALETTE.ask}
            value={query}
            onValueChange={setQuery}
            className="text-base"
          />
          <Results phone={phone}>
            {!data ? (
              <p className="px-3 py-6 text-center text-muted-foreground">{PALETTE.loading}</p>
            ) : (
              // What matches nothing says so in its one line, below; this stands until it is known.
              <CommandEmpty className="py-6 text-center text-muted-foreground text-sm">
                {PALETTE.looking}
              </CommandEmpty>
            )}
            {waiting.length > 0 && (
              <CommandGroup heading={NEEDS_YOU} className={PICK_CARDS}>
                {waiting.map(item)}
              </CommandGroup>
            )}
            {!asked && sessionsGroup}
            {page && pageShown.length > 0 && (
              <CommandGroup heading={PALETTE.onPage(page.title)}>
                {pageShown.map((action) => (
                  <CommandItem
                    key={`page:${action.id}`}
                    value={`page:${action.id}`}
                    disabled={action.disabled !== null}
                    onSelect={() => {
                      ranPageAction.current = true;
                      onOpenChange(false);
                      action.run();
                    }}
                    className={PICK_ROW}
                  >
                    <PickIcon>
                      <MousePointerClick aria-hidden="true" />
                    </PickIcon>
                    <span className="min-w-0 flex-1 truncate">
                      {action.label}
                      {action.checked !== undefined && (
                        <span className="text-muted-foreground">
                          {' '}
                          · {action.checked ? PAGE_ACTION.on : PAGE_ACTION.off}
                        </span>
                      )}
                      {(action.disabled || action.note) && (
                        <span className="text-muted-foreground">
                          {' '}
                          · {action.disabled ?? action.note}
                        </span>
                      )}
                    </span>
                    {!phone && action.hint && <span className="fact shrink-0">{action.hint}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {shownActions.length > 0 && (
              <CommandGroup heading={PALETTE.pages}>
                {shownActions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={`action:${action.id}`}
                    onSelect={action.run}
                    className={PICK_ROW}
                  >
                    <PickIcon>
                      <ActionIcon icon={action.icon} />
                    </PickIcon>
                    <span className="min-w-0 flex-1 truncate">{action.label}</span>
                    {action.hint && <span className="fact shrink-0">{action.hint}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {saved.lines.length > 0 && (
              <CommandGroup heading={PALETTE.saved}>
                {saved.lines.map((line) => (
                  <CommandItem
                    key={line.id}
                    value={`action:${line.id}`}
                    onSelect={runBox(line.run)}
                    className={PICK_ROW}
                  >
                    <PickIcon>
                      <Play aria-hidden="true" />
                    </PickIcon>
                    <span className="min-w-0 flex-1 truncate">{line.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {asked && sessionsGroup}
            {searchLine && (
              <CommandGroup
                heading={hits.length > 0 ? PALETTE.found : undefined}
                className={PICK_CARDS}
              >
                {hits.map((hit, i) => {
                  // A hit that is a session shows its mark, as the board draws it.
                  const card = hit.sessionId ? cardsById.get(hit.sessionId) : undefined;
                  const mark = hitMark(hit, card && marks.card(card));
                  const said = hit.snippet && !hit.inTitle && (
                    <HitSnippet snippet={hit.snippet} highlights={hit.highlights} />
                  );
                  // Without an excerpt the second line says whose it is, where the title does not.
                  const under =
                    said || (card && !TITLED_BY_SESSION.has(hit.kind) && displayTitle(card).name);
                  if (mark)
                    return (
                      <CommandItem
                        // biome-ignore lint/suspicious/noArrayIndexKey: hits of one query keep their order
                        key={`hit:${i}`}
                        value={`hit:${i}:${hit.kind}:${hit.sessionId}:${hit.itemId}:${hit.recordId}`}
                        data-pick=""
                        data-href={hitHref(hit)}
                        onSelect={() => openHit(hit)}
                        style={cardTint(mark)}
                        className={pickCard(!!said)}
                      >
                        <CardFace
                          mark={mark}
                          state={card && <StatusDot status={card.status} />}
                          age={card && <time>{shortAgo(lastActive(card), now)}</time>}
                          second={said || undefined}
                        >
                          <PickTitle place={hitKind(hit)}>{hit.title ?? 'Untitled'}</PickTitle>
                        </CardFace>
                      </CommandItem>
                    );
                  return (
                    <CommandItem
                      // biome-ignore lint/suspicious/noArrayIndexKey: hits of one query keep their order
                      key={`hit:${i}`}
                      value={`hit:${i}:${hit.kind}:${hit.sessionId}:${hit.itemId}:${hit.recordId}`}
                      data-href={hitHref(hit)}
                      onSelect={() => openHit(hit)}
                      className="grid min-h-9 content-center gap-0 rounded-sm px-(--session-pad) py-2 data-[selected=true]:bg-fill-strong pointer-coarse:min-h-11 phone:min-h-(--group-row-h)"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <PickIcon>
                          <FileText aria-hidden="true" />
                        </PickIcon>
                        <span className="min-w-0 flex-1 truncate">{hit.title ?? 'Untitled'}</span>
                        <span className="shrink-0 text-muted-foreground text-xs">
                          {hitKind(hit)}
                        </span>
                      </span>
                      {under && (
                        <span className="truncate pl-[calc(var(--session-icon)+0.5rem)] text-muted-foreground text-xs">
                          {under}
                        </span>
                      )}
                    </CommandItem>
                  );
                })}
                <CommandItem
                  value="search:all"
                  onSelect={then(() => void navigate({ to: '/search', search: { q: asked } }))}
                  className={PICK_ROW}
                >
                  <PickIcon>
                    <Search aria-hidden="true" />
                  </PickIcon>
                  {nothing && !looking && !finding.isError ? (
                    <span data-palette-nothing="" className="flex min-w-0 flex-1 gap-1">
                      <span className="min-w-0 truncate text-muted-foreground">
                        {EMPTY.search(asked)}
                      </span>{' '}
                      <span className="shrink-0">{PALETTE.searchAll}</span>
                    </span>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{PALETTE.search(asked)}</span>
                  )}
                </CommandItem>
              </CommandGroup>
            )}
            {keys.length > 0 && (
              <CommandGroup heading={PALETTE.keys}>
                {keys.map(({ group, shortcut }) => (
                  <CommandItem
                    key={`${group.scope}:${shortcut.id}`}
                    value={`keys:${group.scope}:${shortcut.id}`}
                    onSelect={showShortcuts}
                    className={PICK_ROW}
                  >
                    <PickIcon>
                      <Keyboard aria-hidden="true" />
                    </PickIcon>
                    <span className="min-w-0 flex-1 truncate">
                      {shortcut.label}
                      <span className="text-muted-foreground"> · {group.title}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Keys keys={shortcut.keys} mac={mac} />
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </Results>
          {!phone && <Foot mac={mac} />}
        </Command>
      </DialogContent>
    </Dialog>
  );
}
