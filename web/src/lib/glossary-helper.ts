// The helper's panel: its words, loaded with the panel. Its name and the button that opens it
// are in glossary.ts (HELPER, ASK_HELPER), since they show on every page.
import type { HelperSessionState } from '@shared/types';
import { ASKING } from './glossary';

export const HELPER_TEXT = {
  title: 'Helper',
  label: 'Message the helper',
  placeholder: 'Find a session, open a page, change a setting…',
  send: 'Send',
  stop: 'Stop',
  close: 'Close the helper',
  newConversation: 'New conversation',
  earlier: 'Earlier conversations',
  noEarlier: 'No earlier conversations yet.',
  /** Under the list: helperKeepDays. */
  earlierKept: (days: number) =>
    `Kept for ${days === 1 ? '1 day' : `${days} days`} without use, then deleted.`,
  earlierItem: (title: string, when: string) => `${title || 'Untitled'} · ${when}`,
  continue: 'Continue it',
  keepThis: 'Keep this one',
  thinking: 'Thinking…',
  undo: 'Undo',
  undone: 'Undone',
  keys: 'Enter sends, Shift+Enter adds a line',
  keysAnswering: 'Enter keeps it to send when this answer ends; Esc stops the answer',
  /** A message written while an answer is being written: it goes when the answer ends. */
  waiting: 'Sends when this answer ends:',
  editWaiting: 'Edit',
  editWaitingLabel: 'Edit the waiting message',
  withdrawWaiting: 'Withdraw',
  withdrawWaitingLabel: 'Withdraw the waiting message',
  oneWaiting: 'One message is already waiting; edit or withdraw it first.',
  /** The quiet line at the head of a conversation: how it began. */
  startedFresh: (minutes: number) => `New conversation after ${minutes} quiet minutes`,
  startedSummary: (minutes: number) =>
    `New conversation after ${minutes} quiet minutes, with a summary of the earlier one`,
  startedNew: 'New conversation',
  startedContinued: 'An earlier conversation, continued',
  earlierLink: (when: string) => `Earlier conversation, ${when}`,
  /** Under the last message once the quiet time has passed. */
  freshNext: (minutes: number) =>
    `Quiet for over ${minutes} minutes: your next message starts a new conversation.`,
  freshNextSummary: (minutes: number) =>
    `Quiet for over ${minutes} minutes: your next message starts a new conversation, with a summary of this one.`,
  empty: 'Ask about your sessions, or tell it what to change.',
  suggestions: [
    'Which sessions need me?',
    'What is running right now?',
    "What's on my To do?",
    'What can you do?',
  ],
  /** The same while no session exists yet, when the first three would all find nothing. */
  firstSuggestions: [
    'How do I start a session?',
    'How do I bring in older sessions?',
    'How do I use Vitrine on my phone?',
    'What can you do?',
  ],
  cut: 'Cut off when the server restarted. Ask again.',
  stopped: 'Stopped.',
  failed: 'No answer',
  today: (cost: string, cap: string) => `${cost} of ${cap} today`,
  /** The tooltip of the line above: what the cap is and where it is changed. */
  todayHint: (cap: string) =>
    `The helper may spend ${cap} a day at list price; past it, it waits for tomorrow. Change it in Settings, Helper, Daily limit.`,
  model: (name: string) => name.charAt(0).toUpperCase() + name.slice(1),
  limitWarning: 'Close to your Claude usage limit.',
  limitReached: (at: string | null) =>
    at
      ? `Your Claude usage limit is reached; it resets at ${at}.`
      : 'Your Claude usage limit is reached.',
  capReached: (cap: string) =>
    `Today's limit of ${cap} is used up; the helper answers again tomorrow.`,
  offline: 'The helper cannot be reached. It tries again by itself.',
  /** A setting it changed, for the line under the answer. */
  changed: (label: string, before: string, after: string) => `${label}: ${before} → ${after}`,
  /** What a card proposes and its button. */
  card: {
    newSession: 'New session',
    newSessionButton: 'Open New session',
    resume: 'Resume',
    resumeButton: 'Resume…',
    wake: 'Wake',
    wakeButton: 'Wake it',
    stop: 'Stop',
    stopButton: 'Stop it',
    done: { wake: 'Woken', stop: 'Stopped' },
    failed: 'Did not work',
    project: 'Project',
    folder: 'Folder',
    newWorktreeIn: (folder: string) => `A new worktree in ${folder}`,
    ticket: 'Ticket',
    titleField: 'Title',
    prompt: 'First message',
    nothingYet: 'Nothing has started; you decide.',
  },
  /** A proposed change to a project's sections. */
  sectionCard: {
    title: {
      add: (name: string, project: string) => `Add the section ${name} to ${project}`,
      change: (name: string, project: string) => `Change the section ${name} of ${project}`,
      remove: (name: string, project: string) => `Remove the section ${name} from ${project}`,
    },
    label: {
      Section: 'Section',
      Title: 'Title',
      Asks: 'It asks',
      On: 'On',
      Instructions: 'Instructions',
    } as Record<string, string>,
    reach: 'Once applied, every session of the project is told these at its start.',
    button: { add: 'Add section', change: 'Apply the change', remove: 'Remove section' },
    open: 'Open the project’s sections',
    nothingYet: 'Nothing has changed; you decide.',
    failed: 'Could not change the section',
  },
  openRow: (title: string) => `Open ${title}`,
} as const;

/** A session's state, as the rows show it. */
export const HELPER_STATE: Record<HelperSessionState, string> = {
  running: 'Running',
  'needs-you': ASKING,
  sleeping: 'Sleeping',
  ended: 'Ended',
};

/** What a tool did, as one quiet line ("Looked through 38 sessions"). */
export const HELPER_STEP = {
  find_sessions: (count: number | null, subject: string | null) =>
    subject
      ? `Searched sessions for “${subject}”${count === null ? '' : `: ${plural(count, 'match', 'matches')}`}`
      : `Looked through ${plural(count ?? 0, 'session', 'sessions')}`,
  get_session: (subject: string | null) => `Read up on ${subject ? `“${subject}”` : 'a session'}`,
  open_page: (subject: string | null) => `Opened ${subject ?? 'a page'}`,
  list_settings: (count: number | null) => `Read ${plural(count ?? 0, 'setting', 'settings')}`,
  change_settings: (count: number | null) => `Changed ${plural(count ?? 0, 'setting', 'settings')}`,
  reset_settings: (count: number | null) => `Reset ${plural(count ?? 0, 'setting', 'settings')}`,
  undo_last_change: 'Undid the last change',
  propose_new_session: 'Proposed a new session',
  propose_session_action: (subject: string | null) =>
    `Proposed an action on ${subject ? `“${subject}”` : 'a session'}`,
  list_projects: (count: number | null) =>
    `Looked through ${plural(count ?? 0, 'project', 'projects')}`,
  list_todo: (count: number | null) => `Read To do: ${count ?? 0} open`,
  list_inbox: (count: number | null) =>
    `Read the Inbox: ${plural(count ?? 0, 'notification', 'notifications')}`,
  create_reminder: (subject: string | null) =>
    subject === 'event' ? 'Made an event' : 'Made a reminder',
  mark_inbox: (count: number | null, subject: string | null) =>
    `${subject === 'dismiss' ? 'Dismissed' : 'Marked read'} ${plural(count ?? 0, 'notification', 'notifications')}`,
  list_skills: (count: number | null) => `Looked through ${plural(count ?? 0, 'skill', 'skills')}`,
  list_plugins: (count: number | null) =>
    `Looked through ${plural(count ?? 0, 'plugin', 'plugins')}`,
  usage_summary: (count: number | null) =>
    `Read the usage: ${plural(count ?? 0, 'session', 'sessions')} used the most`,
  list_project_sections: (count: number | null, subject: string | null) =>
    `Read ${plural(count ?? 0, 'section', 'sections')}${subject ? ` of ${subject}` : ''}`,
  propose_section_change: (subject: string | null) =>
    `Proposed a change to ${subject ? `“${subject}”` : 'a section'}`,
  usage_now: (count: number | null) =>
    `Looked at what ${plural(count ?? 0, 'working session', 'working sessions')} use`,
  search_guide: (count: number | null, subject: string | null) =>
    `Searched the guide${subject ? ` for “${subject}”` : ''}: ${plural(count ?? 0, 'page', 'pages')}`,
  read_guide: (subject: string | null) => `Read the guide: ${subject ? `“${subject}”` : 'a page'}`,
  other: (tool: string) => `Used ${tool}`,
  failed: (line: string) => `${line} (refused)`,
} as const;

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
}
