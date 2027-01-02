// What the owner turns on and off of the system notifications, kind by kind (the setting
// notifyKinds; docs/notifications.md). The first six groups are on until the owner says otherwise.
// The others take what the Inbox gets and tell it on the system too, and are off. For the settings
// registry, the server and the page; plain data only.
import type { NoticeKind } from './types.ts';

export interface NoticeGroup {
  id: Exclude<NoticeKind, 'waiting' | 'test'>;
  label: string;
  /** One line: what it tells. */
  description: string;
  on: boolean;
  /** The Inbox kinds it tells (src/shared/inbox-kinds.ts); absent for what is no Inbox notification. */
  inbox?: readonly string[];
}

export const NOTICE_GROUPS: readonly NoticeGroup[] = [
  {
    id: 'question',
    label: 'Questions',
    description: 'A session asks you something, has a plan for you, or waits in a dialog.',
    on: true,
  },
  {
    id: 'permission',
    label: 'Permission prompts',
    description: 'A session waits for you to allow or deny something.',
    on: true,
  },
  {
    id: 'blocked',
    label: 'Blocked sessions',
    description: 'A session cannot go on with something, and what lifts it.',
    on: true,
    inbox: ['blocked'],
  },
  {
    id: 'finished',
    label: 'Finished turns',
    description: 'A session ends its turn after working 45 seconds or more.',
    on: true,
  },
  {
    id: 'again',
    label: 'Still waiting',
    description: 'Reminds you once of what you have not answered.',
    on: true,
  },
  {
    id: 'computer',
    label: 'Linked computers',
    description: 'Something begins to wait on a linked computer while you are at this one.',
    on: true,
  },
  {
    id: 'limits',
    label: 'Limits and heavy use',
    description: 'A plan limit, a daily budget that is used up, or a session that uses far more.',
    on: false,
    inbox: ['plan-limit', 'plan-held', 'helper-limit', 'master-limit', 'heavy-use'],
  },
  {
    id: 'routines',
    label: 'Routines',
    description: 'A routine’s run ended, failed or waits for you, or the routine paused itself.',
    on: false,
    inbox: [
      'routine-finished',
      'routine-failed',
      'routine-waiting',
      'routine-paused',
      'routine-missed',
      'routine-proposed',
    ],
  },
  {
    id: 'reminders',
    label: 'Reminders and events',
    description: 'A reminder came due, an event starts, or a session asked to have you told.',
    on: false,
    inbox: ['reminder-due', 'event-start', 'wake-owner'],
  },
  {
    id: 'stopped',
    label: 'Stopped or held back',
    description: 'A session stopped, was not carried on, or waited for something in vain.',
    on: false,
    inbox: [
      'long-stopped',
      'after-sleep',
      'wake-held',
      'wake-limit',
      'wake-nothing',
      'start-held',
      'mac-slept',
    ],
  },
  {
    id: 'teams',
    label: 'Teams',
    description: 'A team was made, paused or writes a lot, or one session wrote to another.',
    on: false,
    inbox: ['team-made', 'team-limit', 'team-paused', 'session-sent'],
  },
  {
    id: 'messages',
    label: 'What a session tells you',
    description: 'A note a session or a script sends with vitrine notify.',
    on: false,
    inbox: ['note', 'done', 'problem'],
  },
  {
    id: 'vitrine',
    label: 'Vitrine itself',
    description: 'The session daemon started again, or sessions were resumed after a restart.',
    on: false,
    inbox: ['daemon', 'resumed'],
  },
];

export const NOTICES_ON: readonly string[] = NOTICE_GROUPS.filter((g) => g.on).map((g) => g.id);

/** Whether the owner wants one of this kind; `chosen` is the setting, its default when absent. */
export function noticeOn(kind: NoticeKind, chosen: readonly string[] = NOTICES_ON): boolean {
  if (kind === 'test') return true;
  return chosen.includes(kind === 'waiting' ? 'question' : kind);
}

/** The kind an Inbox notification is told as; null for one the system never tells. */
export const noticeKindOf = (inboxKind: string): NoticeGroup['id'] | null =>
  NOTICE_GROUPS.find((g) => g.inbox?.includes(inboxKind))?.id ?? null;
