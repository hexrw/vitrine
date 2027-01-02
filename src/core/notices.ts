// What a system notification says (docs/notifications.md): the one description every way shows, made
// here from what happened, and what a button pressed on one answers. Pure: src/server/notices.ts
// finds what happened and sends it, src/core/notice-way.ts says by which way.
//
// A notification holds no more than the pages show. Its text is redacted, on one line and cut at a
// word. What it may answer it shows whole, and the answer counts only while the very same is asked:
// each names the request and the words it shows (`shows`), and a press says that name.
import { createHmac, randomBytes } from 'node:crypto';
import { NOTICE_GROUPS } from '../shared/notice-kinds.ts';
import { systemAct, systemTarget } from '../shared/system-words.ts';
import type {
  AppSettings,
  ChatAnswer,
  ChatRequest,
  DesktopSession,
  NoticeAction,
  NoticeKind,
  SystemNotice,
  SystemRequest,
} from '../shared/types.ts';
import { wholeOf, wholeOfSystem } from './desktop.ts';
import { isWhole, oneLine, redact, UNSEEN } from './redact.ts';

/** The most of a title and of a text. */
const TITLE = 80;
const BODY = 160;
/** The longest choice that fits on a button, and how many of them a notification has room for. */
const CHOICE = 40;
const CHOICES = 4;
/** The most of an answer typed in a notification. */
const REPLY = 4000;

/** One line without a secret, cut after a whole word. */
export function short(text: string, max: number): string {
  const line = redact(oneLine(text));
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  // One word longer than all of it, such as an address, is cut where it must be.
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** How long a turn took. None that is told took less than three quarters of a minute. */
function howLong(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** What a notification may answer, and all that it shows of what is asked. */
export interface Offer {
  actions: NoticeAction[];
  /** The text that stands in it; null when the request names none. */
  text: string | null;
  /**
   * The name of the request and of what is shown of it, to compare with what is asked as the button
   * is pressed. Null: nothing to answer.
   */
  shows: string | null;
}

const NOTHING: Offer = { actions: [], text: null, shows: null };

const ALLOW_DENY: readonly NoticeAction[] = [
  { id: 'allow', label: 'Allow once' },
  { id: 'deny', label: 'Deny' },
];

/** Made as this server starts, so that no other program can name what a notification shows. */
const KEY = randomBytes(32);
const nameOf = (request: string, words: string): string =>
  createHmac('sha256', KEY)
    .update(JSON.stringify([request, words]))
    .digest('hex')
    .slice(0, 32);

/** Allow once and Deny under these words when they stand in a notification whole, else the words alone. */
const allowing = (request: string, words: string): Offer =>
  isWhole(words, short(words, BODY))
    ? { actions: [...ALLOW_DENY], text: words, shows: nameOf(request, words) }
    : { ...NOTHING, text: words };

/** A question and its choices as one text, which changes when any of it does. */
const wordsOf = (request: ChatRequest): string =>
  JSON.stringify(
    (request.questions ?? []).map((q) => [
      q.question,
      q.multiSelect,
      q.options.map((o) => o.label),
    ]),
  );

/**
 * The buttons for a held request: Allow once and Deny for a permission whose every word stands in
 * the notification (wholeOf in desktop.ts has the rest of the rule), a single question's choices
 * when they are few and short, else a field for the words. None for anything that has to be read on
 * its card, and none when the owner turned the buttons or the text off.
 */
export function offerOf(request: ChatRequest, settings: AppSettings): Offer {
  if (request.kind === 'permission') {
    const whole = wholeOf(request, settings);
    return whole === null
      ? { ...NOTHING, text: request.target }
      : allowing(request.id, `${request.tool}: ${whole}`);
  }
  const [question, second] = request.questions ?? [];
  if (request.kind !== 'question' || !question) return NOTHING;
  const text = question.question;
  const answers = settings.notificationAnswers !== false && settings.notificationsHide !== true;
  if (!answers || second || request.cut || short(text, BODY) !== oneLine(text)) {
    return { ...NOTHING, text };
  }
  const labels = question.options.map((o) => o.label);
  const few =
    !question.multiSelect &&
    labels.length > 1 &&
    labels.length <= CHOICES &&
    new Set(labels).size === labels.length &&
    labels.every((label) => label.length <= CHOICE && !UNSEEN.test(label));
  return {
    actions: few
      ? labels.map((label, i) => ({ id: `choice:${i}` as const, label }))
      : [{ id: 'reply', label: 'Reply' }],
    text,
    shows: nameOf(request.id, wordsOf(request)),
  };
}

/**
 * The same for what a session asks the desktop app to do: the act and with what, whole. Allow is for
 * this once.
 */
export function offerOfSystem(request: SystemRequest, settings: AppSettings): Offer {
  const words = `${systemAct(request)}: ${systemTarget(request)}`;
  return wholeOfSystem(request, settings) === null
    ? { ...NOTHING, text: words }
    : allowing(request.id, words);
}

/** Whether `now`, what may be answered as a button is pressed, is what the notification offered. */
export const stands = (offer: Offer, now: Offer, action: string): boolean =>
  offer.shows !== null && offer.shows === now.shows && offer.actions.some((a) => a.id === action);

/**
 * The answer a press gives, for the way an answer on the card takes, under the settings as they are
 * now; null when it gives none: the notification had no such button, what is asked is no longer
 * what it showed, or nothing was typed.
 */
export function answerOf(
  request: ChatRequest,
  offer: Offer,
  action: string,
  text: string | null,
  settings: AppSettings,
): ChatAnswer | null {
  if (!stands(offer, offerOf(request, settings), action)) return null;
  if (request.kind === 'permission') {
    return action === 'allow' ? { kind: 'allow' } : { kind: 'deny' };
  }
  const question = request.questions?.[0];
  if (!question) return null;
  const typed = text?.trim().slice(0, REPLY);
  const answer =
    action === 'reply' ? typed : question.options[Number(action.slice('choice:'.length))]?.label;
  return answer ? { kind: 'answers', answers: { [question.question]: answer } } : null;
}

/** What happened, as src/server/notices.ts found it. */
export interface NoticeFacts {
  kind: NoticeKind;
  id: string;
  at: number;
  /** The session it is about, as every page names it; null for none of this computer's. */
  session: DesktopSession | null;
  /** In place of the session's, or for none: what happened. */
  title?: string;
  /** What is asked, the last words, what the Inbox says. */
  text?: string | null;
  offer?: Offer;
  /** In place of the kind's own words. */
  what?: string;
  /** How long a finished turn worked. */
  workedMs?: number;
  /** The turn's last message only promised the rest (docs/sessions.md, "Stopped before the end"). */
  early?: boolean;
  /** The linked computer it waits on. */
  computer?: string;
  /** In place of the session's group and page. */
  group?: string;
  to?: string;
}

/** The kind in two or three words. */
function whatOf({ kind, workedMs, early }: NoticeFacts): string {
  switch (kind) {
    case 'question':
      return 'Asks a question';
    case 'permission':
      return 'Asks for permission';
    case 'waiting':
      return 'Waits for you';
    case 'finished':
      if (early) return 'May have stopped before the end';
      return workedMs === undefined ? 'Finished' : `Finished after ${howLong(workedMs)}`;
    case 'again':
      return 'Still waits for you';
    case 'computer':
      return 'Needs you';
    case 'blocked':
      return 'Blocked';
    case 'test':
      return 'This is a test';
    default:
      return NOTICE_GROUPS.find((g) => g.id === kind)?.label ?? 'Vitrine';
  }
}

/** A session stands still until the person answers. */
const URGENT: ReadonlySet<NoticeKind> = new Set([
  'question',
  'permission',
  'waiting',
  'again',
  'computer',
  'blocked',
]);

const pageOf = (session: DesktopSession): string =>
  session.hostedId
    ? `/sessions/${encodeURIComponent(session.hostedId)}`
    : `/s/${encodeURIComponent(session.id)}`;

/** Where a session's picture is (src/server/icon-routes.ts). */
export const pictureOf = (sessionId: string, size = 256): string =>
  `/api/sessions/${encodeURIComponent(sessionId)}/icon.png?size=${size}`;

/**
 * The notification. `text`: whether it says what the session said, or its title and kind alone;
 * `sound`: whether one that blocks a session may make one. A quiet kind never does.
 */
export function makeNotice(
  facts: NoticeFacts,
  { text, sound }: { text: boolean; sound: boolean },
): SystemNotice {
  const { kind, id, at, session } = facts;
  const urgent = URGENT.has(kind);
  const group = facts.group ?? (session ? `session:${session.id}` : 'vitrine');
  const where = facts.computer ?? session?.project;
  const what = facts.what ?? whatOf(facts);
  const offer = text ? facts.offer : undefined;
  return {
    id,
    kind,
    title: short(facts.title ?? session?.title ?? '', TITLE) || 'Vitrine',
    subtitle: text && where ? `${what} · ${short(where, 40)}` : what,
    body: text ? short(facts.text ?? '', BODY) : '',
    picture: session ? pictureOf(session.id) : null,
    group,
    replaces: `${group}:${kind}`,
    urgent,
    sound: sound && (urgent || kind === 'test'),
    to: facts.to ?? (session ? pageOf(session) : '/inbox'),
    actions: offer?.actions ?? [],
    ...(offer?.shows ? { shows: offer.shows } : {}),
    at,
  };
}
