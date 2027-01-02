// Who refused what a session tried, in words (docs/blocked.md): the command, the server and the page
// say them alike. Plain data and text only.
import type { BlockedBy, BlockedEvent, Blocker, BlockerNeeds, SessionBlocker } from './types.ts';

export const BLOCKED = 'Blocked';

/** The page across sessions, where a menu leads to it. */
export const REFUSED_LIST = 'Blocked: what was refused';

export const BLOCKED_BY: readonly BlockedBy[] = [
  'auto',
  'rule',
  'owner',
  'vitrine',
  'hook',
  'login',
];

export const BLOCKER_NEEDS: readonly BlockerNeeds[] = ['owner', 'setting', 'login', 'other'];

/** Who refused, as the list's filter and each line name it. */
export const REFUSER: Readonly<Record<BlockedBy, string>> = {
  auto: 'Safety check',
  rule: 'Permission rule',
  owner: 'You',
  vitrine: 'Vitrine',
  hook: 'Another hook',
  login: 'Missing login',
};

/** Vitrine's own guards by name. */
export const GUARDS: Readonly<Record<string, string>> = {
  'never-run': 'never-run list',
  away: 'nobody was there to answer',
  slot: 'heavy slot',
  long: 'long-living guard',
  'owner-only': 'only the owner does this',
};

/** The refuser of an event in full: "Vitrine: never-run list". */
export const refuserName = ({ by, guard }: Pick<BlockedEvent, 'by' | 'guard'>): string =>
  guard ? `${REFUSER[by]}: ${GUARDS[guard] ?? guard}` : REFUSER[by];

const SHORT: Readonly<Record<BlockedBy, string>> = {
  auto: 'the safety check refused',
  rule: 'a permission rule refused',
  owner: 'you said no',
  vitrine: 'Vitrine refused',
  hook: 'a hook refused',
  login: 'a login is missing',
};
const SHORT_GUARD: Readonly<Record<string, string>> = {
  'never-run': 'it is on your never-run list',
  away: 'nobody was there to allow it',
  slot: 'the heavy slot is taken',
  long: 'held back while you are away',
  'owner-only': 'only you do this',
};

/** Who can lift it, as the band says it. */
export const LIFTS: Readonly<Record<BlockerNeeds, string>> = {
  owner: 'You can lift it',
  setting: 'A setting lifts it',
  login: 'A login lifts it',
  other: 'Something else lifts it',
};

/** Why, in a few words for a row; the session's own words where nothing says who refused. */
export const shortWhy = (b: Pick<Blocker, 'by' | 'guard' | 'why'>): string | null =>
  b.guard && Object.hasOwn(SHORT_GUARD, b.guard)
    ? (SHORT_GUARD[b.guard] ?? null)
    : b.by
      ? SHORT[b.by]
      : b.why;

/** "merging pull request 99: the safety check refused". */
export const blockerLine = (b: Pick<SessionBlocker, 'what' | 'by' | 'guard' | 'why'>): string =>
  [b.what, shortWhy(b)].filter(Boolean).join(': ');

/** The same after the word itself, as a row says it. */
export const blockedLine = (b: Pick<SessionBlocker, 'what' | 'by' | 'guard' | 'why'>): string =>
  `${BLOCKED}: ${blockerLine(b)}`;

/** How often something of a session's was refused today, as its row says it. */
export const refusedToday = (n: number): string =>
  n === 1 ? '1 refusal today' : `${n} refusals today`;
