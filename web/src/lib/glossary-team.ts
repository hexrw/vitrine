// The words of teams (docs/teams.md): sessions that work on one goal, with one lead at most. "Team"
// is the one word for them; "group" stays the owner's folder inside a project (GROUPS). Loads with
// the Sessions list and the team's page.
import type { TeamMember, TeamWord } from '@shared/types';

const sessions = (n: number): string => (n === 1 ? '1 session' : `${n} sessions`);

export const TEAM = {
  /** The New session field, the Filters menu's part. */
  team: 'Team',
  /** At the right of a lead's card, and in the bar's chip. */
  lead: 'lead',
  leadAbout: 'Leads the team',

  // ------------------------------------------------ the list
  menuFor: (name: string) => `Team ${name}`,
  /** On a team's heading: how many of its sessions work now, and how many say they are blocked. */
  working: (n: number, of: number) => {
    if (of === 0) return 'no sessions';
    return n === 0 ? sessions(of) : `${n} of ${of} working`;
  },
  /** The same beside what is blocked, where the name needs the room. */
  workingShort: (n: number) => `${n} working`,
  blocked: (n: number) => `${n} blocked`,
  /** The rows in none, under the teams when the list is not grouped otherwise. */
  rest: 'In no team',
  /** Under a team's heading with no row of its own. */
  empty: 'No sessions yet',
  /** After it, where teams are arranged (Advanced mode). */
  emptyHow: 'Drag one here, or choose Add to team in its menu.',
  allAbove: 'Its sessions are under Needs you.',
  /** The View menu's switch. */
  first: 'Teams first',
  firstNote: 'Each team’s sessions stand under its name, before the projects.',
  /** The Filters menu and its chip: a team by its name, or none. */
  inNone: 'In no team',
  anyTeam: 'All sessions',
  endedFilter: 'A team that ended',
  /** A member's own word on its work, on its row and on the team's page. */
  word: { on: 'On it', blocked: 'Blocked', done: 'Done' } satisfies Record<TeamWord, string>,
  said: (word: string, words: string | null) => (words ? `${word}: ${words}` : word),

  // ----------------------------------------------- the menus
  addTo: 'Add to team',
  newTeam: 'New team…',
  takeOut: 'Take out of team',
  makeLead: 'Make lead',
  ofGroup: 'Make a team of this group',
  open: 'Open the team',
  /** The same in a row's Open elsewhere. */
  openInMenu: 'Its team',
  newIn: 'New session in it',
  rename: 'Rename team',
  end: 'End team',
  endNote: 'Its sessions stay and go on as they are',
  bringBack: 'Bring it back',
  /** Writing to it (docs/teams.md, "Messages, tasks and reports"). */
  message: 'Message…',
  messageTeam: 'Message team…',
  giveTask: 'Give a task…',
  /** Nothing starts by itself in it. */
  pause: 'Pause',
  pauseTeam: 'Pause team',
  pauseNote: 'Nothing starts by itself in it; what works goes on to its end',
  goOn: 'Go on',
  goOnNote: 'What waited starts as usual',
  /** The same for all its sessions as for several chosen ones on the list. */
  stopAll: (n: number) => `Stop all (${n})…`,
  archiveAll: (n: number) => `Archive all (${n})…`,
  /** On its heading in the list and in the open session's chip, beside its counts. */
  paused: 'paused',
  /** A row's handle where it can go into a team. */
  drag: 'Drag into a team',
  leadOnTop: 'A lead stands first in its team',
  dropInto: (name: string) => `Add to ${name}`,

  // ----------------------------------------------- the palette
  palette: (name: string) => `Open team ${name}`,
  paletteWords: 'team teammates lead members group sessions',
  newWords: 'make create team group sessions together lead',
  paletteMessage: (name: string) => `Message team ${name}…`,
  messageWords: 'write tell send task teammates everyone all lead',

  // ------------------------------------------------ what happened
  added: (n: number, team: string) => `Added ${sessions(n)} to ${team}`,
  takenOut: (n: number, team: string) => `Took ${sessions(n)} out of ${team}`,
  takenOutMany: (n: number) => `Took ${sessions(n)} out of their teams`,
  nowLeads: (title: string, team: string) => `${title} leads ${team}`,
  made: (name: string) => `Made the team ${name}`,
  ended: (name: string) => `Ended the team ${name}`,
  back: (name: string) => `${name} is back`,
  undo: 'Undo',
  /** Undo on the Inbox's notice that a session made one. */
  undone: 'The team has ended. Its sessions go on',
  failed: 'The team could not be changed',
  interrupted: (n: number) => `Interrupted ${sessions(n)}`,
  notMade: 'The team could not be made',

  // ------------------------------------------------ the dialogs
  askAdd: (n: number, title: string, team: string) =>
    n === 1 ? `Add “${title}” to ${team}?` : `Add ${n} sessions to ${team}?`,
  askAddBody: 'Its row stands under the team’s name. Nothing else about it changes.',
  /** `n` of the `of` sessions are in another team now. */
  askMoves: (n: number, of: number) => {
    if (of === 1) return 'A session is in one team at a time: it leaves the team it is in.';
    const who =
      n === of
        ? 'they leave the teams they are'
        : n === 1
          ? 'one of them leaves the team it is'
          : `${n} of them leave the teams they are`;
    return `A session is in one team at a time: ${who} in.`;
  },
  add: 'Add',
  cancel: 'Cancel',
  newTitle: 'New team',
  newAbout: 'Sessions that work on one goal. Their rows stand together, first in the list.',
  /** Who it starts with: one session leads it, of several the owner says which. */
  newOf: (n: number, title: string) =>
    n === 1
      ? `“${title}” starts in it, as its lead.`
      : `${sessions(n)} start in it. Make lead in a session’s menu says which leads.`,
  name: 'Name',
  goal: 'Goal',
  goalHint: 'What the team should get done. Optional.',
  make: 'Make team',
  /** New session's field. */
  none: 'None',
  newName: 'Name of the new team',
  newLeads: 'The session starts it and leads it.',
  teamAbout: 'The team the session starts in',
} as const;

/** The team's own page, /team/<id>. */
export const TEAM_PAGE = {
  crumb: 'Team',
  editGoal: 'Change the goal',
  addGoal: 'Add a goal',
  editName: 'Rename team',
  save: 'Save',
  cancel: 'Cancel',
  /** Under the name. */
  madeByOwner: 'Made by you',
  madeByMaster: 'Made by the master',
  madeBySession: (title: string | null) => (title ? `Made by ${title}` : 'Made by a session'),
  /** Beside it, how it goes: on the page a bare count would leave open whether any works. */
  working: (n: number, of: number) => {
    if (of === 0) return 'No sessions';
    if (n === 0) return of === 1 ? 'Not working now' : `None of ${of} working`;
    return `${n} of ${of} working`;
  },
  /** The sections, what wants a look first. */
  waits: 'Needs you',
  blocked: 'Blocked',
  others: 'The others',
  members: 'Sessions',
  past: 'No longer in it',
  empty: 'No sessions in it yet. Add some that already run, or start a new one in it.',
  /** Where teams are not arranged (the simple mode). */
  emptyNew: 'No sessions in it yet. Start a new one in it.',
  add: 'Add sessions…',
  newSession: 'New session',
  addTitle: (name: string) => `Add sessions to ${name}`,
  addAbout: 'A session is in one team at a time: one from another team leaves it.',
  addFind: 'Find a session',
  addNone: 'No other session here',
  addNoMatch: 'No session matches',
  addChosen: (n: number) => (n === 0 ? 'Add' : `Add ${n}`),
  addFull: (most: number) => `A team has ${most} sessions at most (Settings, Sessions: Teams).`,
  inTeam: (name: string) => `in ${name}`,
  menuOf: (title: string) => `Actions for ${title}`,
  /** While it is paused, first on the page: by whom, and what that means. */
  pausedByYou: 'Paused by you',
  pausedByLead: (why: string | null) => (why ? `Paused by its lead: ${why}` : 'Paused by its lead'),
  pausedByBudget: 'Paused: its budget for today is used',
  pausedMeans:
    'Nothing starts by itself in its sessions: messages, wake-ups and routines wait. What works now goes on to its end.',
  budgetMeans: (spent: string | null) =>
    `${spent ? `Its sessions spent ${spent} by themselves today. ` : ''}It goes on by itself tomorrow, or once the budget is raised or taken away.`,
  toLimits: 'Go to its limits',
  interrupt: 'Interrupt what works now',
  interruptAbout: 'Sends Esc to each that works; they keep what they have done',
  /** Before stopping all its sessions. */
  stopTitle: (n: number, name: string) =>
    n === 1 ? `Stop 1 session of ${name}?` : `Stop ${n} sessions of ${name}?`,
  stopBody:
    'Each that runs is put to sleep, one that works in the middle of its turn. Nothing is deleted: Wake, or a prompt sent to one, has it go on.',
  stop: (n: number) => `Stop ${n}`,
  /** A member's lines. */
  task: 'Task',
  /** Before its own word on it, when it added nothing: On it, Done. */
  says: 'Says',
  lastWords: 'Last wrote',
  gone: 'Its session is no longer in the list',
  /** Why one left. */
  left: {
    owner: 'Taken out by you',
    self: 'Left by itself',
    moved: 'Moved to another computer',
    dissolved: 'The team ended',
    'other-team': 'Went to another team',
  } satisfies Record<NonNullable<TeamMember['leftWhy']>, string>,
  leftPlain: 'Left',
  /** An ended team. */
  endedTitle: 'This team has ended',
  endedOn: (when: string) => `It ended ${when}. Its sessions went on by themselves.`,
  atTheEnd: 'Who was in it',
  /** With teams switched off. */
  offTitle: 'Teams are off',
  offBody: 'Sessions stand under their projects. Switch teams on in Settings, Sessions.',
  offSettings: 'Open Settings',
  sessionsLink: 'All sessions',
} as const;

/** What a team costs and its two limits, one group on its page. Costs are always at list price. */
export const TEAM_COST = {
  title: 'Cost and limits',
  /** Where cost is switched off, and on a team that has ended. */
  limitsOnly: 'Limits',
  costOnly: 'Cost',
  listPrice:
    'At list price, from the day each session joined. On a Claude plan it is a measure of use, not what you pay.',
  today: 'Today',
  since: 'Since it began',
  share: 'Part of all use here in the last 7 days',
  shareUnder: 'under 1%',
  byItself: 'By itself today',
  byItselfAbout: 'In turns you did not start: what the budget counts',
  ofBudget: (spent: string, budget: string) => `${spent} of ${budget}`,
  /** Each session's part, folded. */
  bySession: 'By session',
  memberCost: (today: string, since: string) => `${today} today, ${since} in all`,
  budget: 'Budget for a day',
  budgetAbout:
    'Once its sessions spent it by themselves, the team pauses until tomorrow. A prompt of yours is never held.',
  budgetUnit: 'US dollars',
  budgetNone: 'No budget',
  budgetValue: (usd: string) => `${usd} a day`,
  running: 'Started sessions at once',
  runningAbout: (each: number) =>
    `How many sessions that its sessions started run at the same time. Settings allows ${each} for each session.`,
  runningUnit: 'sessions',
  runningNone: 'As in Settings',
  runningValue: (n: number) => (n === 1 ? '1 at once' : `${n} at once`),
  saved: 'Limits saved',
  failed: 'The limits could not be changed',
} as const;
