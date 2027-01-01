// The needs-you panel's queue (docs/web.md, "The needs-you panel"): what waits on the owner across
// all sessions, which one is shown, and what happens when it is skipped, answered here or answered
// elsewhere. To do lists what waits from the same functions, so both count the same. The guard of the
// card's key is card-key.ts. Plain data: the page (features/panel/) only draws it.
import type {
  ChatAnswer,
  ChatRequest,
  HostedSession,
  SessionCard,
  SystemAsk,
  TodoDialog,
  TodoSession,
} from '@shared/types';
import { dialogPlan } from './answers';
import { endWords } from './chat-cards';
import { PANEL } from './glossary-panel';
import { SYSTEM_ASKS } from './glossary-system';
import { hostedTitle, screenAsk } from './hosted';
import type { KeyPress } from './keys';
import { systemDialog } from './system-asks';
import { unlistedAsks } from './todo';

/** The answers what waits is read from. */
export interface Waiting {
  /** To do's: the dialogs sessions wait on (TodoResponse.dialogs). */
  dialogs: readonly TodoDialog[];
  /** The requests held for the owner, which the chat's cards answer. */
  requests: readonly ChatRequest[];
  /** The board's cards: they name a session To do has not listed yet. */
  sessions: readonly SessionCard[];
  /** The sessions Vitrine runs: some ask on their own screen before Claude has started. */
  hosted?: readonly HostedSession[];
  /** What sessions ask the desktop app to do here. */
  system?: readonly SystemAsk[];
}

/** One session that waits, and what it asks first. */
export interface Ask {
  /** Tells it from the next thing the same session asks. */
  key: string;
  session: TodoSession;
  dialog: TodoDialog;
  /** The held request its card answers; null when only the dialog on its screen is known. */
  request: ChatRequest | null;
  /** What it asks the desktop app to do, whose card answers it; `dialog` says it in words. */
  system?: SystemAsk;
  since: number | null;
  /** It asks before Claude has started (its folder's trust, the login shell): only its terminal answers. */
  onScreen?: boolean;
}

/** The held request, or what is asked of the desktop app: the one thing its answer ends. */
const heldId = (ask: Ask): string | null => ask.request?.id ?? ask.system?.id ?? null;

const keyOf = (dialog: TodoDialog, request: ChatRequest | null): string =>
  request
    ? `${dialog.session.id} request ${request.id}`
    : `${dialog.session.id} dialog ${dialog.asking?.callId ?? [dialog.kind, dialog.tool, dialog.action].join(' ')}`;

/** A request whose session To do does not list yet, as To do will say it; null for an unknown one. */
function dialogOf(request: ChatRequest, from: Waiting): TodoDialog | null {
  const card = from.sessions.find((s) => s.id === request.sessionId);
  if (!card || card.archived) return null;
  const hosted = from.hosted?.find((h) => h.claudeSessionId === card.id);
  return {
    session: {
      id: card.id,
      name: card.name,
      givenTitle: card.givenTitle ?? null,
      summary: card.summary,
      status: card.status,
      project: card.project,
      projectId: card.projectId ?? null,
      ticket: card.ticket,
      workItemId: null,
      hostedId: hosted?.id ?? null,
      hostedState: hosted?.state ?? null,
    },
    kind: request.kind === 'permission' || request.kind === 'question' ? request.kind : 'other',
    waitingFor: null,
    asking: null,
    tool: request.tool,
    action: request.target,
    since: request.arrivedAt ?? request.at,
  };
}

/**
 * Every session that waits on the owner now, the newest wait first (To do's order): those whose
 * dialog Claude Code shows, and those whose request is held here before To do's list says so.
 * Then what sessions ask the desktop app to do, each a wait of its own. `done`: requests answered
 * already, which the last answer read may still hold.
 */
export function asksNow(from: Waiting, done: ReadonlySet<string> = new Set()): Ask[] {
  const open = from.requests.filter((r) => !done.has(r.id));
  const listed = new Set(from.dialogs.map((d) => d.session.id));
  const early = new Map<string, TodoDialog>();
  for (const r of open) {
    if (listed.has(r.sessionId) || early.has(r.sessionId)) continue;
    const dialog = dialogOf(r, from);
    if (dialog) early.set(r.sessionId, dialog);
  }
  const dialogs = [...from.dialogs, ...early.values()];
  // As the server sorts them; the sort is stable, so its own list keeps its order.
  if (early.size > 0) dialogs.sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
  const system = (from.system ?? [])
    .filter((ask) => !done.has(ask.id))
    .map((ask): Ask => {
      const dialog = systemDialog(ask, from.sessions);
      const { session, since } = dialog;
      return {
        key: `${session.id} system ${ask.id}`,
        session,
        dialog,
        request: null,
        system: ask,
        since,
      };
    });
  return [
    ...dialogs.map((dialog): Ask => {
      const request = open.find((r) => r.sessionId === dialog.session.id) ?? null;
      return {
        key: keyOf(dialog, request),
        session: dialog.session,
        dialog,
        request,
        since: request ? (request.arrivedAt ?? request.at) : dialog.since,
      };
    }),
    ...system,
  ];
}

/** A session that asks before Claude has started, as the panel names it. */
function screenAskOf(s: HostedSession): Ask {
  const session: TodoSession = {
    id: s.claudeSessionId ?? s.id,
    name: hostedTitle(s),
    summary: null,
    status: s.status ?? 'idle',
    project: s.project?.name ?? null,
    projectId: s.project?.id ?? null,
    ticket: null,
    workItemId: null,
    hostedId: s.id,
    hostedState: s.state,
  };
  const asks = { kind: 'other', waitingFor: null, asking: null, tool: null } as const;
  return {
    key: `${s.id} screen ${s.dialog}`,
    session,
    dialog: { session, ...asks, action: screenAsk(s), since: s.startedAt },
    request: null,
    since: s.startedAt,
    onScreen: true,
  };
}

/** Waits of the same length: a prompt stops work already begun, a plan takes the longest to read. */
function rank(ask: Ask): number {
  const kind = ask.request?.kind ?? ask.dialog.kind;
  if (kind === 'permission') return 0;
  if (kind === 'question' || kind === 'elicitation' || kind === 'refusal') return 1;
  return kind === 'plan' ? 2 : 3;
}

/**
 * How sure it is that its card here answers it: 0 it does, 1 a dialog on a screen that may have an
 * answer box, 2 it is answered in its own terminal only.
 */
function elsewhere({ request, system, dialog, session, onScreen }: Ask): number {
  if (request || system) return 0;
  if (onScreen) return 2;
  if (dialog.kind === 'question' && dialog.asking) {
    return 'buttons' in dialogPlan(session, dialog.asking, 0) ? 0 : 2;
  }
  return dialog.kind === 'other' && session.hostedState === 'running' ? 1 : 2;
}

/** The queue's order: those the panel can answer first, and of those the longest wait. */
const longestFirst = (a: Ask, b: Ask): number =>
  elsewhere(a) - elsewhere(b) ||
  (a.since ?? Number.MAX_SAFE_INTEGER) - (b.since ?? Number.MAX_SAFE_INTEGER) ||
  rank(a) - rank(b) ||
  a.key.localeCompare(b.key);

/** The one shown, with what is said of it once it is gone. */
export interface Shown {
  key: string;
  session: string;
  request: string | null;
  words: string;
  /** When its hook gives up, and when the setting accepts it by itself. */
  until: number | null;
  autoAt: number | null;
}

/** What became of the one shown before. */
export interface Said {
  key: string;
  text: string;
  at: number;
}

export interface PanelState {
  shown: Shown | null;
  /** The keys of those skipped, in the order they were: they wait behind the others. */
  skipped: readonly string[];
  /** Requests that ended a moment ago, while To do's list may still name their session. */
  settled: readonly { session: string; request: string | null; at: number }[];
  said: Said | null;
}

export const PANEL_START: PanelState = { shown: null, skipped: [], settled: [], said: null };

/** How long the line in the header says what became of the last one. */
export const SAID_MS = 6000;
/**
 * How long a session whose request ended is not listed for its dialog alone: To do's list is asked
 * again at most every 10 s (lib/live.ts). Listed still after that, it waits, and is shown again.
 */
export const SETTLE_MS = 15_000;

/** The page's clock ticks once a second, and it and the server's may differ a little. */
const EARLY_MS = 2000;

/** The start of what was asked, on one line. */
export function firstWords(text: string | null | undefined, max = 60): string {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
}

function wordsOf({ request: r, dialog: d }: Ask): string {
  if (!r) return firstWords(d.asking?.questions[0]?.question ?? d.action ?? d.tool);
  if (r.kind === 'question') return firstWords(r.questions?.[0]?.question);
  if (r.kind === 'plan')
    return firstWords(
      r.plan
        ?.trim()
        .split('\n')[0]
        ?.replace(/^#+\s*/, ''),
    );
  return firstWords(r.target ?? r.title ?? r.tool);
}

const shownOf = (ask: Ask): Shown => ({
  key: ask.key,
  session: ask.session.id,
  request: heldId(ask),
  words: wordsOf(ask),
  until: ask.request?.until ?? null,
  autoAt: ask.request?.auto?.at ?? null,
});

/**
 * The queue: those answered here before those that are not, the longest wait first; then those
 * skipped, in the order they were.
 */
export function queueOf(state: PanelState, from: Waiting): Ask[] {
  const done = new Set(state.settled.flatMap((s) => s.request ?? []));
  const dialogs = asksNow(from, done);
  // The rows To do adds to those dialogs, by its own function.
  const screens = unlistedAsks(
    from.hosted ?? [],
    dialogs.flatMap((ask) => (ask.system ? [] : ask.dialog)),
  ).map(screenAskOf);
  const asks = [...dialogs, ...screens].filter(
    (ask) =>
      heldId(ask) !== null ||
      ask.onScreen ||
      // The dialog of a request that has just ended; one that began since is another.
      !state.settled.some(
        (s) => s.session === ask.session.id && (ask.since === null || ask.since <= s.at),
      ),
  );
  const at = (ask: Ask) => state.skipped.indexOf(ask.key);
  return [
    ...asks.filter((ask) => at(ask) < 0).sort(longestFirst),
    ...asks.filter((ask) => at(ask) >= 0).sort((a, b) => at(a) - at(b)),
  ];
}

const next = (state: PanelState, from: Waiting): PanelState => {
  const first = queueOf(state, from)[0];
  if (!first) return state;
  if (!state.skipped.includes(first.key)) return { ...state, shown: shownOf(first) };
  // Every one that waits was skipped: round again, from the first.
  const round = { ...state, skipped: [] };
  return { ...round, shown: shownOf(queueOf(round, from)[0] ?? first) };
};

/** Where the one shown stands in the round: after those skipped that wait still, of all that wait. */
export function turnOf(state: PanelState, queue: readonly Ask[]): { at: number; of: number } {
  const passed = queue.filter((ask) => state.skipped.includes(ask.key)).length;
  return { at: Math.min(passed + 1, queue.length), of: queue.length };
}

/** Why the one shown is gone with no answer from here. */
function gone(shown: Shown, now: number): string {
  if (shown.autoAt !== null && now >= shown.autoAt - EARLY_MS) return PANEL.said.auto;
  return PANEL.said.elsewhere;
}

/**
 * What the panel shows after its answers were read again: the one it showed for as long as that
 * waits, whatever came since; else what became of it, and the first of the queue. The state itself when
 * nothing changed, so it can be asked as the page draws and no card that is gone is ever drawn.
 */
export function follow(state: PanelState, from: Waiting, now: number): PanelState {
  let to = state;
  if (to.settled.some((s) => now - s.at >= SETTLE_MS)) {
    to = { ...to, settled: to.settled.filter((s) => now - s.at < SETTLE_MS) };
  }
  if (to.said && now - to.said.at >= SAID_MS) to = { ...to, said: null };
  const { shown } = to;
  if (!shown) return next(to, from);
  const asks = queueOf(to, from);
  const still = asks.find((ask) => ask.key === shown.key);
  if (still) {
    // "Don't accept" on its card: it is accepted by itself no more.
    const autoAt = still.request?.auto?.at ?? null;
    return autoAt === shown.autoAt ? to : { ...to, shown: { ...shown, autoAt } };
  }
  // The dialog of the same session, its card come since.
  const card =
    shown.request === null
      ? asks.find((ask) => ask.session.id === shown.session && ask.request !== null)
      : undefined;
  if (card) return { ...to, shown: shownOf(card) };
  // Its hook gave up: the session still asks, in its terminal.
  const late = shown.until !== null && now >= shown.until - EARLY_MS;
  const how = late ? PANEL.said.late : gone(shown, now);
  return next(
    {
      ...to,
      shown: null,
      said: { key: shown.key, text: PANEL.said.line(how, shown.words), at: now },
      settled:
        shown.request === null || late
          ? to.settled
          : [...to.settled, { session: shown.session, request: shown.request, at: now }],
    },
    from,
  );
}

/** Skip: the one shown goes behind every other; nothing is sent. `follow` then brings the next. */
export function skip(state: PanelState): PanelState {
  const { shown } = state;
  if (!shown) return state;
  const skipped = [...state.skipped.filter((key) => key !== shown.key), shown.key];
  return { ...state, shown: null, skipped, said: null };
}

/**
 * An answer went from the card of `key`: what was answered is said, and `follow` brings the next.
 * The change may have been heard before the answer's own reply: "elsewhere" is then put right.
 */
export function answered(
  state: PanelState,
  one: { key: string; session: string; request: string | null; text: string },
  now: number,
): PanelState {
  const said = { key: one.key, text: one.text, at: now };
  if (state.shown?.key !== one.key) {
    return state.said?.key === one.key ? { ...state, said } : state;
  }
  const settled = [...state.settled, { session: one.session, request: one.request, at: now }];
  return { ...state, shown: null, said, settled };
}

/** The line for an answer sent from the card: the chat's own words for it, and what it was. */
export function answeredText(ask: Ask, answer: ChatAnswer | null): string {
  const r = ask.request;
  const how =
    r && answer
      ? endWords({
          id: r.id,
          kind: r.kind,
          tool: r.tool,
          target: r.target,
          how: 'answered',
          answer,
          at: r.at,
        })
      : PANEL.said.here;
  return PANEL.said.line(how, wordsOf(ask));
}

/** The line for what a session asked the desktop app to do. */
export function systemText(ask: Ask, allowed: boolean): string {
  const said =
    ask.system?.action === 'propose'
      ? allowed
        ? 'saved'
        : 'dismissed'
      : allowed
        ? 'allowed'
        : 'denied';
  return PANEL.said.line(SYSTEM_ASKS.said[said], wordsOf(ask));
}

/** The line when the answer came too late: it was answered, or ended, meanwhile. */
export const goneText = (ask: Ask): string => PANEL.said.line(PANEL.said.elsewhere, wordsOf(ask));

/** Where Open goes: the session's chat, or its own page when Vitrine does not run it. */
export const placeOf = (session: TodoSession): { hosted: string } | { page: string } =>
  session.hostedId ? { hosted: session.hostedId } : { page: session.id };

/**
 * Whether the key asks the shell to put the panel away: Escape, but not from a field with something
 * written in it, and not while a dialog or a menu is open, which Escape closes.
 */
export const putsAway = (press: KeyPress, at: { written: boolean; covered: boolean }): boolean =>
  press.key === 'Escape' &&
  !(press.metaKey || press.ctrlKey || press.altKey || press.shiftKey || press.isComposing) &&
  !at.written &&
  !at.covered;

/**
 * Whether the down arrow skips: not while what is shown goes on below (it scrolls there first), nor
 * for a key held down, which would scroll to the end and skip.
 */
export const downSkips = (at: { below: number; repeat: boolean }): boolean =>
  at.below <= 1 && !at.repeat;
