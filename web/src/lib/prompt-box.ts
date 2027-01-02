// What the one prompt box offers on each page (docs/chat.md, "Writing"; docs/master.md): a
// session's chat and the Master page draw the same box, with what differs turned on or off here.
// Plain data.
import { MASTER_DRAFT } from '@shared/kept-draft';
import { modelName } from '@shared/model-name';
import type { SessionModes } from '@shared/types';
import { type BoxState, canSend } from './conversation';
import { MODE_SHORT, MODE_WORDS } from './glossary-chat';
import type { KindOffer } from './session-kind';
import { shortModelName } from './usage';

export interface BoxConfig {
  /** What @ picks: a file of the session's folder (put in the text) or a session (a chip). */
  at: 'files' | 'sessions';
  /** A / at the start opens the menu of commands and skills. */
  slash: boolean;
  /** Files can be attached: picked, pasted or dropped. */
  attach: boolean;
  /** With `attach`: images go to Claude as images (the Agent SDK), within the limits of one message. */
  images: boolean;
  /** Where what is written stays until sent (lib/chat-draft.ts); null keeps nothing. */
  draft: string | null;
  /** The up arrow steps through earlier prompts. */
  history: boolean;
  /**
   * What is sent is typed into a terminal: its own input is read while the box has the focus, to
   * say it holds unsent text, and commands that open a screen of their own there are offered.
   */
  terminal: boolean;
  /** Send now beside Send while Claude works: the message interrupts the turn (the Agent SDK). */
  now: boolean;
  /**
   * Which send asks first when it would read a large context again (src/shared/cold-send.ts):
   * the box's own send (it types into the session), the extra action (Send as mine), or none.
   */
  cold: 'send' | 'extra' | null;
  /**
   * Prepared prompts (lib/prepared-prompts.ts): Set aside beside Send, and the list at the box,
   * kept with the draft. Off on the Master page for now.
   */
  prepare: boolean;
  /** Saved prompts: the picker beside the box and Save in the menus. Off on the Master page. */
  saved: boolean;
}

/** The key of the Master page's draft: its one conversation, kept as a session's is. */
export { MASTER_DRAFT };

/** A session's chat; `kind`: what it runs in offers (lib/session-kind.ts), a terminal's by default. */
export function sessionBox(
  hostedId: string | null,
  kind: Pick<KindOffer, 'screen' | 'sendNow' | 'images'> = {
    screen: true,
    sendNow: false,
    images: false,
  },
): BoxConfig {
  return {
    at: 'files',
    slash: true,
    attach: true,
    images: kind.images,
    draft: hostedId,
    history: true,
    terminal: kind.screen,
    now: kind.sendNow,
    cold: 'send',
    prepare: true,
    saved: true,
  };
}

export function masterBox(): BoxConfig {
  return {
    at: 'sessions',
    slash: false,
    attach: false,
    images: false,
    draft: MASTER_DRAFT,
    history: false,
    terminal: false,
    now: false,
    cold: 'extra',
    prepare: false,
    saved: false,
  };
}

/** What the box's buttons and keys do in its state. */
export interface BoxOffer {
  /**
   * Send: `sends` (Claude reads it next), `waits` (a turn runs: its turn comes after), `wakes`
   * (the session sleeps); null when it cannot send, and the box keeps the text.
   */
  send: 'sends' | 'waits' | 'wakes' | null;
  /** Send now: `empty` shows it disabled, null not at all. */
  now: 'ready' | 'empty' | null;
  /** The Interrupt button, and Esc in the box. */
  interrupt: boolean;
}

/**
 * The box's actions (docs/chat.md, "Writing"). A card or a screen waits on the owner ('waiting',
 * `held`): neither send goes, whatever is written.
 */
export function boxOffer(
  box: Pick<BoxConfig, 'now'>,
  s: { state: BoxState; held: boolean; empty: boolean },
): BoxOffer {
  const interrupt = s.state === 'busy';
  if (s.held || !canSend(s.state)) return { send: null, now: null, interrupt };
  return {
    send: s.state === 'busy' ? 'waits' : s.state === 'asleep' ? 'wakes' : 'sends',
    now: box.now && s.state === 'busy' ? (s.empty ? 'empty' : 'ready') : null,
    interrupt,
  };
}

/**
 * What Esc does in the box, once no list of its own (after @ or /) was there to close:
 * - screen: closes Claude Code's own screen in the terminal (`screen`: one is open that Esc closes);
 * - interrupt: stops Claude's turn, whatever is written;
 * - leave: hands the focus to the page, so its keys work; only from an empty box with nothing open
 *   over the page (`open`: a menu, a popover, a dialog, or the key was another's already);
 * - null: nothing. What is written is never cleared.
 */
export function boxEscape(s: {
  screen: boolean;
  state: BoxState;
  empty: boolean;
  open: boolean;
}): 'screen' | 'interrupt' | 'leave' | null {
  if (s.screen) return 'screen';
  if (s.state === 'busy') return 'interrupt';
  return s.empty && !s.open ? 'leave' : null;
}

// ----------------------------------------------------- @ picking a session
// (the Master page: the pick shows as a chip, lib/master.ts sends with it)

/** An @ being typed right before the caret: where it starts and the words after it. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!match) return null;
  const start = before.length - (match[2]?.length ?? 0) - 1;
  return { start, query: match[2] ?? '' };
}

/** The text once a picked session's @ is taken out of it (the pick shows as a chip instead). */
export function withoutMention(
  text: string,
  mention: { start: number; query: string },
): { text: string; caret: number } {
  const end = mention.start + 1 + mention.query.length;
  const next = `${text.slice(0, mention.start)}${text.slice(end)}`.replace(/ {2,}/g, ' ');
  return { text: next, caret: mention.start };
}

export interface Pickable {
  id: string;
  title: string;
  project: string | null;
  state: string;
  status: string | null;
}

/** Sessions for the @ list: those whose title or project holds every word, at most `max`. */
export function pickMatches<T extends Pickable>(
  sessions: readonly T[],
  query: string,
  picked: readonly string[],
  max = 8,
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return sessions
    .filter((s) => !picked.includes(s.id))
    .filter((s) => {
      const text = `${s.title} ${s.project ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, max);
}

/** A fact in its row, and what a narrow box shows of it. */
export interface BoxFact {
  name: string;
  short: string;
}

/** What the box says of how the session runs (features/conversation/prompt-box.tsx, Facts). */
export interface BoxFacts {
  model: BoxFact | null;
  mode: BoxFact | null;
}

/**
 * The model and the permission mode the session ran in last, for the row under the text: "Opus 5.6",
 * "plan mode". The mode most sessions run in is not said.
 */
export function boxFacts(
  modes: Pick<SessionModes, 'permission' | 'model' | 'modelName'> | null,
): BoxFacts | null {
  const model = modes?.modelName ?? (modes?.model ? modelName(modes.model) : null);
  const mode = modes?.permission ?? null;
  const said = mode !== null && mode !== 'default' && mode !== 'manual';
  if (!model && !said) return null;
  return {
    model: model ? { name: model, short: shortModelName(model) } : null,
    mode: said ? { name: MODE_WORDS[mode] ?? mode, short: MODE_SHORT[mode] ?? mode } : null,
  };
}
