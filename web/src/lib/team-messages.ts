// What a team's sessions and its owner write to one another, on its page and in the dialog that
// writes one (docs/teams.md, "Messages, tasks and reports"): one press as one row, what became of it
// in words, who can be written to, and what will happen to a message for each of them before it is
// sent. The server's words for why one waits are in src/server/team-post.ts and
// src/core/team-messages.ts; one this page does not know is left out. Plain data in, plain data out.
import { type ColdRule, coldSend } from '@shared/cold-send';
import type { HostedSession, TeamMember, TeamMessage, TeamMessageKind } from '@shared/types';
import { coldWords } from './context';
import { TEAM_MESSAGE, TEAM_SEND } from './glossary-team-messages';
import { hostedTitle, shortName } from './hosted';
import { isArchived } from './lifecycle';
import type { Shape } from './state-shape';
import { stateOf } from './terminal-list';

/** The most characters of one (src/core/team-messages.ts). */
export const TEXT_MAX = 4_000;
/** How many rows the page shows before Show earlier. */
export const FIRST_ROWS = 5;

// ------------------------------------------------------------------ the page's rows

/** One press or command: to one session, or the same text to several. */
export interface MessageRow {
  /** The batch: what it is known by. */
  id: string;
  kind: TeamMessageKind;
  from: string;
  to: string;
  text: string;
  at: number;
  /** Its mark in the gutter: it got there, is still on its way, did not, or is given no more. */
  /** Null once all of it is delivered: a tick would read as the task being done. */
  shape: Shape | null;
  /** What became of it: a line for all it went to, or one for each that differs. */
  outcomes: string[];
}

/** What became of one message, in words: "Waits: it is asleep". */
export function outcomeWords({ state, why }: Pick<TeamMessage, 'state' | 'why'>): string {
  const M = TEAM_MESSAGE;
  const known = (words: Readonly<Record<string, string>>) =>
    why !== null && Object.hasOwn(words, why) ? (words[why] ?? null) : null;
  switch (state) {
    case 'typed':
      return M.typed;
    case 'typing':
      return M.typing;
    case 'with-next':
      return M.withNext;
    case 'waits':
      return M.because(M.waits, known(M.waitsWhy));
    case 'dropped':
      return M.because(M.dropped, known(M.droppedWhy));
    case 'refused':
      if (why === 'unsure') return M.unsure;
      // A sentence of the server's, never a bare word of its own.
      return M.because(M.refused, why?.includes(' ') ? why : null);
    default:
      return '';
  }
}

/** The worst of what became of it leads: not typed, then on its way, then given up. */
const SHAPES: readonly [Shape, readonly TeamMessage['state'][]][] = [
  ['failed', ['refused']],
  ['idle', ['waits', 'typing']],
  ['asleep', ['dropped']],
];

const shapeOf = (messages: readonly TeamMessage[]): Shape | null =>
  SHAPES.find(([, states]) => messages.some((m) => states.includes(m.state)))?.[0] ?? null;

const named = (title: string | null): string => (title ? shortName(title) : TEAM_MESSAGE.aSession);

/** "Totals, Tax rates and 3 more". */
function namesOf(messages: readonly TeamMessage[]): string {
  const names = messages.map((m) => named(m.to.title));
  if (names.length <= 3) return names.join(', ');
  return TEAM_MESSAGE.andMore(names.slice(0, 2).join(', '), names.length - 2);
}

/** The messages as rows, in the order they came (the newest first): one press is one row. */
export function messageRows(messages: readonly TeamMessage[]): MessageRow[] {
  const batches = new Map<string, TeamMessage[]>();
  for (const m of messages) batches.set(m.batch, [...(batches.get(m.batch) ?? []), m]);
  return [...batches].flatMap(([id, all]) => {
    const [first] = all;
    if (!first) return [];
    const by = new Map<string, TeamMessage[]>();
    for (const m of all) {
      const words = outcomeWords(m);
      if (words) by.set(words, [...(by.get(words) ?? []), m]);
    }
    return [
      {
        id,
        kind: first.kind,
        from: first.from.by === 'owner' ? TEAM_MESSAGE.you : named(first.from.title),
        to: all.length === 1 ? named(first.to.title) : TEAM_MESSAGE.all(all.length),
        text: first.text,
        at: first.createdAt,
        shape: shapeOf(all),
        outcomes:
          by.size === 1
            ? [...by.keys()]
            : [...by].map(([words, of]) => TEAM_MESSAGE.ofThem(words, namesOf(of))),
      },
    ];
  });
}

/** Too long to stand whole in a row: it is folded, with a way to all of it. */
export const isLongText = (text: string): boolean =>
  text.length > 280 || text.split('\n').length > 4;

// ------------------------------------------------------------------ writing one

/** Everyone, its lead, or one session by its hosted id. */
export type SendTo = 'all' | 'lead' | { hostedId: string };

export interface Reachable {
  member: TeamMember;
  session: HostedSession;
}

/** Who can be written to: those in it that are not put away, the lead first. */
export function reachable(
  members: readonly TeamMember[],
  sessions: readonly HostedSession[],
): Reachable[] {
  const by = new Map(sessions.map((s) => [s.id, s]));
  const all = members.flatMap((member) => {
    const session = by.get(member.hostedId);
    return session && !isArchived(session) ? [{ member, session }] : [];
  });
  const lead = (r: Reachable) => r.member.role === 'lead';
  return [...all.filter(lead), ...all.filter((r) => !lead(r))];
}

/** To whom it goes when sent now; a lead or a session no longer there leaves nobody. */
export function sentTo(to: SendTo, all: readonly Reachable[]): Reachable[] {
  if (to === 'all') return [...all];
  if (to === 'lead') return all.filter((r) => r.member.role === 'lead');
  return all.filter((r) => r.session.id === to.hostedId);
}

/** Its task counts as open until it said done after it was given. */
export const taskIsOpen = (m: Pick<TeamMember, 'task' | 'taskAt' | 'word' | 'wordAt'>): boolean =>
  m.task !== null && !(m.word === 'done' && (m.wordAt ?? 0) >= (m.taskAt ?? 0));

export type Will = keyof typeof TEAM_SEND.will;

export interface SendPlan {
  id: string;
  session: HostedSession;
  lead: boolean;
  will: Will;
  words: string;
  /** That typing it reads a large context again, where the owner's rule asks before it. */
  cost: string | null;
}

/** What happens to a message for one session, as the server's order of asking has it. */
function willOf(
  { member, session: s }: Reachable,
  how: { task: boolean; wake: boolean; paused: boolean },
): Will {
  if (how.task && taskIsOpen(member)) return 'behind';
  if (s.moving) return 'moving';
  if (how.paused) return 'paused';
  const state = stateOf(s);
  if (state === 'elsewhere') return 'elsewhere';
  if (state === 'sleeping') return how.wake ? 'woken' : 'asleep';
  if (state === 'needs') return 'needs';
  if (state === 'idle') return 'now';
  return s.status === null ? 'starting' : 'working';
}

/** What will happen to it, for each it goes to. */
export function sendPlan(
  to: readonly Reachable[],
  how: { task: boolean; wake: boolean; paused: boolean; rule: ColdRule; now: number },
): SendPlan[] {
  return to.map((r) => {
    const will = willOf(r, how);
    const cold = coldSend(r.session, how.now, how.rule);
    return {
      id: r.session.id,
      session: r.session,
      lead: r.member.role === 'lead',
      will,
      words: TEAM_SEND.will[will],
      // One that sleeps on reads nothing for it: what wakes it later says its own cost.
      cost: cold.confirm && (will === 'woken' || !cold.asleep) ? coldWords(cold) : null,
    };
  });
}

/** How many of them sleep: whether Wake them too has anything to do. */
export const sleeping = (to: readonly Reachable[]): number =>
  to.filter((r) => stateOf(r.session) === 'sleeping').length;

/** What the toast says once it was sent: to whom, and what becomes of it. */
export function sentWords(
  plan: readonly SendPlan[],
  task: boolean,
): { title: string; description: string } {
  const [first] = plan;
  if (plan.length === 1 && first) {
    const title = shortName(hostedTitle(first.session));
    return {
      title: task ? TEAM_SEND.taskGiven(title) : TEAM_SEND.sentOne(title),
      description: first.words,
    };
  }
  const n = (will: Will) => plan.filter((p) => p.will === will).length;
  const now = n('now');
  const woken = n('woken');
  const later = plan.length - now - woken;
  return {
    title: TEAM_SEND.sentMany(plan.length),
    description: [
      now > 0 ? TEAM_SEND.sentNow(now) : null,
      woken > 0 ? TEAM_SEND.sentWoken(woken) : null,
      later > 0 ? TEAM_SEND.sentWaits(later) : null,
    ]
      .filter((w) => w !== null)
      .join(', '),
  };
}
