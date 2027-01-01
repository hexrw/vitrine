// The words of what a team's sessions and its owner write to one another (docs/teams.md, "Messages,
// tasks and reports"): the rows on the team's page, and the dialog that writes one. Loads with those
// two alone.
import type { TeamMessageKind } from '@shared/types';

const sessions = (n: number): string => (n === 1 ? '1 session' : `${n} sessions`);

export const TEAM_MESSAGE = {
  title: 'Messages',
  /** Nobody wrote yet. */
  none: 'Nothing written yet. What you, its lead and its sessions write to one another stands here.',
  you: 'You',
  aSession: 'A session',
  /** To several at once, by how many. */
  all: (n: number) => `all ${n}`,
  /** "You gave a task to Totals", "Cart rewrite wrote to all 3", "Totals reported to Cart rewrite". */
  said: {
    task: 'gave a task to',
    message: 'wrote to',
    report: 'reported to',
  } satisfies Record<TeamMessageKind, string>,

  // --------------------------------------------- what became of it
  typed: 'Delivered',
  typing: 'Being delivered',
  withNext: 'Given with its next prompt',
  waits: 'Waits',
  /** After Waits: the words of src/server/team-post.ts. */
  waitsWhy: {
    working: 'it is working',
    'waits-on-you': 'it waits on you',
    draft: 'something is typed in its box',
    asleep: 'it is asleep',
    starting: 'it is starting',
    elsewhere: 'it runs in another terminal',
    moving: 'it is on its way to another computer',
    behind: 'an earlier message or task comes first',
    'next-prompt': 'it comes with its next prompt',
    turn: 'others come first',
    cap: 'as many sessions run as may at once',
    load: 'this Mac is under load',
    'plan-share': 'the rest of the plan is kept for you',
    'team-paused': 'the team is paused',
    'session-paused': 'the session itself is paused',
  } as Readonly<Record<string, string>>,
  refused: 'Not delivered',
  /** Vitrine stopped in the middle: said in place of Not delivered. */
  unsure: 'It may not have arrived: Vitrine stopped while it was on its way',
  dropped: 'Not given any more',
  droppedWhy: {
    gone: 'its session was removed',
    left: 'it left the team',
    archived: 'it was archived',
    newer: 'a newer report took its place',
  } as Readonly<Record<string, string>>,
  because: (what: string, why: string | null) => (why ? `${what}: ${why}` : what),
  /** What became of one that went to several, for whom: "Delivered (Totals, Tax rates and 2 more)". */
  ofThem: (what: string, names: string) => `${what} (${names})`,
  andMore: (names: string, more: number) => `${names} and ${more} more`,

  more: 'Show all of it',
  less: 'Show less',
  earlier: (n: number) => `Show ${n} earlier`,
} as const;

/** The dialog that writes to a team. */
export const TEAM_SEND = {
  title: (team: string) => `Message ${team}`,
  taskTitle: (team: string) => `Give a task in ${team}`,
  about: 'It reaches the session as a prompt of yours.',
  aboutMany: 'It reaches each session as a prompt of yours.',
  to: 'To',
  everyone: (n: number) => `Everyone (${n})`,
  lead: 'lead',
  nobody: 'Nobody in this team can be written to: its sessions are archived, or it has none.',
  text: 'Message',
  taskText: 'Task',
  /** Shown once little of it is left. */
  left: (n: number) => (n === 1 ? '1 character left' : `${n} characters left`),
  asTask: 'Give it as a task',
  asTaskAbout: 'It stands on the session’s card until the session says it is done.',
  asTaskOne: 'A task is for one session: choose it above.',
  wake: (n: number) => (n === 1 ? 'Wake it too' : 'Wake them too'),
  /** `n` of the `of` it goes to sleep. */
  wakeAbout: (n: number, of: number) => {
    if (of === 1) return 'It sleeps. Not woken, it gets this once it runs again.';
    return n === 1
      ? 'One of them sleeps. Not woken, it gets this once it runs again.'
      : `${n} of them sleep. Not woken, they get this once they run again.`;
  },
  /** What will happen, a line for each. */
  plan: 'What happens',
  will: {
    now: 'Delivered now',
    woken: 'Woken for it',
    asleep: 'Asleep: delivered once it runs again',
    working: 'Works: delivered once its turn ends',
    needs: 'Waits on you: delivered once that is answered',
    starting: 'Starting: delivered once it is ready',
    elsewhere: 'Runs in another terminal: delivered once it is back here',
    moving: 'On its way to another computer: waits until that ends',
    paused: 'The team is paused: delivered once it goes on',
    behind: 'Its task is still open: given once that is done',
  },
  send: 'Send',
  giveTask: 'Give the task',
  cancel: 'Cancel',
  failed: 'The message was not sent',
  /** After it was sent, the lines below it saying what became of each. */
  sentOne: (title: string) => `Sent to ${title}`,
  sentMany: (n: number) => `Sent to ${sessions(n)}`,
  taskGiven: (title: string) => `Task for ${title}`,
  sentNow: (n: number) => `${n} delivered now`,
  sentWoken: (n: number) => `${n} woken for it`,
  sentWaits: (n: number) => (n === 1 ? '1 gets it later' : `${n} get it later`),
  show: 'Show',
} as const;
