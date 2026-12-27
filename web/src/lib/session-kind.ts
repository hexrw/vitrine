// What a session's page offers by what the session runs in (HostedBacking; docs/web.md, "A
// session's page by kind"): one in a terminal has both views and everything that reads its
// terminal; one through the Agent SDK has its chat, and nothing that needs a terminal. The one
// place the page asks: it reads the answer, never the record's `backing`. Plain data.
import { BACKINGS } from '@shared/start-options';
import type { HostedBacking, HostedSession, SessionDefaultView } from '@shared/types';
import { RUNS_IN, TERMINAL } from './glossary-terminal';
import { startProblem } from './hosted';
import { resumeCommand } from './names';

export interface KindOffer {
  /**
   * The Terminal view: mounted with its socket, offered by the switch, T and the menus. False:
   * neither ever is, so nothing the page does can ask the daemon for a screen.
   */
  terminal: boolean;
  /**
   * Claude Code's own screen and input box are read: the notice of a screen the chat cannot draw,
   * the note that the input box holds unsent text, a prompt an interrupt puts back there.
   */
  screen: boolean;
  /** Replies come through the chat view's hooks, so the chat says when those do not work. */
  hooks: boolean;
  /** Opening it while it sleeps wakes it; false: only a message or Wake does. */
  wakeOnOpen: boolean;
  /** The prompt box offers Send now, which interrupts the turn that runs. */
  sendNow: boolean;
  /** The / menu lists the commands the session itself says it has, not Claude Code's known ones. */
  ownCommands: boolean;
  /** An image in the prompt box goes to Claude as an image; false: by its path, as every file. */
  images: boolean;
}

const IN_A_TERMINAL: KindOffer = {
  terminal: true,
  screen: true,
  hooks: true,
  wakeOnOpen: true,
  sendNow: false,
  ownCommands: false,
  images: false,
};
const THROUGH_THE_SDK: KindOffer = {
  terminal: false,
  screen: false,
  hooks: false,
  wakeOnOpen: false,
  sendNow: true,
  ownCommands: true,
  images: true,
};

/** A record as far as its kind goes; absent (no record, an older server's): a terminal. */
type OfKind = { backing?: HostedBacking } | null | undefined;

/** It runs through the Agent SDK, with no terminal. */
export const throughSdk = (s: OfKind): boolean => s?.backing === 'chat';

export const kindOffer = (s: OfKind): KindOffer =>
  throughSdk(s) ? THROUGH_THE_SDK : IN_A_TERMINAL;

/** Remove, by what it takes away: its menu entry, the line under it and the question it asks. */
export const removeWords = (s: OfKind): { entry: string; note: string; body: string } => {
  const words = throughSdk(s) ? RUNS_IN : TERMINAL;
  return { entry: words.removeEntry, note: words.removeNote, body: words.removeBody };
};

/** Why an action on its terminal cannot run, as its entry says it; null for one in a terminal. */
export const noTerminal = (s: OfKind): string | null => (throughSdk(s) ? RUNS_IN.noTerminal : null);

/** The view the pane shows, of the one asked for: the chat where there is no terminal. */
export const paneOf = (s: OfKind, asked: SessionDefaultView): SessionDefaultView =>
  kindOffer(s).terminal ? asked : 'chat';

/** Its mark on a row and a card, by name; null for a session in a terminal, which has none. */
export const kindMark = (s: OfKind): string | null => (throughSdk(s) ? RUNS_IN.sdk : null);

/** The fact under a session's folder ("Runs in: The Agent SDK"); null for one in a terminal. */
export function runsInLine(s: OfKind): string | null {
  if (!throughSdk(s)) return null;
  const label = BACKINGS.find((b) => b.value === 'chat')?.label ?? '';
  return `${RUNS_IN.label}: ${label}`;
}

/**
 * The line above the box of one that sleeps and that opening did not wake, `sends` while the box
 * takes a message; null for one whose opening wakes it, unless it was `leftAsleep`: a tab opened
 * on it from outside Vitrine. One whose last wake found no Claude Code says that, as the bar under
 * the terminal does, until a wake is asked for again. An archived one has a line of its own.
 */
export const asleepLine = (
  s:
    | Pick<
        HostedSession,
        'backing' | 'state' | 'archivedAt' | 'exitReason' | 'exitCode' | 'wakeAhead'
      >
    | null
    | undefined,
  sends: boolean,
  leftAsleep = false,
): string | null => {
  if (!s || s.state === 'running' || !sends || s.archivedAt != null) return null;
  const problem = s.wakeAhead == null ? startProblem(s) : null;
  if (problem) return problem;
  if (!kindOffer(s).wakeOnOpen) return s.state === 'sleeping' ? RUNS_IN.asleep : null;
  return leftAsleep ? TERMINAL.leftAsleep : null;
};

/**
 * The command that goes on with it in a terminal outside Vitrine: only while it sleeps here (two
 * processes would write one conversation), its Claude session is known and it runs nowhere else.
 */
export function continueCommand(
  s: Pick<HostedSession, 'backing' | 'state' | 'claudeSessionId' | 'cwd' | 'liveElsewhere'>,
): string | null {
  if (!throughSdk(s) || s.state === 'running' || s.liveElsewhere === true) return null;
  return s.claudeSessionId ? resumeCommand({ id: s.claudeSessionId, cwd: s.cwd }) : null;
}

/**
 * The Claude sessions that run through the Agent SDK, for the board's cards, which are Claude
 * sessions. A list, so the same one read again draws no card again.
 */
export const sdkSessionIds = (
  sessions: readonly Pick<HostedSession, 'backing' | 'claudeSessionId'>[],
): string[] =>
  sessions.flatMap((s) => (throughSdk(s) && s.claudeSessionId ? [s.claudeSessionId] : []));
