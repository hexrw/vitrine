// Hosted sessions (Claude Code in Vitrine's own terminals) as the pages show them: their names,
// folders and states, the folders a new one may start in, and which changes are worth a
// notification. Plain data in, plain data out.
import { COMMAND_NOT_FOUND } from '@shared/claude-missing';
import { asksInShell, asksTrust } from '@shared/needs-you';
import { givenTitle, titleGiven } from '@shared/session-title';
import type { HostedSession, SessionCard, SessionStatus } from '@shared/types';
import { ASKING } from './glossary';
import { LIFECYCLE, TERMINAL } from './glossary-terminal';
import { CLAUDE_TITLE_CUT, markCut } from './names';

/** The folder's last part. */
export const folderName = (cwd: string): string => cwd.replace(/\/+$/, '').split('/').pop() || cwd;

/** herdr cuts its pane titles (the label a record brought over from it carries) at this length. */
export const HERDR_TITLE_CUT = 50;

/** The marker herdr puts at the start or the end of a pane title it made from several lines. */
const MULTILINE = /^\s*\(multiline\)\s*|\s*\(multiline\)\s*$/gi;

/**
 * A herdr title as shown: marked when cut at herdr's length (on the title as herdr gave it), then
 * without a leading or trailing "(multiline)" and the spaces it leaves. The record keeps it as is.
 */
export const herdrTitle = (title: string): string =>
  markCut(title, HERDR_TITLE_CUT).replace(MULTILINE, '').trim();

/**
 * A hosted session's name: its title; when that is only its folder's name (what a session
 * started without one gets), the name the owner gave its Claude session with Rename, else Claude's
 * own title for it, when the board knows it, else the first words of its first prompt (only shown:
 * the record keeps no title, so Claude's takes their place). A title brought over from herdr, which cuts its pane
 * titles, gives way to Claude's title when it is only the start of it; a title given in Vitrine
 * always wins. A title known to be cut (herdr's at its length, Claude Code's at its own) ends with
 * an ellipsis, as the board shows Claude's; herdr's "(multiline)" marker is left out (herdrTitle).
 */
export function hostedTitle(
  s: Pick<HostedSession, 'title' | 'cwd' | 'claudeTitle' | 'origin' | 'boardTitle' | 'firstPrompt'>,
): string {
  // The one rule (src/shared/session-title.ts), with the marks of a title known to be cut.
  const given = givenTitle(s, s.claudeTitle);
  const shown = given && s.origin === 'herdr' ? herdrTitle(given) : given;
  // A herdr title that was only the marker gives way to the rest.
  if (shown) return shown;
  const named = titleGiven(null, s.boardTitle, s.claudeTitle);
  if (named) return named;
  const claude = s.claudeTitle?.trim();
  const title = s.origin === 'herdr' ? herdrTitle(s.title ?? '') : s.title?.trim();
  return (
    (claude ? markCut(claude, CLAUDE_TITLE_CUT) : '') ||
    // Nothing has named it yet: what it was asked first tells it from the others in its folder.
    shortName(s.firstPrompt ?? '') ||
    title ||
    folderName(s.cwd)
  );
}

/**
 * What Rename puts back when the name is emptied: Claude's own title, else its first prompt's first
 * words, else the folder's name.
 */
export const automaticTitle = (
  s: Pick<HostedSession, 'cwd' | 'claudeTitle' | 'origin' | 'firstPrompt'>,
): string => hostedTitle({ ...s, title: null, boardTitle: null });

/** The longest short name, in characters: in a toast two buttons still stand beside it. */
export const SHORT_NAME = 60;

/** How long a toast with a way back stays, in ms: long enough to read it and to reach the button. */
export const UNDO_TOAST_MS = 8000;

/** A name with little room (a toast, a prompt used as a name): cut, at a word when one ends near. */
export function shortName(name: string): string {
  const chars = [...name.trim()];
  if (chars.length <= SHORT_NAME) return chars.join('');
  const cut = chars.slice(0, SHORT_NAME - 1).join('');
  const word = cut.lastIndexOf(' ');
  // No full stop or comma before the ellipsis.
  return `${(word > cut.length * 0.7 ? cut.slice(0, word) : cut).replace(/[\s.,;:]+$/, '')}…`;
}

/** Of the sessions asked to stop, those that run by what the list says now. */
export const stoppable = (
  asked: readonly Pick<HostedSession, 'id'>[],
  now: readonly HostedSession[],
): HostedSession[] => now.filter((s) => s.state === 'running' && asked.some((a) => a.id === s.id));

const WORD = /[A-Za-z0-9]/;

/** Where a ticket key stands in a text as a whole word (PRJ-12 is not in PRJ-123), any case; -1 if not. */
export function keyAt(text: string, key: string): number {
  const hay = text.toUpperCase();
  const needle = key.toUpperCase();
  if (!needle) return -1;
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
    const before = text.charAt(at - 1);
    const after = text.charAt(at + needle.length);
    if (!WORD.test(before) && !WORD.test(after)) return at;
  }
  return -1;
}

/**
 * A row's ticket and name: the first ticket on its own, the name without it in front. The key
 * shows once: a name that is only the key, or says it further on, stands alone without it.
 */
export function rowTitle(s: HostedSession): { ticket: string | null; name: string } {
  const name = hostedTitle(s);
  const ticket = s.tickets?.[0]?.trim() || null;
  if (!ticket) return { ticket: null, name };
  const at = keyAt(name, ticket);
  if (at > 0) return { ticket: null, name };
  if (at === -1) return { ticket, name };
  const rest = name.slice(ticket.length).replace(/^[\s:–—-]+/, '');
  return rest ? { ticket, name: rest } : { ticket: null, name };
}

/** A path with the home folder as ~ (macOS and Linux homes). */
export const shortPath = (path: string): string =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

export interface HostedLook {
  /** The dot's colour. */
  dot: SessionStatus;
  label: string;
  /** Waiting on the owner. */
  needsYou: boolean;
}

// Asking on its own screen before Claude has a status: the same rule as the count's.
export { asksTrust };

/** How a record's state reads: Claude's own status while it runs, sleeping (or waking) after. */
export function hostedLook(s: HostedSession): HostedLook {
  if (s.state === 'running') {
    if (s.status === 'waiting') return { dot: 'waiting', label: ASKING, needsYou: true };
    // Before Claude has a status: its folder trust dialog, or the login shell, waits on the owner.
    if (asksTrust(s)) {
      return { dot: 'waiting', label: TERMINAL.asksTrust, needsYou: true };
    }
    if (asksInShell(s)) {
      return { dot: 'waiting', label: TERMINAL.waitsInShell, needsYou: true };
    }
    if (s.status === 'idle') return { dot: 'idle', label: TERMINAL.idle, needsYou: false };
    if (s.status === 'busy') return { dot: 'busy', label: TERMINAL.working, needsYou: false };
    return { dot: 'busy', label: TERMINAL.starting, needsYou: false };
  }
  if (s.liveElsewhere) return { dot: 'ended', label: TERMINAL.elsewhere, needsYou: false };
  // A wake waits its turn, or starts.
  if (s.wakeAhead !== null && s.wakeAhead !== undefined) {
    return { dot: 'busy', label: LIFECYCLE.wakingAhead(s.wakeAhead), needsYou: false };
  }
  // Archived: named as the Terminal view's bar and the session's page name it, not as asleep.
  if (s.archivedAt != null) return { dot: 'ended', label: LIFECYCLE.archived, needsYou: false };
  // However it stopped (a rule, the owner, a restart, Claude exiting), it sleeps until opened;
  // why is said beside it (lib/lifecycle.ts).
  return { dot: 'ended', label: TERMINAL.sleeping, needsYou: false };
}

/** How many of the sessions ask now (a question, the folder trust dialog, the shell). */
export const askingCount = (sessions: readonly HostedSession[]): number =>
  sessions.filter((s) => hostedLook(s).needsYou).length;

/**
 * What a running session waits on, in its own words: Claude Code's ("permission prompt"), else
 * the line its login shell shows, quoted. Null when neither is known.
 */
export function waitingWords(
  s: Pick<HostedSession, 'state' | 'status' | 'waitingFor' | 'dialog' | 'dialogText'>,
): string | null {
  if (s.state !== 'running') return null;
  if (s.waitingFor) return s.waitingFor;
  return !s.status && s.dialog === 'shell' && s.dialogText ? `“${s.dialogText}”` : null;
}

/** How an exited session ended. Stopped, it sleeps as any other, by the owner's Stop. */
export function endedLabel(s: Pick<HostedSession, 'exitReason' | 'exitCode'>): string {
  if (s.exitReason === 'stopped') return LIFECYCLE.stoppedByYou;
  if (s.exitReason === 'untrusted') return TERMINAL.untrusted;
  if (s.exitReason === 'crashed') return TERMINAL.crashed(s.exitCode);
  return TERMINAL.exited;
}

/**
 * Why a wake that was taken did not bring the session up: there is no Claude Code to run. The wake
 * itself succeeds (a shell starts), so only how the shell ended tells. Null for any other end.
 */
export const startProblem = (
  s: Pick<HostedSession, 'state' | 'exitReason' | 'exitCode'>,
): string | null =>
  s.state !== 'running' && s.exitReason === 'crashed' && s.exitCode === COMMAND_NOT_FOUND
    ? TERMINAL.claudeMissing
    : null;

/**
 * The later of two views of one session, which may arrive the other way round: what the terminal's
 * socket says overtakes the answer to Wake when Claude ends as it starts (there is none to run),
 * and that answer still says it runs. A later start is later; of one start, the end is.
 */
export function laterView<T extends Pick<HostedSession, 'id' | 'state' | 'startedAt'>>(
  known: T | null | undefined,
  heard: T,
): T {
  if (known?.id !== heard.id) return heard;
  const [before, now] = [known.startedAt ?? 0, heard.startedAt ?? 0];
  if (now !== before) return now > before ? heard : known;
  return known.state !== 'running' && heard.state === 'running' ? known : heard;
}

/** The record hosting a Claude session, if one does. */
export const hostedFor = (
  sessions: readonly HostedSession[],
  claudeSessionId: string,
): HostedSession | undefined => sessions.find((s) => s.claudeSessionId === claudeSessionId);

/**
 * Folders to offer for a new session, most recent first: the hosted sessions' folders, the
 * board's sessions' and the projects' roots; each once, those matching `typed` (anywhere in
 * the path, any case) only.
 */
export function folderSuggestions(
  hosted: readonly HostedSession[],
  board: readonly Pick<SessionCard, 'cwd' | 'updatedAt' | 'startedAt'>[],
  roots: readonly (string | null)[],
  typed = '',
  limit = 6,
): string[] {
  const seen = new Map<string, number>();
  const add = (path: string | null | undefined, at: number) => {
    if (!path?.startsWith('/')) return;
    const clean = path.replace(/\/+$/, '') || '/';
    seen.set(clean, Math.max(seen.get(clean) ?? 0, at));
  };
  for (const s of hosted) add(s.cwd, s.lastAttachedAt ?? s.updatedAt);
  for (const s of board) add(s.cwd, s.updatedAt ?? s.startedAt ?? 0);
  for (const root of roots) add(root, 0);
  const words = typed.trim().toLowerCase().replace(/^~/, '');
  return [...seen.entries()]
    .filter(([path]) => !words || path.toLowerCase().includes(words))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([path]) => path);
}

export interface Notice {
  id: string;
  kind: 'waiting' | 'finished';
  title: string;
  body: string;
}

/**
 * What changed between two looks at the list that the owner would want to hear about: a
 * session that started waiting on them (a question, or the folder trust dialog), or one that
 * went from working to idle (its turn ended). A session seen for the first time is no news.
 */
export function noticesBetween(
  before: readonly HostedSession[] | null,
  after: readonly HostedSession[],
): Notice[] {
  if (!before) return [];
  const old = new Map(before.map((s) => [s.id, s]));
  const notices: Notice[] = [];
  for (const s of after) {
    const was = old.get(s.id);
    if (!was || s.state !== 'running') continue;
    const title = hostedTitle(s);
    const look = hostedLook(s);
    if (look.needsYou && !hostedLook(was).needsYou) {
      notices.push({
        id: s.id,
        kind: 'waiting',
        title: TERMINAL.needsYouNotice(title),
        body: waitingWords(s) ?? (s.status === 'waiting' ? shortPath(s.cwd) : look.label),
      });
    } else if (s.status === 'idle' && was.status === 'busy') {
      notices.push({
        id: s.id,
        kind: 'finished',
        title: TERMINAL.finishedNotice(title),
        body: shortPath(s.cwd),
      });
    }
  }
  return notices;
}

// The hosted sessions this page has seen in the list since it loaded. An id that leaves the list
// was removed; an id it never held was not found (the page cannot say it ever existed).
const seen = new Set<string>();

/** Notes the sessions a list answer holds. */
export function sawSessions(ids: Iterable<string>): void {
  for (const id of ids) seen.add(id);
}

/** Whether the list held this session at some point since the page loaded. */
export const sawSession = (id: string): boolean => seen.has(id);
