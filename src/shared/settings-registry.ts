// Every setting the owner can change: its key, type, default, allowed values, label and one-line
// description, in the group the Settings page shows it in. The server checks every write against
// it (src/core/settings.ts), `vitrine settings --json` prints it, and the Settings page draws its
// rows from it, so a new setting is added here once. The labels and descriptions are the
// settings' words on every screen (the glossary rule): the page takes them from here.
import { CHECK_IN_TIME, CHECK_IN_TIMES_MAX } from './check-ins.ts';
import { type DesktopProgram, EDITORS, FIRST_FOUND, TERMINALS } from './desktop-programs.ts';
import { INBOX_KINDS, MUTED_BY_DEFAULT, OWNER_KINDS, QUIET_BY_DEFAULT } from './inbox-kinds.ts';
import { SIDEBAR_ITEMS } from './sidebar-items.ts';
import {
  ADD_DIRS_OPTION,
  BACKINGS,
  type ChoiceStartOption,
  CLAUDE_DEFAULT,
  EFFORT_OPTION,
  FOLDER_PATTERN,
  PERMISSION_OPTION,
} from './start-options.ts';
import { TICKET_START_TEMPLATE } from './ticket-start.ts';
import type {
  AppSettings,
  SettingDefinition,
  SettingGroup,
  SettingOption,
  SettingOwner,
} from './types.ts';

/** A language tag: en, en-US, zh-Hant-TW. */
export const LANGUAGE_PATTERN = '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$';

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'mode',
    label: 'Mode',
    description:
      'How much of Vitrine shows: Sessions, To do, the Inbox and the basics, or every page with Advanced mode.',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'How Vitrine looks in every browser.',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    description: 'The terminals of the Sessions page. Changes reach open terminals at once.',
  },
  {
    id: 'layout',
    label: 'Layout',
    description: 'Where Vitrine opens and what the sidebar lists.',
  },
  {
    id: 'board',
    label: 'Everything',
    description:
      'What Everything, the full history of what sessions produced, shows when it opens.',
  },
  {
    id: 'sessions',
    label: 'Sessions',
    description: 'The Sessions list and the sessions Vitrine runs.',
  },
  {
    id: 'retention',
    label: 'Retention',
    description: 'How long removed items and open action items wait before they go.',
  },
  {
    id: 'helper',
    label: 'Helper',
    description:
      'The small Claude conversation that finds sessions, opens pages and changes these settings for you.',
  },
  {
    id: 'master',
    label: 'Master',
    description:
      'One chat that knows every session and manages them: it starts, wakes, stops, puts to sleep, archives and renames sessions, at once when you picked the session with @ and asked, otherwise as a card you press.',
  },
  {
    id: 'inbox',
    label: 'Inbox',
    description: 'What happened and is worth knowing: which kinds come in, how long they stay.',
  },
  {
    id: 'compaction',
    label: 'Compaction',
    description:
      'Claude compacts a long session itself, at a good moment and after writing a handoff, instead of waiting for Claude Code to do it. Claude Code’s own compaction stays as the last resort.',
  },
  {
    id: 'usage',
    label: 'Usage',
    description:
      'Your Claude usage: how long Vitrine keeps it, whether it shows cost at list price, and when it flags a session that uses far more than usual.',
  },
  {
    id: 'permissions',
    label: 'Permission prompts',
    description:
      'Accept Claude Code’s permission prompts by themselves after a wait, so a session nobody watches does not stand still. Off until you choose what to accept.',
  },
  {
    id: 'load',
    label: 'This machine’s load',
    description:
      'When this machine counts as strained or critical, what waits then, and how many sessions may run at once. Storage and backup shows the load now.',
  },
  {
    id: 'scheduling',
    label: 'Scheduling',
    description:
      'A session Vitrine runs may ask to be woken at a time with a note to itself (vitrine wake). These caps hold every wake-up; only you change them, here or with vitrine settings outside a session. Wake-ups run only while this Mac is awake.',
  },
  {
    id: 'vault',
    label: 'Vault',
    description:
      'Logins and 2FA secrets kept encrypted on this Mac, opened with a master password. Only you change these, here or with vitrine settings outside a session.',
  },
  {
    id: 'composio',
    label: 'Composio',
    description:
      'Apps other than GitHub, GitLab and Jira, through Composio, a hosted service. Every call a session makes to a connected app, with its data, passes through Composio’s servers, and Composio keeps the connected apps’ logins.',
  },
  {
    id: 'desktop',
    label: 'Desktop app',
    description:
      'Used by Vitrine’s own app on this computer (its window, its icon in the menu bar or the tray, the needs-you panel, its notifications, the programs it opens a session’s folder in and its start at login), wherever you change them.',
  },
  {
    id: 'improvements',
    label: 'Improvements',
    description:
      'A session may suggest a change to the instructions future sessions get (vitrine suggest), kept for you to review. Only you change these, here or with vitrine settings outside a session.',
  },
];

const SIDEBAR_OPTIONS: SettingOption[] = [
  { value: 'board', label: 'Everything' },
  { value: 'inbox', label: 'Inbox' },
  { value: 'todo', label: 'To do' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'routines', label: 'Routines' },
  { value: 'improvements', label: 'Improvements' },
  { value: 'vault', label: 'Vault' },
  { value: 'sessions', label: 'Sessions' },
  { value: 'skills', label: 'Skills' },
  { value: 'days', label: 'Day by day' },
  { value: 'projects', label: 'Projects' },
  { value: 'usage', label: 'Usage' },
  { value: 'data', label: 'Data' },
  { value: 'storage', label: 'Storage and backup' },
  { value: 'trash', label: 'Trash' },
  { value: 'guide', label: 'Guide' },
  { value: 'settings', label: 'Settings' },
];

/**
 * A definition without its key: the key is its name in DEFINITIONS. Each says whose it is (`of`).
 *
 *   person    how the pages look, read and are ordered. With linked computers it is the same on each
 *             (src/core/shared-rows.ts), so another computer may change it here, and no Claude Code
 *             session may, since it would change every one (sessionMayChange)
 *   computer  what Vitrine does, keeps, spends, asks or holds back on this computer, what it tells
 *             the person (a warning is raised where it happened), and whatever
 *             names something on it (a path, the id of a session or a project). Never copied; all
 *             that is Mac-only (src/server/mac-only.ts) is one of these
 *
 * In doubt: the computer's.
 */
type Definition = SettingDefinition extends infer D
  ? D extends SettingDefinition
    ? Omit<D, 'key' | 'of'> & { of: SettingOwner }
    : never
  : never;

/** A whole number of days, 1 to 3650. */
const days = (
  group: SettingDefinition['group'],
  label: string,
  description: string,
  fallback: number,
): Definition => ({
  group,
  of: 'computer',
  type: 'number',
  label,
  description,
  default: fallback,
  min: 1,
  max: 3650,
  step: 1,
  unit: 'days',
  helper: 'never',
});

/**
 * A start option's default for every new session (src/shared/start-options.ts): Claude Code's own
 * default first. The owner's alone: never the helper's, Mac-only (src/server/mac-only.ts), refused
 * to `vitrine settings` inside a session.
 */
const startChoice = (
  option: ChoiceStartOption,
  label: string,
  description: string,
): Definition => ({
  group: 'sessions',
  of: 'computer',
  section: 'Starting a session',
  type: 'choice',
  label,
  description,
  default: CLAUDE_DEFAULT,
  options: [
    { value: CLAUDE_DEFAULT, label: option.defaultLabel },
    ...option.choices.map((c) => ({ value: c.value, label: c.warn ? c.description : c.label })),
  ],
  helper: 'never',
});

/** The programs a setting chooses from, with what leaving it alone means. */
const programs = (first: string, known: readonly DesktopProgram[]) => [
  { value: FIRST_FOUND, label: first },
  ...known.map(({ id, name }) => ({ value: id, label: name })),
];

/** Every key of AppSettings has one, in the order the Settings page shows them. */
const DEFINITIONS: {
  [K in Exclude<keyof AppSettings, 'sessionNotifications'>]-?: Definition;
} = {
  // ------------------------------------------------------------------------ mode
  advancedMode: {
    group: 'mode',
    of: 'person',
    type: 'boolean',
    label: 'Advanced mode',
    description:
      'Every page: Everything, Day by day, Projects, Skills, Routines, Improvements and the rest. Off, Vitrine shows Sessions, To do, the Inbox, Search, Usage and the Settings a newcomer needs. A phone always shows those only.',
    default: false,
  },
  // ------------------------------------------------------------------ appearance
  theme: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Theme',
    description: 'Light, dark, or whatever the system uses.',
    default: 'system',
    options: [
      { value: 'light', label: 'Light' },
      { value: 'system', label: 'System' },
      { value: 'dark', label: 'Dark' },
    ],
  },
  accent: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Accent',
    description: 'The colour of links, the focus ring, a selection and what is unread.',
    default: 'blue',
    options: [
      { value: 'blue', label: 'Blue' },
      { value: 'teal', label: 'Teal' },
      { value: 'pink', label: 'Pink' },
      { value: 'graphite', label: 'Graphite' },
    ],
  },
  glass: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Glass',
    description:
      'Does nothing since the sidebar, menus and dialogs became solid; kept for settings saved before.',
    default: 'full',
    options: [
      { value: 'full', label: 'Full' },
      { value: 'reduced', label: 'Reduced' },
      { value: 'solid', label: 'Solid' },
    ],
  },
  uiDensity: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Density',
    description:
      'The size of buttons and fields and the space inside cards, menus and dialogs: Compact is an eighth tighter.',
    default: 'comfortable',
    options: [
      { value: 'comfortable', label: 'Comfortable' },
      { value: 'compact', label: 'Compact' },
    ],
  },
  textSize: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Text size',
    description: 'The size of text across Vitrine; spacing grows with it.',
    default: 'default',
    options: [
      { value: 'small', label: 'Small' },
      { value: 'default', label: 'Default' },
      { value: 'large', label: 'Large' },
      { value: 'larger', label: 'Larger' },
      { value: 'largest', label: 'Largest' },
    ],
  },
  chatWidth: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Chat width',
    description:
      'How wide a session’s chat may grow. Its text keeps a comfortable line length; code, output, diffs and tables use the width. It never grows past its pane: on the Sessions page the sidebar takes room beside it, and Hide the sidebar (L) gives the chat that room.',
    default: 'wide',
    options: [
      { value: 'narrow', label: 'Narrow' },
      { value: 'wide', label: 'Wide' },
      { value: 'wider', label: 'Wider' },
      { value: 'full', label: 'Full' },
    ],
  },
  reduceMotion: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Reduce motion',
    description: 'Animations as the system asks, always reduced, or always on.',
    default: 'system',
    options: [
      { value: 'system', label: 'System' },
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off' },
    ],
  },
  timeFormat: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Clock',
    description:
      'How times are written everywhere in Vitrine: by your browser’s language, 24 hour or 12 hour.',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Automatic' },
      { value: '24h', label: '24 hour' },
      { value: '12h', label: '12 hour' },
    ],
  },
  dateFormat: {
    group: 'appearance',
    of: 'person',
    type: 'choice',
    label: 'Date format',
    description: 'How dates are written everywhere in Vitrine.',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Automatic' },
      { value: 'd MMM yyyy', label: '16 Dec 2026' },
      { value: 'MMM d, yyyy', label: 'Dec 16, 2026' },
      { value: 'yyyy-MM-dd', label: '2026-12-16' },
    ],
  },

  // -------------------------------------------------------------------- terminal
  terminalFont: {
    group: 'terminal',
    of: 'person',
    type: 'choice',
    label: 'Font',
    description:
      'A font missing on this computer falls back to the system’s monospace font. Custom uses the name below.',
    default: 'system',
    options: [
      { value: 'system', label: 'System monospace' },
      { value: 'sf-mono', label: 'SF Mono' },
      { value: 'menlo', label: 'Menlo' },
      { value: 'jetbrains-mono', label: 'JetBrains Mono' },
      { value: 'fira-code', label: 'Fira Code' },
      { value: 'cascadia-code', label: 'Cascadia Code' },
      { value: 'source-code-pro', label: 'Source Code Pro' },
      { value: 'ibm-plex-mono', label: 'IBM Plex Mono' },
      { value: 'custom', label: 'Custom' },
    ],
  },
  terminalFontName: {
    group: 'terminal',
    of: 'person',
    type: 'text',
    label: 'Custom font',
    description:
      'The name of a monospace font installed on this computer, used when Font is Custom.',
    default: '',
    pattern: '^[A-Za-z0-9][A-Za-z0-9 -]*$',
    maxLength: 64,
    hint: 'a font name: letters, digits, spaces and hyphens, at most 64 characters',
  },
  terminalFontSize: {
    group: 'terminal',
    of: 'person',
    type: 'number',
    label: 'Font size',
    description: 'In pixels; a phone shows it one pixel smaller.',
    default: 13,
    min: 9,
    max: 24,
    step: 1,
    unit: 'px',
  },
  terminalLineHeight: {
    group: 'terminal',
    of: 'person',
    type: 'number',
    label: 'Line height',
    description: 'The height of a line, as a multiple of the font size.',
    default: 1.15,
    min: 1,
    max: 2,
    step: 0.05,
  },
  terminalCursor: {
    group: 'terminal',
    of: 'person',
    type: 'choice',
    label: 'Cursor',
    description: 'The shape of the cursor where you type.',
    default: 'block',
    options: [
      { value: 'block', label: 'Block' },
      { value: 'bar', label: 'Bar' },
      { value: 'underline', label: 'Underline' },
    ],
  },
  terminalCursorBlink: {
    group: 'terminal',
    of: 'person',
    type: 'boolean',
    label: 'Blinking cursor',
    description: 'The cursor blinks while the terminal has the keys.',
    default: true,
  },
  terminalScrollback: {
    group: 'terminal',
    of: 'person',
    type: 'number',
    label: 'Scrollback',
    description: 'Lines a terminal keeps above its screen to scroll back to.',
    default: 10_000,
    min: 1000,
    max: 100_000,
    step: 1000,
    unit: 'lines',
  },
  terminalTheme: {
    group: 'terminal',
    of: 'person',
    type: 'choice',
    label: 'Colours',
    description: 'The app’s own light or dark, or a theme of its own that stays the same in both.',
    default: 'app',
    options: [
      { value: 'app', label: 'Same as the app' },
      { value: 'paper', label: 'Paper' },
      { value: 'graphite', label: 'Graphite' },
      { value: 'midnight', label: 'Midnight' },
    ],
  },

  // ---------------------------------------------------------------------- layout
  startPage: {
    group: 'layout',
    of: 'person',
    type: 'choice',
    label: 'Opens on',
    description: 'The page Vitrine’s address opens.',
    default: 'sessions',
    options: [
      { value: 'sessions', label: 'Sessions' },
      { value: 'todo', label: 'To do' },
      { value: 'board', label: 'Everything' },
    ],
  },
  sidebarOrder: {
    group: 'layout',
    of: 'person',
    type: 'list',
    label: 'Sidebar order',
    description: 'The order of the sidebar’s pages; the system pages stay at its foot.',
    default: [...SIDEBAR_ITEMS],
    ordered: true,
    options: SIDEBAR_OPTIONS,
    maxItems: SIDEBAR_OPTIONS.length,
  },
  sidebarHidden: {
    group: 'layout',
    of: 'person',
    type: 'list',
    label: 'Hidden from the sidebar',
    description: 'Pages the sidebar leaves out; their keys and links still open them.',
    default: [],
    ordered: false,
    options: SIDEBAR_OPTIONS,
    never: ['settings'],
    maxItems: SIDEBAR_OPTIONS.length - 1,
  },

  // ----------------------------------------------------------------------- board
  defaultView: {
    group: 'board',
    of: 'person',
    type: 'choice',
    label: 'Opens as',
    description:
      'The layout and grouping Everything shows until you switch them: its sections, a column per status or a list; a card per ticket or per session.',
    default: 'board',
    options: [
      { value: 'board', label: 'Board, by ticket' },
      { value: 'board-sessions', label: 'Board, by session' },
      { value: 'columns', label: 'Columns, by ticket' },
      { value: 'columns-sessions', label: 'Columns, by session' },
      { value: 'list', label: 'List, by ticket' },
      { value: 'list-sessions', label: 'List, by session' },
    ],
  },
  boardSort: {
    group: 'board',
    of: 'person',
    type: 'choice',
    label: 'Order cards by',
    description: 'Everything’s order in a browser that has not chosen its own.',
    default: 'active',
    options: [
      { value: 'active', label: 'Last active' },
      { value: 'evidence', label: 'Most evidence' },
      { value: 'started', label: 'Started' },
    ],
  },
  density: {
    group: 'board',
    of: 'person',
    type: 'choice',
    label: 'Card density',
    description:
      'Comfortable cards show a picture; compact ones are a single line, three times as many on a screen.',
    default: 'comfortable',
    options: [
      { value: 'comfortable', label: 'Comfortable' },
      { value: 'compact', label: 'Compact' },
    ],
  },
  hiddenProjects: {
    group: 'board',
    of: 'computer',
    type: 'list',
    label: 'Projects in Everything',
    description: 'Projects Everything leaves out (their ids); their sessions stay in Vitrine.',
    default: [],
    ordered: false,
    pattern: '^.{1,64}$',
    maxItems: 1000,
  },

  // -------------------------------------------------------------------- sessions
  sessionsGroup: {
    group: 'sessions',
    of: 'person',
    section: 'The list',
    type: 'choice',
    label: 'Group by',
    description: 'The Sessions list’s grouping in a browser that has not chosen its own.',
    default: 'project',
    options: [
      { value: 'project', label: 'Project' },
      { value: 'state', label: 'State' },
      { value: 'ticket', label: 'Ticket' },
      { value: 'none', label: 'None' },
    ],
  },
  sessionsOrder: {
    group: 'sessions',
    of: 'person',
    section: 'The list',
    type: 'choice',
    label: 'Order',
    description: 'The Sessions list’s order in a browser that has not chosen its own.',
    default: 'attention',
    options: [
      { value: 'attention', label: 'Asking first' },
      { value: 'active', label: 'Latest activity' },
      { value: 'cache', label: 'Cache: soonest to expire' },
      { value: 'name', label: 'Name' },
      { value: 'created', label: 'Created' },
      { value: 'manual', label: 'By hand' },
    ],
  },
  sessionsDensity: {
    group: 'sessions',
    of: 'person',
    section: 'The list',
    type: 'choice',
    label: 'List density',
    description:
      'The size of the Sessions list’s rows, headings and text, wherever the list shows. Compact fits more sessions on a screen.',
    default: 'compact',
    options: [
      { value: 'compact', label: 'Compact' },
      { value: 'comfortable', label: 'Comfortable' },
    ],
  },
  sessionDefaultView: {
    group: 'sessions',
    of: 'person',
    section: 'Chat',
    type: 'choice',
    label: 'Open a session on',
    description:
      'The view a session opens on in a browser that has not chosen its own: its chat or its terminal. Either way the other is one key (T) away, the same session.',
    default: 'chat',
    options: [
      { value: 'chat', label: 'Chat' },
      { value: 'terminal', label: 'Terminal' },
    ],
  },
  chatHookNotes: {
    group: 'sessions',
    of: 'person',
    section: 'Chat',
    type: 'choice',
    label: 'Show the notes Vitrine’s hooks add',
    description:
      'Under a prompt in the chat, the notes Vitrine’s hooks added for the session (reminders Claude reads): folded in one line that opens in place, always open, or hidden. Your answers that went with a prompt show either way.',
    default: 'folded',
    options: [
      { value: 'folded', label: 'Folded' },
      { value: 'open', label: 'Always open' },
      { value: 'hidden', label: 'Hidden' },
    ],
  },
  voiceInput: {
    group: 'sessions',
    of: 'computer',
    section: 'Voice',
    type: 'choice',
    label: 'Voice input',
    description:
      'The microphone button in the boxes you write to Claude in. What you say becomes text in the box; you send it. “Also the browser’s own service” lets a browser that cannot recognise speech on this device send the audio to its maker. Vitrine keeps no audio and sends none itself.',
    default: 'device',
    options: [
      { value: 'device', label: 'On this device' },
      { value: 'browser', label: 'Also the browser’s own service' },
      { value: 'off', label: 'Off' },
    ],
    helper: 'never',
  },
  voiceLanguages: {
    group: 'sessions',
    of: 'person',
    section: 'Voice',
    type: 'list',
    label: 'Voice languages',
    description:
      'The languages you speak, as tags such as en-US, the one you use most first: the button listens in the first one the browser can recognise. None: the browser’s own languages. This device’s dictation has its own list, in the system’s keyboard settings.',
    default: [],
    ordered: true,
    pattern: LANGUAGE_PATTERN,
    itemWords: 'language tags such as en-US',
    maxItems: 10,
  },
  iconFetch: {
    group: 'sessions',
    of: 'computer',
    section: 'The list',
    type: 'boolean',
    label: 'Fetch icons',
    description:
      'Sessions’ and projects’ icons come from open icon sets: a set is fetched once, by its name alone, from the esm.sh CDN and kept on this computer. Off: only icons already here draw, the rest show their letter.',
    default: true,
  },
  systemNotifications: {
    group: 'sessions',
    of: 'computer',
    section: 'When a session wants you',
    type: 'boolean',
    label: 'System notifications',
    description:
      'A notification on the Mac when a session Vitrine runs needs you, or finishes a turn after working a while. The desktop app sends them while it runs, if you let it (Settings, Desktop app).',
    default: true,
  },
  sessionSleepAfterHours: {
    group: 'sessions',
    of: 'computer',
    section: 'Sleep and archive',
    type: 'number',
    label: 'Sleep when idle for',
    description:
      'A running session nobody has typed in, prompted or opened, and that has written nothing, for this many hours goes to sleep, and resumes where it was when opened. Never while it works, waits on you, has unsent text, runs something in the background or has Keep awake on. 0: never.',
    default: 6,
    min: 0,
    max: 168,
    step: 1,
    unit: 'hours',
  },
  sessionEagerResume: {
    group: 'sessions',
    of: 'computer',
    section: 'After a restart',
    type: 'number',
    label: 'Resume after a forced restart',
    description:
      'When the computer restarted or Vitrine’s session daemon was cut off (not stopped on purpose), this many of the sessions that were running resume by themselves, one at a time: those cut off while working first, and only while their prompt cache is alive. 0: none.',
    default: 3,
    min: 0,
    max: 10,
    step: 1,
    unit: 'sessions',
    helper: 'never',
  },
  sessionRestartWithinHours: {
    group: 'sessions',
    of: 'computer',
    section: 'After a restart',
    type: 'number',
    label: 'Only if cut off within',
    description:
      'A session cut off longer ago than this when Vitrine starts again stays asleep until opened.',
    default: 12,
    min: 1,
    max: 24,
    step: 1,
    unit: 'hours',
  },
  sessionContinueAfterRestart: {
    group: 'sessions',
    of: 'computer',
    section: 'After a restart',
    type: 'boolean',
    label: 'Continue interrupted work by itself',
    description:
      'A session resumed after a forced restart that was cut off while working gets a short prompt to continue, without waiting for Continue.',
    default: false,
  },
  // What this computer is (docs/machine.md): agents hear of it through `vitrine presence`. Mac-only,
  // never the helper's or the master's: it changes what every session is told.
  thisComputer: {
    group: 'sessions',
    of: 'computer',
    section: 'Where Vitrine runs',
    type: 'choice',
    label: 'This computer',
    description:
      'What agents are told of this computer when they ask with vitrine presence: a computer you use yourself, where a window or a sound can disturb you, or a server nobody sits at. Decided by itself, a computer with a battery, a lid or a person logged in at its screen is your own.',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Decide by itself' },
      { value: 'own', label: 'My own computer' },
      { value: 'server', label: 'A server' },
    ],
    helper: 'never',
  },
  // Keep this Mac awake (docs/remote.md, "While the Mac sleeps"): the machine's idle sleep, held
  // off by the web server (src/server/awake/). Not a session's Keep awake. Mac-only, never the
  // helper's or the master's.
  keepMacAwake: {
    group: 'sessions',
    of: 'computer',
    section: 'The Mac’s own sleep',
    type: 'choice',
    label: 'Keep this Mac awake',
    description:
      'Stops this Mac from going to sleep when it is idle, so sessions keep working and a paired phone can reach it. The display may still turn off. A closed lid, Sleep in the Apple menu, a low battery or heat still put it to sleep. A restart of Vitrine lets go for a few seconds.',
    default: 'off',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'sessions', label: 'While a session is working' },
      { value: 'remote', label: 'While remote access is on' },
      { value: 'both', label: 'While a session works or remote access is on' },
      { value: 'always', label: 'Always' },
    ],
    helper: 'never',
  },
  keepAwakeOnBattery: {
    group: 'sessions',
    of: 'computer',
    section: 'The Mac’s own sleep',
    type: 'boolean',
    label: 'Keep this Mac awake on battery too',
    description:
      'Off: this Mac is kept awake only while it is plugged in. On: on battery too, which costs charge; a low battery still puts it to sleep.',
    default: false,
    helper: 'never',
  },
  ticketStartsWork: {
    group: 'sessions',
    of: 'computer',
    section: 'Starting a session',
    type: 'boolean',
    label: 'Start work on the ticket',
    description:
      'A new session made for a ticket, with no first prompt typed, starts on it at once with the words below. A prompt typed always comes first; a resumed session gets nothing.',
    default: true,
  },
  ticketStartPrompt: {
    group: 'sessions',
    of: 'computer',
    section: 'Starting a session',
    type: 'text',
    label: 'Ticket’s first prompt',
    description:
      'What a session made for a ticket starts with. {key}, {title} and {url} are the ticket’s key, title and link; one that is not known leaves out its part. Empty: the default words.',
    default: TICKET_START_TEMPLATE,
    pattern: '^[^\\u0000-\\u001f\\u007f]+$',
    maxLength: 1000,
    hint: 'one line, at most 1000 characters; {key}, {title} and {url} are filled in',
  },
  startPermissionMode: startChoice(
    PERMISSION_OPTION,
    'New sessions: permissions',
    'What Claude may do without asking in every new session Vitrine starts (claude --permission-mode), unless you choose otherwise for one in New session. A session keeps what it started with.',
  ),
  startEffort: startChoice(
    EFFORT_OPTION,
    'New sessions: effort',
    'How much Claude thinks before it answers in every new session Vitrine starts (claude --effort), unless you choose otherwise for one in New session.',
  ),
  startAddDirs: {
    group: 'sessions',
    of: 'computer',
    section: 'Starting a session',
    type: 'list',
    label: 'New sessions: other folders',
    description: `Folders besides its own that Claude may also read and edit in every new session (claude --add-dir): absolute paths, each must exist when a session starts, at most ${ADD_DIRS_OPTION.max}.`,
    default: [],
    ordered: true,
    pattern: FOLDER_PATTERN,
    itemWords: 'absolute folder paths',
    maxItems: ADD_DIRS_OPTION.max,
    helper: 'never',
  },
  sdkSessions: {
    group: 'sessions',
    of: 'computer',
    section: 'Starting a session',
    type: 'boolean',
    label: 'Sessions through the Agent SDK',
    description:
      'A second kind of session: Claude Code runs without a terminal and you work with it in the chat. The choice shows in New session, and can be made only when the session daemon can run it.',
    default: false,
    helper: 'never',
  },
  startBacking: {
    group: 'sessions',
    of: 'computer',
    section: 'Starting a session',
    type: 'choice',
    label: 'New sessions: runs in',
    description:
      'What a new session runs in unless you choose otherwise for it in New session. Has no effect while sessions through the Agent SDK are off or cannot run.',
    default: 'terminal',
    options: BACKINGS.map(({ value, label }) => ({ value, label })),
    helper: 'never',
  },
  coldSendWarn: {
    group: 'sessions',
    of: 'computer',
    section: 'Costs',
    type: 'boolean',
    label: 'Ask before a costly send',
    description:
      'Claude reads a conversation cheaply only for a while after its last message (its prompt cache). Once that has passed, or the session sleeps, the next message reads all of it again at full price: the chat asks before sending and the terminal shows a notice, when the context is larger than the size below.',
    default: true,
  },
  coldSendAt: {
    group: 'sessions',
    of: 'computer',
    section: 'Costs',
    type: 'number',
    label: 'Ask from',
    description:
      'How large the context must be, in tokens, before Vitrine asks. The Sessions list shows each session’s context.',
    default: 500_000,
    min: 10_000,
    max: 2_000_000,
    step: 10_000,
    unit: 'tokens',
  },
  askSpendUsd: {
    group: 'sessions',
    of: 'computer',
    section: 'Costs',
    type: 'number',
    label: 'Spend per question',
    description:
      'The most one question to a session (Ask) may cost, at list price; past it Claude ends without an answer. While the session’s prompt cache is alive a question costs cents; once it is gone the whole conversation is read again, and a question that would cost more than this just for that is refused.',
    default: 1,
    min: 0.1,
    max: 50,
    step: 0.1,
    unit: 'USD',
    helper: 'never',
  },
  askSpendDayUsd: {
    group: 'sessions',
    of: 'computer',
    section: 'Costs',
    type: 'number',
    label: 'Spend per day, all questions',
    description:
      'The most all questions to sessions (Ask) may cost together in a day, at list price. Once it is reached, no session is asked until midnight. A question that was stopped or ran out of time counts as the most one may cost.',
    default: 5,
    min: 0.5,
    max: 500,
    step: 0.5,
    unit: 'USD',
    helper: 'never',
  },
  sessionArchiveAfterDays: {
    group: 'sessions',
    of: 'computer',
    section: 'Sleep and archive',
    type: 'number',
    label: 'Archive when untouched for',
    description:
      'A session nobody has worked in, prompted or opened for this many days is archived, unless it has an open question or action item for you. Opening it leaves it archived; Bring back, or a prompt sent to it, brings it back. 0: never.',
    default: 30,
    min: 0,
    max: 3650,
    step: 1,
    unit: 'days',
  },
  sessionSelfControl: {
    group: 'sessions',
    of: 'computer',
    section: 'Sleep and archive',
    type: 'boolean',
    label: 'Sessions may put themselves to sleep and archive themselves',
    description:
      'They do it when you tell them to (“wrap up and archive”, “go to sleep when you are done”), once their turn has ended. A prompt you send first cancels it; Bring back brings an archived one back. Off: only you do.',
    default: true,
    session: 'never',
  },

  // ------------------------------------------------------------------- retention
  trashRetentionDays: days(
    'retention',
    'Keep trashed items for',
    'Removed items and their files are deleted for good after this many days, unless restored.',
    30,
  ),
  videoRetentionDays: {
    group: 'retention',
    of: 'computer',
    type: 'number',
    label: 'Move old videos to the trash',
    description:
      'Videos older than this many days move to the trash, except those of pinned sessions.',
    default: null,
    min: 1,
    max: 3650,
    step: 1,
    unit: 'days',
    nullable: 'keep videos for good',
    helper: 'never',
  },
  todoExpiryDays: days(
    'retention',
    'Expire open items after',
    'An action item or question in To do that nobody changes for this many days expires; then it goes for good with the trash’s retention.',
    30,
  ),
  todoRemindAfterDays: {
    group: 'retention',
    of: 'computer',
    type: 'number',
    label: 'Remind sessions of open items after',
    description:
      'When you prompt a session whose open action items or questions nobody changed for this many days, Vitrine tells it, at most once a day, to close or update them. 0 never does.',
    default: 3,
    min: 0,
    max: 365,
    step: 1,
    unit: 'days',
  },
  skillsTrashDays: days(
    'retention',
    'Keep deleted skills for',
    'A skill deleted on the Skills page waits in its trash this many days, then goes for good.',
    30,
  ),

  // ---------------------------------------------------------------------- helper
  helper: {
    group: 'helper',
    of: 'computer',
    type: 'boolean',
    label: 'Helper',
    description:
      'The helper’s button, its key (⌘J or Ctrl+J) and its answers. Off, nothing of it runs.',
    default: true,
    helper: 'never',
  },
  helperModel: {
    group: 'helper',
    of: 'computer',
    type: 'choice',
    label: 'Helper model',
    description:
      'The Claude model that answers. Haiku is quick and costs least; the others think more.',
    default: 'haiku',
    helper: 'never',
    options: [
      { value: 'haiku', label: 'Haiku' },
      { value: 'sonnet', label: 'Sonnet' },
      { value: 'opus', label: 'Opus' },
    ],
  },
  helperQuietMinutes: {
    group: 'helper',
    of: 'computer',
    type: 'number',
    label: 'Start afresh after',
    description:
      'Minutes without a message from you after which the next one starts a new conversation; the earlier one stays a click away. 0 keeps one conversation.',
    default: 15,
    min: 0,
    max: 240,
    step: 1,
    unit: 'minutes',
  },
  helperAfterQuiet: {
    group: 'helper',
    of: 'computer',
    type: 'choice',
    label: 'New conversation starts',
    description:
      'Empty, or with a short summary of the earlier conversation, so a follow-up still makes sense.',
    default: 'new',
    options: [
      { value: 'new', label: 'Empty' },
      { value: 'summary', label: 'With a summary' },
    ],
  },
  helperDailyBudgetUsd: {
    group: 'helper',
    of: 'computer',
    type: 'number',
    label: 'Daily limit',
    description:
      'What the helper may spend in a day, in US dollars at list price; past it, it waits for tomorrow. On a Claude plan it counts against the plan’s limits instead.',
    default: 1,
    min: 0.25,
    max: 20,
    step: 0.25,
    unit: 'USD',
    helper: 'never',
  },
  helperKeepDays: {
    group: 'helper',
    of: 'computer',
    type: 'number',
    label: 'Keep conversations for',
    description:
      'The helper’s conversations and their transcripts go for good after this many days.',
    default: 7,
    min: 1,
    max: 90,
    step: 1,
    unit: 'days',
    helper: 'never',
  },

  // ---------------------------------------------------------------------- master
  // What the master costs, whether it runs and what it keeps are the owner's alone: a planted
  // instruction must not reach them.
  master: {
    group: 'master',
    of: 'computer',
    section: 'Basics',
    type: 'boolean',
    label: 'Master',
    description:
      'The Master page, its key (G then M) and its answers. Off, the page goes and nothing of it runs.',
    default: true,
    helper: 'never',
  },
  masterModel: {
    group: 'master',
    of: 'computer',
    section: 'Basics',
    type: 'choice',
    label: 'Master model',
    description:
      'The Claude model that answers in the Master chat. Sonnet judges well across many sessions; Haiku costs least; Opus thinks most.',
    default: 'sonnet',
    helper: 'never',
    options: [
      { value: 'haiku', label: 'Haiku' },
      { value: 'sonnet', label: 'Sonnet' },
      { value: 'opus', label: 'Opus' },
    ],
  },
  masterActs: {
    group: 'master',
    of: 'computer',
    section: 'What it may do',
    type: 'choice',
    label: 'Master acts',
    description:
      'Off: the master answers nothing and its open cards go stale; Send as mine still types your own words. When spoken to: it runs only when you write to it. Also on events: it posts a line, with a card to press, when a session waits on you, fails, costs far more than usual, or its cache is about to go with answers waiting; it never writes to a session by itself.',
    default: 'spoken',
    helper: 'never',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'spoken', label: 'When spoken to' },
      { value: 'events', label: 'Also on events' },
    ],
  },
  masterConfirm: {
    group: 'master',
    of: 'computer',
    section: 'What it may do',
    type: 'choice',
    label: 'When the master acts',
    description:
      'Ask with a card: it acts on a session at once only when you picked the session with @ and asked; otherwise you press a card. Act right away: the master starts, wakes, stops, compacts, archives, renames and writes to sessions as soon as it decides to, in a turn you started. Everything it does is listed in the chat with Undo where one exists, and in each session’s Activity. What sessions write, which it reads, can then steer it to act on that session or another, within its caps (it still never answers a permission prompt, a plan or a question, nor does what the never list names): turn this on only if you read its chat.',
    default: 'cards',
    helper: 'never',
    options: [
      { value: 'cards', label: 'Ask with a card' },
      { value: 'auto', label: 'Act right away' },
    ],
  },
  masterTalk: {
    group: 'master',
    of: 'computer',
    section: 'What it may do',
    type: 'boolean',
    label: 'Sessions may write to the master',
    description:
      'A session can leave the master a message, or ask it what your other sessions work on and get an answer. The master never acts on one because a session asked. An answer costs a model call, at most 3 an hour for a session, 20 a day in all and a third of the daily limit. Off: both are refused.',
    default: true,
    helper: 'never',
  },
  masterEventsPerHour: {
    group: 'master',
    of: 'computer',
    section: 'Limits',
    type: 'number',
    label: 'Master entries on events an hour',
    description:
      'How many lines the master may post by itself in an hour, with Master acts on "Also on events"; past it, it waits for the next hour.',
    default: 6,
    min: 1,
    max: 60,
    step: 1,
    unit: 'entries',
    helper: 'never',
  },
  masterEventsPerDay: {
    group: 'master',
    of: 'computer',
    section: 'Limits',
    type: 'number',
    label: 'Master entries on events a day',
    description:
      'How many lines the master may post by itself in a day, with Master acts on "Also on events".',
    default: 40,
    min: 1,
    max: 500,
    step: 1,
    unit: 'entries',
    helper: 'never',
  },
  masterDailyBudgetUsd: {
    group: 'master',
    of: 'computer',
    section: 'Limits',
    type: 'number',
    label: 'Master daily limit',
    description:
      'What the master may spend in a day, in US dollars at list price; past it, it waits for tomorrow. On a Claude plan it counts against the plan’s limits instead.',
    default: 3,
    min: 0.5,
    max: 50,
    step: 0.5,
    unit: 'USD',
    helper: 'never',
  },
  masterSendsPerSessionHour: {
    group: 'master',
    of: 'computer',
    section: 'Limits',
    type: 'number',
    label: 'Master sends per session an hour',
    description:
      'How many messages the master may type into one session in an hour, whether at once or by a card you press; it sends at most 20 a day in all. Send as mine is never capped.',
    default: 3,
    min: 1,
    max: 20,
    step: 1,
    unit: 'messages',
    helper: 'never',
  },
  masterKeepDays: {
    group: 'master',
    of: 'computer',
    section: 'Memory',
    type: 'number',
    label: 'Keep earlier master conversations for',
    description:
      'An earlier conversation of the master, and its transcript, goes for good after this many days without use. The current one stays.',
    default: 30,
    min: 1,
    max: 365,
    step: 1,
    unit: 'days',
    helper: 'never',
  },
  masterMemory: {
    group: 'master',
    of: 'computer',
    section: 'Memory',
    type: 'boolean',
    label: 'Master memory',
    description:
      'The master keeps short notes of your preferences and decisions and reads them when a conversation starts; you read, edit and delete them on its Memory page. Off: nothing is kept or read.',
    default: true,
    helper: 'never',
  },
  masterMemoryNotes: {
    group: 'master',
    of: 'computer',
    section: 'Memory',
    type: 'boolean',
    label: 'Notes when a conversation closes',
    description:
      'When you start a new conversation, the one before is read once by the cheapest model, which keeps up to three notes from it (about $0.001).',
    default: true,
    helper: 'never',
  },
  masterOwnRules: {
    group: 'master',
    of: 'computer',
    section: 'Memory',
    type: 'boolean',
    label: 'Master keeps its own instructions',
    description:
      'When you correct how the master works, or say how you want something done from now on, it writes or revises an instruction for itself at once, shows it in the chat with Undo and loads it in every conversation; they are listed first on its Memory page. Off: each new instruction waits for your Keep.',
    default: true,
    helper: 'never',
  },
  masterCheckIns: {
    group: 'master',
    of: 'computer',
    section: 'Check-ins',
    type: 'boolean',
    label: 'Check-ins',
    description:
      'At the times below the master writes one short check-in into its chat: what needs you, what finished, what is stuck. With nothing new it writes nothing and spends nothing; what it spends counts in its daily limit.',
    default: false,
    helper: 'never',
  },
  masterCheckInTimes: {
    group: 'master',
    of: 'computer',
    section: 'Check-ins',
    type: 'list',
    label: 'Check-in times',
    description:
      'Times of day for check-ins, such as 09:00 or 17:30, at most six. Two within 30 minutes of each other make one check-in.',
    default: ['09:00'],
    ordered: false,
    pattern: CHECK_IN_TIME,
    maxItems: CHECK_IN_TIMES_MAX,
    helper: 'never',
  },

  // ----------------------------------------------------------------------- inbox
  inboxMuted: {
    group: 'inbox',
    of: 'computer',
    type: 'list',
    label: 'Muted kinds',
    description:
      'Each kind is on while it comes into the Inbox; one turned off is muted and not kept at all.',
    default: [...MUTED_BY_DEFAULT],
    ordered: false,
    options: INBOX_KINDS.filter((k) => !k.ownerOnly).map((k) => ({
      value: k.kind,
      label: k.label,
    })),
    maxItems: INBOX_KINDS.length - OWNER_KINDS.length,
    // What the owner hears about: a planted instruction must not reach it.
    helper: 'never',
  },
  inboxQuiet: {
    group: 'inbox',
    of: 'computer',
    type: 'list',
    label: 'Quiet kinds',
    description:
      'A quiet kind arrives already read: the Inbox lists it and does not count it as unread. A warning always counts.',
    default: [...QUIET_BY_DEFAULT],
    ordered: false,
    options: INBOX_KINDS.filter((k) => !k.ownerOnly).map((k) => ({
      value: k.kind,
      label: k.label,
    })),
    maxItems: INBOX_KINDS.length - OWNER_KINDS.length,
    helper: 'never',
  },
  inboxMutedSessions: {
    group: 'inbox',
    of: 'computer',
    type: 'list',
    label: 'Muted sessions',
    description:
      'Sessions (their ids) whose notifications arrive already read. A warning always counts.',
    default: [],
    ordered: false,
    pattern: '^[\\w-]{1,64}$',
    itemWords: 'session ids',
    maxItems: 500,
    helper: 'never',
  },
  inboxFinishedAfterMinutes: {
    group: 'inbox',
    of: 'computer',
    type: 'number',
    label: 'Tell of finished work after',
    description:
      'A session that worked at least this long and ended while you were not looking tells the Inbox what it ended with. 0: never.',
    default: 10,
    min: 0,
    max: 1440,
    step: 1,
    unit: 'minutes',
    helper: 'never',
  },
  inboxToasts: {
    group: 'inbox',
    of: 'computer',
    type: 'boolean',
    label: 'Show new warnings',
    description: 'A new warning shows once in the corner of the page you are on.',
    default: true,
    // A session that did what a warning tells of must not keep it from showing.
    session: 'never',
  },
  inboxKeepDays: {
    group: 'inbox',
    of: 'computer',
    type: 'number',
    label: 'Keep notifications for',
    description: 'A notification goes for good this many days after it last came in.',
    default: 30,
    min: 1,
    max: 365,
    step: 1,
    unit: 'days',
    helper: 'never',
  },

  // ------------------------------------------------------------------ compaction
  compactReminders: {
    group: 'compaction',
    of: 'computer',
    type: 'boolean',
    label: 'Self-compaction',
    description:
      'Once a session’s context passes the point below, Claude is reminded to finish what it is doing, write a handoff and compact the session itself. Off, no reminders.',
    default: true,
  },
  compactRemindAt: {
    group: 'compaction',
    of: 'computer',
    type: 'number',
    label: 'Remind from',
    description:
      'How full the context is at the first reminder: a share of the size at which Claude Code compacts by itself (its auto-compact window, the percentage its status line shows).',
    default: 60,
    min: 20,
    max: 95,
    step: 5,
    unit: '%',
  },
  compactRemindEvery: {
    group: 'compaction',
    of: 'computer',
    type: 'number',
    label: 'Remind again every',
    description:
      'After the first, one more reminder each time the context grows by this much more of that size; never on every prompt.',
    default: 10,
    min: 5,
    max: 50,
    step: 5,
    unit: '%',
  },
  compactContinue: {
    group: 'compaction',
    of: 'computer',
    type: 'boolean',
    label: 'Continue after compacting',
    description:
      'When Claude says more of the work you approved is queued, the compacted session is told to continue from its handoff. Off, it waits for you.',
    default: true,
  },
  compactHandoffDir: {
    group: 'compaction',
    of: 'computer',
    type: 'text',
    label: 'Handoffs folder',
    description:
      'Where handoffs are written. Empty: .claude/handoffs in the project’s main checkout; a relative path counts from that checkout. VITRINE_HANDOFF_DIR in a project’s Claude Code settings comes first.',
    default: '',
    pattern: '^[^\\u0000-\\u001f]+$',
    maxLength: 512,
    hint: 'a folder: an absolute path, one starting with ~, or one relative to the project, at most 512 characters',
  },
  // ----------------------------------------------------------------------- usage
  usageFlag: {
    group: 'usage',
    of: 'computer',
    section: 'Heavy use and cost',
    type: 'choice',
    label: 'Flag heavy use',
    description:
      'Marks a session, or one of its subagents, that costs far more than your sessions usually do, and tells the Inbox once per step. Low flags at 5, 10 and 20 times usual; normal at 3, 6 and 12; high at 2, 4 and 8.',
    default: 'normal',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'low', label: 'Low' },
      { value: 'normal', label: 'Normal' },
      { value: 'high', label: 'High' },
    ],
  },
  usageFlagFloorUsd: {
    group: 'usage',
    of: 'computer',
    section: 'Heavy use and cost',
    type: 'number',
    label: 'Never flag below',
    description:
      'Nothing that cost less than this so far is flagged, however cheap your usual session is: a quiet week does not make every session look heavy. US dollars at list price.',
    default: 5,
    min: 0,
    max: 1000,
    step: 0.5,
    unit: 'USD',
  },
  usageShowCost: {
    group: 'usage',
    of: 'person',
    section: 'Heavy use and cost',
    type: 'boolean',
    label: 'Show cost',
    description:
      'Cost at list price (what the Claude API charges per token) beside the tokens. On a Claude plan it is not what you pay; off shows tokens only.',
    default: true,
  },
  usageSessionKeepDays: {
    group: 'usage',
    of: 'computer',
    section: 'How long it is kept',
    type: 'number',
    label: 'Keep each session’s usage for',
    description:
      'Usage per session and subagent goes after this many days; the totals per day stay. Kept even when Claude Code has cleaned up the transcripts.',
    default: 365,
    min: 30,
    max: 3650,
    step: 1,
    unit: 'days',
    helper: 'never',
  },
  usageDayKeepDays: {
    group: 'usage',
    of: 'computer',
    section: 'How long it is kept',
    type: 'number',
    label: 'Keep daily totals for',
    description: 'The usage added up per day, project, model and kind of subagent.',
    default: null,
    min: 30,
    max: 3650,
    step: 1,
    unit: 'days',
    nullable: 'keep them for good',
    helper: 'never',
  },
  planLimits: {
    group: 'usage',
    of: 'computer',
    section: 'Plan limits',
    type: 'boolean',
    label: 'Read plan limits',
    description:
      'How much of your plan’s 5-hour and weekly limits is used, asked of Claude Code when Vitrine runs the helper, the master agent, the reviewer or a routine anyway.',
    default: true,
  },
  planLimitsRefresh: {
    group: 'usage',
    of: 'computer',
    section: 'Plan limits',
    type: 'boolean',
    label: 'Refresh plan limits by themselves',
    description:
      'Also ask every 10 minutes while a Vitrine page is open, by starting Claude Code for a moment without sending it anything. Nothing is asked while no page is open.',
    default: false,
  },
  planLimitsWarnAt: {
    group: 'usage',
    of: 'computer',
    section: 'Plan limits',
    type: 'number',
    label: 'Warn about a plan limit at',
    description:
      'A window used this much or more shows on the Usage page’s summary and raises an Inbox notification, once per window until it resets. 0: only when Claude Code itself warns.',
    default: 90,
    min: 0,
    max: 100,
    step: 1,
    unit: '%',
  },
  planLimitsTell: {
    group: 'usage',
    of: 'computer',
    section: 'Plan limits',
    type: 'boolean',
    label: 'Tell sessions when use runs ahead',
    description:
      'One line with a prompt when the 5-hour window runs out before its reset at this rate, or the week runs ahead of an even pace, so the session spends less. Once per session and period.',
    default: true,
    helper: 'never',
  },
  planLimitsAccountsFile: {
    group: 'usage',
    of: 'computer',
    section: 'Plan limits',
    type: 'text',
    label: 'Accounts file',
    description:
      'The file in which a tool that switches between several Claude accounts keeps every account’s limits, so the Usage page shows each. Example: /Users/me/switcher/usage.json. Read-only, at most once a minute. Empty: off.',
    default: '',
    pattern: '^(~|/)[^\\u0000-\\u001f]*$',
    maxLength: 512,
    hint: 'a file: an absolute path or one starting with ~, at most 512 characters',
    helper: 'never',
  },

  // -------------------------------------------------------- permission prompts
  autoAccept: {
    group: 'permissions',
    of: 'computer',
    type: 'choice',
    label: 'Accept by themselves',
    description:
      'Which permission prompts Vitrine answers Allow once for you after the wait. Questions, plans and commands that ask to run outside the sandbox always wait for you.',
    default: 'nothing',
    options: [
      { value: 'nothing', label: 'Nothing: ask me every time' },
      { value: 'edits', label: 'File edits and new files' },
      { value: 'edits-commands', label: 'File edits, new files and commands' },
      { value: 'everything', label: 'Everything Claude Code asks' },
    ],
    helper: 'never',
  },
  autoAcceptWaitSeconds: {
    group: 'permissions',
    of: 'computer',
    type: 'number',
    label: 'Wait first',
    description:
      'How long a prompt waits for you before it is accepted: its card counts down, with Accept now and Don’t accept.',
    default: 20,
    min: 0,
    max: 600,
    step: 1,
    unit: 'seconds',
    helper: 'never',
  },
  autoAcceptSessions: {
    group: 'permissions',
    of: 'computer',
    type: 'choice',
    label: 'For which sessions',
    description:
      'Every session Vitrine runs, only those you switch on (Accept prompts by itself, in a session’s menu), or also sessions Vitrine does not run.',
    default: 'hosted',
    options: [
      { value: 'hosted', label: 'Every session Vitrine runs' },
      { value: 'switched', label: 'Only sessions switched on' },
      { value: 'all', label: 'Every session, also ones Vitrine does not run' },
    ],
    helper: 'never',
  },
  autoAcceptNever: {
    group: 'permissions',
    of: 'computer',
    type: 'list',
    label: 'Never accept',
    description:
      'Your own words: a prompt whose command or file holds one of these always waits for you, beside the built-in list.',
    default: [],
    ordered: false,
    pattern: '^[^\\u0000-\\u001f]{1,200}$',
    maxItems: 50,
    helper: 'never',
  },

  // ------------------------------------------------------------------ scheduling
  schedulerRuns: {
    group: 'scheduling',
    of: 'computer',
    section: 'All scheduled work',
    type: 'boolean',
    label: 'Let Vitrine wake and start sessions by itself',
    description:
      'Off: no session is woken at the time it asked for, and nothing a session waits for is looked at; each wake-up due is held, with its note in the Inbox, until you wake the session or cancel it. No routine runs at its time either (Run now still does).',
    default: true,
    helper: 'never',
  },
  wakePendingPerSession: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Wake-ups pending per session',
    description:
      'How many wake-ups one session may have waiting at once. A branch its own wake-up made counts with it.',
    default: 3,
    min: 1,
    max: 20,
    step: 1,
    unit: 'wake-ups',
    helper: 'never',
  },
  wakePerSessionDay: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Wake-ups per session per day',
    description:
      'How many wake-ups one session may set in a day. A branch its own wake-up made counts with it.',
    default: 12,
    min: 1,
    max: 100,
    step: 1,
    unit: 'wake-ups',
    helper: 'never',
  },
  wakePerDay: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Wake-ups per day, all sessions',
    description: 'How many wake-ups all sessions together may set in a day.',
    default: 40,
    min: 1,
    max: 500,
    step: 1,
    unit: 'wake-ups',
    helper: 'never',
  },
  wakeMinMinutes: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Shortest delay',
    description:
      'A wake-up sooner than this is refused: a session waits that long with a background command or the Monitor tool instead.',
    default: 5,
    min: 1,
    max: 120,
    step: 1,
    unit: 'minutes',
    helper: 'never',
  },
  wakeMaxDays: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Furthest ahead',
    description: 'A wake-up further away than this is refused.',
    default: 30,
    min: 1,
    max: 365,
    step: 1,
    unit: 'days',
    helper: 'never',
  },
  wakeChainMax: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Wake-ups in a row',
    description:
      'How many times a session may wake itself with no word from you in between. A prompt from you, opening it or typing in it starts the count again.',
    default: 5,
    min: 1,
    max: 50,
    step: 1,
    unit: 'wake-ups',
    helper: 'never',
  },
  wakeSpendUsd: {
    group: 'scheduling',
    of: 'computer',
    section: 'Wake-ups',
    type: 'number',
    label: 'Spend per wake-up',
    description:
      'At list price, from the wake-up until you next touch the session. A wake-up whose re-reading alone would cost more is held; at 80% the session is told, at the limit it is asked to stop and put to sleep.',
    default: 5,
    min: 0.5,
    max: 500,
    step: 0.5,
    unit: 'USD',
    helper: 'never',
  },
  scheduledSpendDayUsd: {
    group: 'scheduling',
    of: 'computer',
    section: 'All scheduled work',
    type: 'number',
    label: 'Spend per day, all scheduled work',
    description:
      'At list price. Once reached, no wake-up is delivered until midnight; your own work is never stopped.',
    default: 25,
    min: 1,
    max: 5000,
    step: 1,
    unit: 'USD',
    helper: 'never',
  },
  scheduledAtOnce: {
    group: 'scheduling',
    of: 'computer',
    section: 'All scheduled work',
    type: 'number',
    label: 'Woken sessions working at once',
    description: 'A wake-up due while this many woken sessions work waits its turn.',
    default: 3,
    min: 1,
    max: 20,
    step: 1,
    unit: 'sessions',
    helper: 'never',
  },
  scheduledStartsPer10Min: {
    group: 'scheduling',
    of: 'computer',
    section: 'All scheduled work',
    type: 'number',
    label: 'Wake-ups per 10 minutes',
    description:
      'After a long sleep of this Mac, the wake-ups that came due go out this many at a time.',
    default: 6,
    min: 1,
    max: 60,
    step: 1,
    unit: 'wake-ups',
    helper: 'never',
  },
  planKeepFrom: {
    group: 'scheduling',
    of: 'computer',
    section: 'Your plan’s limits',
    type: 'number',
    label: 'Keep the rest of the 5-hour window for me from',
    description:
      'Once this much of the 5-hour window is used on every account Vitrine knows, work that starts by itself (routines, wake-ups, sessions another session starts) waits for the reset and runs then. The Inbox says so once. What you start yourself never waits. 0: nothing waits.',
    default: 85,
    min: 0,
    max: 99,
    step: 1,
    unit: '%',
    helper: 'never',
  },
  planKeepWeekAhead: {
    group: 'scheduling',
    of: 'computer',
    section: 'Your plan’s limits',
    type: 'number',
    label: 'Hold it too when the week is ahead by',
    description:
      'Work that starts by itself also waits while the weekly limit is used this many points faster than an even pace, until the pace has caught up: at 60% used with 40% of the week gone it is 20 points ahead. 0: the week holds nothing until it is spent.',
    default: 0,
    min: 0,
    max: 90,
    step: 5,
    unit: 'points',
    helper: 'never',
  },
  limitCarryOn: {
    group: 'scheduling',
    of: 'computer',
    section: 'Your plan’s limits',
    type: 'boolean',
    label: 'Carry on after a limit',
    description:
      'When a plan limit stops a session Vitrine runs, one wake-up a minute after the reset tells it to go on from where it stopped, once per stop. Off: only sessions you marked with Carry on after a limit in their menu. A session’s own switch wins over this.',
    default: false,
    helper: 'never',
  },
  loadHoldsStarts: {
    group: 'load',
    of: 'computer',
    type: 'boolean',
    label: 'Start nothing by itself while critical',
    description:
      'While this machine is critical and for a minute after, routines, wake-ups, sessions that sessions or the Master start, and the heavy slot for a new session wait; you are told once. What you start yourself is never held.',
    default: true,
    helper: 'never',
  },
  loadStrainedPerCore: {
    group: 'load',
    of: 'computer',
    type: 'number',
    label: 'Strained from this load per core',
    description:
      'The 1-minute load divided by the performance cores, for 2 minutes. Memory pressure and a fast growing swap count too.',
    default: 2,
    min: 0.5,
    max: 50,
    step: 0.5,
    unit: 'per core',
    helper: 'never',
  },
  loadCriticalPerCore: {
    group: 'load',
    of: 'computer',
    type: 'number',
    label: 'Critical from this load per core',
    description:
      'The same for a minute; also when the system itself says that memory is critical. Never under the line for strained.',
    default: 4,
    min: 0.5,
    max: 100,
    step: 0.5,
    unit: 'per core',
    helper: 'never',
  },
  startedSessionsAtOnce: {
    group: 'load',
    of: 'computer',
    type: 'number',
    label: 'Running sessions that others started',
    description:
      'The most sessions running at once that sessions, routines and the Master started, together. One more is refused with the reason, and nothing is queued.',
    default: 6,
    min: 1,
    max: 100,
    step: 1,
    unit: 'sessions',
    helper: 'never',
  },
  startedSessionsEach: {
    group: 'load',
    of: 'computer',
    type: 'number',
    label: 'Of these, started by one',
    description: 'The most that one session, one routine or the Master may have running at once.',
    default: 3,
    min: 1,
    max: 100,
    step: 1,
    unit: 'sessions',
    helper: 'never',
  },
  sessionsAtOnce: {
    group: 'load',
    of: 'computer',
    type: 'number',
    label: 'Running sessions, yours too',
    description:
      'The most sessions Vitrine runs at once, whoever starts them; 0 for no cap. Waking one that sleeps is not counted against it.',
    default: 0,
    min: 0,
    max: 200,
    step: 1,
    unit: 'sessions',
    helper: 'never',
  },
  afterSleep: {
    group: 'scheduling',
    of: 'computer',
    section: 'All scheduled work',
    type: 'choice',
    label: 'Carry on after the Mac slept',
    description:
      'When this Mac sleeps while a session Vitrine runs is in the middle of a response, Claude Code stops it and the session waits for you. Vitrine can type one prompt so it carries on once the Mac is back. While the cache is still valid, carrying on reads the conversation at the cached price; past it, the whole context is read again at full price. Never: it waits for you. Only while the cache is still valid: carried on then, otherwise held with a Carry on button on the session’s page. Always: carried on either way, unless reading it again would cost more than a wake-up may spend.',
    default: 'cache',
    options: [
      { value: 'off', label: 'Never' },
      { value: 'cache', label: 'Only while the cache is still valid' },
      { value: 'always', label: 'Always' },
    ],
    helper: 'never',
  },
  routineRunsPerDay: {
    group: 'scheduling',
    of: 'computer',
    section: 'Routines',
    type: 'number',
    label: 'Routine runs a day',
    description:
      'How many runs all routines together may make in a day, Run now included; the next is refused until midnight, naming this setting.',
    default: 30,
    min: 1,
    max: 500,
    step: 1,
    unit: 'runs',
    helper: 'never',
  },
  routineMaxWorkMinutes: {
    group: 'scheduling',
    of: 'computer',
    section: 'Routines',
    type: 'number',
    label: 'Longest routine run',
    description:
      'Minutes a routine’s session may work in one run, not counting time it waits on you; then it is told to write down where it is and stop, and sleeps. A routine may set less.',
    default: 60,
    min: 5,
    max: 480,
    step: 5,
    unit: 'minutes',
    helper: 'never',
  },
  routineSpendUsd: {
    group: 'scheduling',
    of: 'computer',
    section: 'Routines',
    type: 'number',
    label: 'Spend per routine run',
    description:
      'At list price. A routine’s session that reaches it is told to stop and sleeps once its turn ends. A routine may set less.',
    default: 5,
    min: 0.5,
    max: 500,
    step: 0.5,
    unit: 'USD',
    helper: 'never',
  },
  routineScriptMinutes: {
    group: 'scheduling',
    of: 'computer',
    section: 'Routines',
    type: 'number',
    label: 'Longest script run',
    description:
      'Minutes a routine’s command may run before it and everything it started are stopped. A routine may set less.',
    default: 10,
    min: 1,
    max: 120,
    step: 1,
    unit: 'minutes',
    helper: 'never',
  },
  routineWhenReads: {
    group: 'scheduling',
    of: 'computer',
    section: 'Routines',
    type: 'number',
    label: 'Schedules read by the model a day',
    description:
      'Words in the New routine form’s When box that its own reader does not know go to the small model (Haiku), which may only answer with a schedule the reader then checks, or “not understood”. At most one call every 5 seconds and this many a day; 0 never asks a model.',
    default: 200,
    min: 0,
    max: 1000,
    step: 10,
    unit: 'calls',
    helper: 'never',
  },
  reminderPerSessionDay: {
    group: 'scheduling',
    of: 'computer',
    section: 'Reminders',
    type: 'number',
    label: 'Reminders per session a day',
    description:
      'How many reminders and events one session may make for you in a day (vitrine remind); the next is refused, naming this setting. Yours are not counted.',
    default: 10,
    min: 1,
    max: 100,
    step: 1,
    unit: 'reminders',
    helper: 'never',
  },
  reminderPerDay: {
    group: 'scheduling',
    of: 'computer',
    section: 'Reminders',
    type: 'number',
    label: 'Reminders from sessions a day',
    description: 'How many reminders and events all sessions together may make for you in a day.',
    default: 30,
    min: 1,
    max: 500,
    step: 1,
    unit: 'reminders',
    helper: 'never',
  },
  weekStart: {
    group: 'scheduling',
    of: 'person',
    section: 'Calendar',
    type: 'choice',
    label: 'Week starts on',
    description: 'The first day of a week, for the agenda’s “This week” and the calendar.',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Automatic' },
      { value: 'monday', label: 'Monday' },
      { value: 'sunday', label: 'Sunday' },
    ],
    // As the whole Scheduling group (docs/scheduling.md): `vitrine settings` refuses it there.
    session: 'never',
  },
  // ------------------------------------------- the task-type classifier (src/core/classify.ts)
  classifier: {
    group: 'sessions',
    of: 'computer',
    section: 'The list',
    type: 'boolean',
    label: 'Task-type classifier',
    description:
      'Picks a session’s task type by sending its first prompts (up to three, 2,000 characters each) to a small model (haiku) through your own claude login, so each run counts against your Claude plan. VITRINE_CLASSIFIER_MODEL=off keeps it off whatever this says.',
    default: true,
    helper: 'never',
  },
  // ------------------------- Vitrine's block in CLAUDE.md (src/hooks/follow-settings.ts writes it)
  instructions: {
    group: 'sessions',
    of: 'computer',
    section: 'Instructions',
    type: 'choice',
    label: 'Instructions for Claude',
    description:
      'What Vitrine writes into your CLAUDE.md, which every Claude Code session on this computer reads. Full: how to show work, keep the session’s card, ask and verify. Short: only what Vitrine’s own features need. Off: nothing; its hooks and skills stay. New sessions read the change.',
    default: 'full',
    options: [
      { value: 'full', label: 'Full' },
      { value: 'short', label: 'Short' },
      { value: 'off', label: 'Off' },
    ],
    helper: 'never',
  },
  // -------------------------------------------------------- questions (docs/questions.md)
  questionTool: {
    group: 'sessions',
    of: 'computer',
    section: 'Questions',
    type: 'boolean',
    label: 'Question tool',
    description:
      'Sessions get Vitrine’s ask_owner tool: questions with descriptions, pictures, diagrams and tables, answered here. Takes effect when the hooks are installed again.',
    default: true,
    helper: 'never',
  },
  questionToolOnly: {
    group: 'sessions',
    of: 'computer',
    section: 'Questions',
    type: 'boolean',
    label: 'Only Vitrine’s questions',
    description:
      'Claude Code’s own question dialog is refused, and the session asks with ask_owner (or vitrine question) instead.',
    default: false,
    helper: 'never',
  },
  questionWaitSeconds: {
    group: 'sessions',
    of: 'computer',
    section: 'Questions',
    type: 'number',
    label: 'Wait for an answer',
    description:
      'How long ask_owner waits for your answer before the session goes on with its default; a later answer arrives as a prompt.',
    default: 75,
    min: 10,
    max: 100,
    step: 1,
    unit: 'seconds',
    helper: 'never',
  },
  answerLateAfterMinutes: {
    group: 'sessions',
    of: 'computer',
    section: 'Questions',
    type: 'number',
    label: 'An answer is late after',
    description:
      'A late answer reaches its session with the whole question, its own notes and what it did since, so it can remember. One given after a compaction or a sleep, or once the session went on, is always late.',
    default: 30,
    min: 1,
    max: 1440,
    step: 1,
    unit: 'minutes',
    helper: 'never',
  },
  questionNoteAfterHours: {
    group: 'sessions',
    of: 'computer',
    section: 'Questions',
    type: 'number',
    label: 'Ask for a note on an open question after',
    description:
      'A session whose question is open this long is told once, as a turn starts, to note what a late answer will need, or to say that it went on. 0 never does.',
    default: 2,
    min: 0,
    max: 168,
    step: 1,
    unit: 'hours',
    helper: 'never',
  },

  // --------------------------------------------------------------- improvements
  improvements: {
    group: 'improvements',
    of: 'computer',
    section: 'Suggestions',
    type: 'boolean',
    label: 'Let sessions suggest improvements',
    description:
      'Off: sessions are not reminded to suggest, vitrine suggest files nothing and Vitrine files none of its own. Suggestions already kept stay.',
    default: true,
    helper: 'never',
  },
  promptAudit: {
    group: 'improvements',
    of: 'computer',
    section: 'Suggestions',
    type: 'boolean',
    label: 'Prompt audit',
    description:
      'Once a month Claude Code checks what it is told on this Mac, your own instructions and skills and those of the three projects you use most, for rules that are outdated, contradict each other or point at nothing, and lists what it finds under Improvements. It changes nothing. Each folder spends at most Spend per batch, all together at most Spend per week.',
    default: true,
    helper: 'never',
  },
  improveReviewer: {
    group: 'improvements',
    of: 'computer',
    section: 'Suggestions',
    type: 'boolean',
    label: 'Review suggestions',
    description:
      'A reviewer agent judges waiting suggestions in batches and drafts each change it would propose, for you to approve. It changes no file. Each run spends your usage.',
    default: false,
    helper: 'never',
  },
  improveModel: {
    group: 'improvements',
    of: 'computer',
    section: 'Suggestions',
    type: 'choice',
    label: 'Reviewer model',
    description:
      'The model that judges each batch. Sonnet costs about half as much and judges less carefully.',
    default: 'claude-opus-5-5',
    options: [
      { value: 'claude-opus-5-5', label: 'Opus 5.5' },
      { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    ],
    helper: 'never',
  },
  improveBatchMin: {
    group: 'improvements',
    of: 'computer',
    section: 'Batches',
    type: 'number',
    label: 'Batch once this many wait',
    description:
      'The hourly check starts a batch once this many suggestions wait, or once the oldest has waited as long as the next setting says and at least 3 wait.',
    default: 12,
    min: 1,
    max: 100,
    step: 1,
    unit: 'suggestions',
    helper: 'never',
  },
  improveMaxWaitDays: {
    group: 'improvements',
    of: 'computer',
    section: 'Batches',
    type: 'number',
    label: 'Or once the oldest waited',
    description:
      'A batch starts when the oldest waiting suggestion is this old and at least 3 wait.',
    default: 4,
    min: 1,
    max: 60,
    step: 1,
    unit: 'days',
    helper: 'never',
  },
  improveMinHours: {
    group: 'improvements',
    of: 'computer',
    section: 'Batches',
    type: 'number',
    label: 'Hours between batches',
    description: 'No batch starts by itself sooner than this after the last one started.',
    default: 12,
    min: 1,
    max: 168,
    step: 1,
    unit: 'hours',
    helper: 'never',
  },
  improveRunsPerWeek: {
    group: 'improvements',
    of: 'computer',
    section: 'Batches',
    type: 'number',
    label: 'Batches a week',
    description:
      'At most this many batches from Monday to Sunday, yours included; past it, none starts by itself until Monday.',
    default: 4,
    min: 1,
    max: 28,
    step: 1,
    unit: 'batches',
    helper: 'never',
  },
  improveRunUsd: {
    group: 'improvements',
    of: 'computer',
    section: 'Spending',
    type: 'number',
    label: 'Spend per batch',
    description:
      'At list price. A batch stops here and leaves the suggestions it did not reach for the next one; 12 turns and 20 tool calls are its other caps.',
    default: 1.5,
    min: 0.25,
    max: 20,
    step: 0.25,
    unit: 'USD',
    helper: 'never',
  },
  improveBudgetWeekUsd: {
    group: 'improvements',
    of: 'computer',
    section: 'Spending',
    type: 'number',
    label: 'Spend per week',
    description:
      'At list price, every batch from Monday to Sunday. Once reached, none starts by itself until Monday; a batch started by itself never spends more than what is left.',
    default: 5,
    min: 0.5,
    max: 100,
    step: 0.5,
    unit: 'USD',
    helper: 'never',
  },
  improveRunAt: {
    group: 'improvements',
    of: 'computer',
    section: 'Batches',
    type: 'text',
    label: 'Start batches at',
    description:
      'Batches start by themselves only in this hour, so one is ready before your day starts. Empty: any hour.',
    default: '',
    pattern: '^([01][0-9]|2[0-3]):00$',
    maxLength: 5,
    hint: 'a whole hour such as 06:00, or empty for any hour',
    helper: 'never',
  },
  improveApply: {
    group: 'improvements',
    of: 'computer',
    section: 'Applying',
    type: 'boolean',
    label: 'Apply approved changes',
    description:
      'Apply writes the changes you approved to their files (the global instructions, a project’s CLAUDE.local.md, a personal skill, a project section), after checks, with a backup and Undo. Changes to files in a repository become a session to start instead. Off: copy the text.',
    default: false,
    helper: 'never',
  },
  improvePrune: {
    group: 'improvements',
    of: 'computer',
    section: 'Applying',
    type: 'boolean',
    label: 'Prune loop-added rules',
    description:
      'Once a month, or when a file nears its size budget, the reviewer looks again at the rules the loop added that are past their review date, with how often their problem came back and what they cost, and proposes to keep, merge, shorten, move or remove each. You approve each change as in any batch. Rules you wrote yourself are never part of it.',
    default: false,
    helper: 'never',
  },

  // ---------------------------------------------------------------------- vault
  // Whether the vault answers and how long it stays open are the owner's alone: a planted
  // instruction must not reach them (docs/vault.md).
  vault: {
    group: 'vault',
    of: 'computer',
    type: 'boolean',
    label: 'Vault',
    description:
      'Keep logins and 2FA secrets in an encrypted file on this Mac. On, sessions are told of it and run vitrine vault without a permission prompt. Off, the vault answers nothing and its file is left as it is.',
    default: false,
    helper: 'never',
  },
  vaultLockMinutes: {
    group: 'vault',
    of: 'computer',
    type: 'number',
    label: 'Lock the vault after',
    description: 'How long the unlocked vault stays open without use before it locks itself.',
    default: 60,
    min: 1,
    max: 1440,
    step: 1,
    unit: 'minutes',
    helper: 'never',
  },
  vaultBw: {
    group: 'vault',
    of: 'computer',
    type: 'text',
    label: 'Bitwarden command',
    description:
      'Where the bw command is, for the vault’s Vaultwarden accesses. Empty: looked for on PATH and in Homebrew’s folders.',
    default: '',
    pattern: '^/[^\\u0000]*$',
    maxLength: 1024,
    hint: 'an absolute path, such as /opt/homebrew/bin/bw',
    helper: 'never',
  },
  mailboxes: {
    group: 'vault',
    of: 'computer',
    type: 'boolean',
    label: 'Mailboxes',
    description:
      'Let sessions read the mailboxes you add to the vault: every folder and every mail, whole, including sign-in codes and password-reset links. A mailbox in the Global vault is read by every session, one in a project’s vault by that project’s sessions alone. Each read is recorded; nothing is ever sent, moved, deleted or marked read. Off, no session reads any mail.',
    default: false,
    helper: 'never',
  },
  composio: {
    group: 'composio',
    of: 'computer',
    type: 'boolean',
    label: 'Composio',
    description:
      'On, its key can be added and tested here. Off, nothing of Composio runs: no request leaves this Mac for it, and a key kept stays as it is until removed.',
    default: false,
    helper: 'never',
  },
  composioCallsPerHour: {
    group: 'composio',
    of: 'computer',
    type: 'number',
    label: 'Calls a session may make in an hour',
    description:
      'How many calls to connected apps one session may make in an hour before Vitrine refuses more, so a loop cannot spend the month’s calls.',
    default: 120,
    min: 1,
    max: 10000,
    step: 1,
    unit: 'calls',
    helper: 'never',
  },
  composioCallsPerDay: {
    group: 'composio',
    of: 'computer',
    type: 'number',
    label: 'Calls all sessions may make in a day',
    description:
      'How many calls to connected apps all sessions together may make in 24 hours before Vitrine refuses more.',
    default: 2000,
    min: 1,
    max: 100000,
    step: 1,
    unit: 'calls',
    helper: 'never',
  },

  // -------------------------------------------------------------- desktop app
  // Registered by the app on this computer (docs/desktop.md, "The shortcut"). Mac-only, never the
  // helper's or a session's: these keys are taken from every program here.
  panelShortcut: {
    group: 'desktop',
    of: 'computer',
    type: 'text',
    label: 'Shortcut for the needs-you panel',
    description:
      'Shows and hides the panel from any program while the desktop app runs. Click the field and press the new combination: two or more of Ctrl, Option (Alt), Shift and Command (Super), and one key. For F1 to F12, one of them other than Shift is enough.',
    default: '',
    pattern: '^[A-Za-z0-9 ]+(\\+[A-Za-z0-9 ]+)+$',
    maxLength: 64,
    hint: 'a combination of keys, such as Ctrl+Option+Space',
    format: 'shortcut',
    empty: 'Ctrl+Option+Space (Ctrl+Alt+Space on Linux)',
    helper: 'never',
  },
  captureShortcut: {
    group: 'desktop',
    of: 'computer',
    type: 'text',
    label: 'Shortcut for quick capture',
    description:
      'Shows and hides a small box for a prompt from any program while the desktop app runs. Click the field and press the new combination, as for the needs-you panel; the two cannot be the same.',
    default: '',
    pattern: '^[A-Za-z0-9 ]+(\\+[A-Za-z0-9 ]+)+$',
    maxLength: 64,
    hint: 'a combination of keys, such as Ctrl+Option+N',
    format: 'shortcut',
    empty: 'Ctrl+Option+N (Ctrl+Alt+N on Linux)',
    helper: 'never',
  },
  captureTarget: {
    group: 'desktop',
    of: 'computer',
    type: 'choice',
    label: 'Quick capture sends to',
    description:
      'Where the prompt goes unless you choose otherwise in the box. While the Master is off it goes to a new session.',
    default: 'master',
    options: [
      { value: 'master', label: 'The Master' },
      { value: 'session', label: 'A new session in the folder used last' },
    ],
    helper: 'never',
  },
  // Who notifies, and what a notification may answer and show (docs/desktop.md, "Notifications").
  desktopNotifications: {
    group: 'desktop',
    of: 'computer',
    type: 'boolean',
    label: 'Notifications from the desktop app',
    description:
      'While the desktop app runs, it sends the system notifications itself: a click opens the session. Counts once the system lets the app send any, and only with System notifications on (Settings, Sessions).',
    default: true,
    helper: 'never',
  },
  notificationAnswers: {
    group: 'desktop',
    of: 'computer',
    type: 'boolean',
    label: 'Allow and Deny in a notification',
    description:
      'On a Mac a notification about a permission has Allow and Deny when all it asks fits in it: a command, an address or a file to read. A change to a file, anything longer, and what cannot be taken back are answered on its page. On Linux every one is: another program could press the button there.',
    default: true,
    helper: 'never',
  },
  notificationsHide: {
    group: 'desktop',
    of: 'computer',
    type: 'boolean',
    label: 'Hide what a session asks',
    description:
      'The desktop app’s notifications name the session alone, for a screen others can see. They then have no Allow and Deny.',
    default: false,
    helper: 'never',
  },
  // What Open in … starts (docs/desktop.md, "Opening a session's folder").
  editorProgram: {
    group: 'desktop',
    of: 'computer',
    type: 'choice',
    label: 'Editor',
    description:
      'What the desktop app opens a session’s folder, or a file it changed, in. One that is not on this computer counts as the first found.',
    default: FIRST_FOUND,
    options: programs('The first found', EDITORS),
    helper: 'never',
  },
  terminalProgram: {
    group: 'desktop',
    of: 'computer',
    type: 'choice',
    label: 'Terminal',
    description:
      'What the desktop app opens a session’s folder in with Open in terminal. One that is not on this computer counts as the system’s own.',
    default: FIRST_FOUND,
    options: programs('The system’s own', TERMINALS),
    helper: 'never',
  },
  // The app writes and removes its own entry (docs/desktop.md, "Starting at login").
  openAtLogin: {
    group: 'desktop',
    of: 'computer',
    type: 'boolean',
    label: 'Start at login',
    description:
      'The desktop app starts when you log in, with its number in the menu bar and no window. It has to run once after you change this.',
    default: false,
    helper: 'never',
  },
};

export const SETTINGS: SettingDefinition[] = Object.entries(DEFINITIONS).map(
  ([key, definition]) => ({ ...definition, key }) as SettingDefinition,
);

/**
 * Whether the session daemon may notify now: kept beside the settings, where the daemon reads it at
 * each notice, and no setting. The server writes it (src/server/desktop-lease.ts); no page, command
 * or reset does.
 */
export const DAEMON_NOTIFIES: SettingDefinition = {
  key: 'sessionNotifications',
  group: 'sessions',
  of: 'computer',
  type: 'boolean',
  label: 'The session daemon notifies',
  description: 'Off while the desktop app sends the system notifications.',
  default: true,
  helper: 'never',
};

/** One setting's definition, or undefined for a key that is not a setting. */
export function settingOf(key: string): SettingDefinition | undefined {
  return SETTINGS.find((s) => s.key === key);
}
