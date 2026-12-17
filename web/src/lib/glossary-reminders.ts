// The words of reminders and events: the agenda, To do's Reminders, the Remind me dialog, the rows'
// actions (docs/scheduling.md, "Reminders and events"). One word per thing: a reminder is
// something for the owner to do (To do), an event something that happens (the Inbox).
import type { ReminderEntry } from '@shared/types';
import type { AgendaGroupKey, ReminderAction, RepeatChoice } from './agenda';
import type { CalendarView, LayerId } from './calendar';

export const AGENDA_PAGE = 'Agenda';
export const REMIND_ME = 'Remind me…';
/** What the palette finds them by. */
export const REMINDER_PALETTE_WORDS = {
  remindMe: 'reminder event remind later schedule calendar todo',
  agenda: 'calendar reminders events upcoming schedule due planned',
  calendar: 'calendar agenda month week day reminders events wake-ups schedule planned',
} as const;

export const REMINDERS = {
  page: AGENDA_PAGE,
  pageWords: REMINDER_PALETTE_WORDS.agenda,
  description: 'What is coming: reminders for you to do and events that happen.',
  todoSection: 'Reminders',
  remindMe: REMIND_ME,
  remindMeWords: REMINDER_PALETTE_WORDS.remindMe,
  newEvent: 'New event…',
  openCalendar: 'Calendar',
  empty: 'Nothing coming. Remind me… makes a reminder or an event.',
  groups: {
    overdue: 'Overdue',
    today: 'Today',
    tomorrow: 'Tomorrow',
    week: 'This week',
    later: 'Later',
  } satisfies Record<AgendaGroupKey, string>,
  kinds: { reminder: 'Reminder', event: 'Event' } as const,
  actions: {
    done: 'Done',
    snooze: 'Snooze',
    edit: 'Edit',
    open: 'Open',
    cancel: 'Cancel',
  } satisfies Record<ReminderAction, string>,
  cancelWhat: (e: Pick<ReminderEntry, 'kind' | 'repeat'>) =>
    `${e.kind === 'event' ? 'Cancel the event' : 'Cancel the reminder'}${e.repeat ? ' and its repeats' : ''}`,
  snooze: {
    '10m': '10 minutes',
    '1h': '1 hour',
    evening: 'This evening',
    morning: 'Tomorrow morning',
    pick: 'Pick a time…',
  } as const,
  state: {
    due: (when: string) => `Due ${when}`,
    upcoming: (when: string) => when,
    snoozed: (when: string) => `Snoozed until ${when}`,
    started: (when: string) => `Started ${when}`,
  },
  late: {
    asleep: 'came late: the Mac was asleep',
    down: 'came late: Vitrine was not running',
  } as const,
  madeBySession: (title: string) => `made by session ${title}`,
  madeByHelper: 'made by the helper',
  about: (title: string) => `about ${title}`,
  allDay: 'all day',
  keys: 'D done, S snooze, E edit, Delete cancel',
  toast: {
    made: (kind: 'reminder' | 'event', when: string) =>
      `${kind === 'event' ? 'Event' : 'Reminder'} set for ${when}`,
    done: 'Marked done',
    snoozed: (when: string) => `Snoozed until ${when}`,
    cancelled: 'Cancelled',
    saved: 'Saved',
  },
  dialog: {
    title: 'Remind me',
    editTitle: (kind: 'reminder' | 'event') =>
      kind === 'event' ? 'Edit the event' : 'Edit the reminder',
    description: 'Type what and when in one line, or fill in the details.',
    quickLabel: 'What and when',
    quickPlaceholder: 'tomorrow 9 Review the release notes',
    understood: 'Understood as',
    linked: (title: string) => `Linked to session ${title}`,
    details: 'Details',
    kind: 'Kind',
    titleLabel: 'Title',
    notes: 'Notes',
    date: 'Date',
    time: 'Time',
    end: 'Ends at',
    allDay: 'All day',
    repeat: 'Repeats',
    notice: 'Notify',
    link: 'Link',
    linkPlaceholder: 'https://…',
    save: 'Save',
    cancel: 'Close',
    pickTitle: 'Snooze until',
    pickSave: 'Snooze',
  },
  repeat: {
    none: 'Does not repeat',
    day: 'Every day',
    weekdays: 'Every weekday',
    week: 'Every week',
    month: 'Every month',
    year: 'Every year',
  } satisfies Record<RepeatChoice, string>,
  notice: (minutes: number) =>
    minutes === 0
      ? 'At the start'
      : minutes === 1440
        ? 'A day before'
        : minutes === 60
          ? '1 hour before'
          : `${minutes} minutes before`,
} as const;

export const CALENDAR_PAGE = 'Calendar';

/** The Calendar page: its views, header, layers and grids. */
export const CALENDAR = {
  page: CALENDAR_PAGE,
  pageWords: REMINDER_PALETTE_WORDS.calendar,
  description:
    'Reminders, events, sessions’ wake-ups and routine runs as an agenda, a month, a week or a day.',
  views: {
    agenda: AGENDA_PAGE,
    month: 'Month',
    week: 'Week',
    day: 'Day',
  } satisfies Record<CalendarView, string>,
  /** The week on a phone: three days from the one shown. */
  threeDays: '3 days',
  view: 'View',
  today: 'Today',
  previous: 'Previous',
  next: 'Next',
  layers: 'Layers',
  layer: {
    reminders: 'Reminders and events',
    wakeUps: 'Wake-ups',
    routineRuns: 'Routine runs',
    expiry: 'Action items’ expiry',
  } satisfies Record<LayerId, string>,
  more: (n: number) => `+${n} more`,
  allDay: 'All day',
  now: 'Now',
  overdue: 'Overdue',
  repeats: 'Repeats',
  wakes: (title: string) => `Wakes ${title}`,
  routineRun: (name: string) => `Routine ${name}`,
  comingRun: 'Coming run',
  expires: (text: string) => `Expires: ${text}`,
  newAt: (when: string) => `New entry at ${when}`,
  newOn: (day: string) => `New entry on ${day}`,
  newAllDay: (day: string) => `New all-day event on ${day}`,
  entries: (n: number) => (n === 1 ? '1 entry' : `${n} entries`),
  keys: 'Arrow keys move, Enter opens, T today, P and N the period, A, M, W and D the views, C a new entry',
} as const;
