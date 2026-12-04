// Hosted sessions (Claude Code in Vitrine's own terminals) as the pages show them: their names,
// folders and states, the folders a new one may start in, and which changes are worth a
// notification. Plain data in, plain data out.
import type { HostedSession, SessionCard, SessionStatus } from '@shared/types';
import { NEEDS_YOU, TERMINAL } from './glossary';

/** The folder's last part. */
export const folderName = (cwd: string): string => cwd.replace(/\/+$/, '').split('/').pop() || cwd;

/** A hosted session's name: its title, else its folder's name. */
export const hostedTitle = (s: Pick<HostedSession, 'title' | 'cwd'>): string =>
  s.title?.trim() || folderName(s.cwd);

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

/** How a record's state reads: Claude's own status while it runs, how it ended after. */
export function hostedLook(s: HostedSession): HostedLook {
  if (s.state === 'running') {
    if (s.status === 'waiting') return { dot: 'waiting', label: NEEDS_YOU, needsYou: true };
    if (s.status === 'idle') return { dot: 'idle', label: TERMINAL.idle, needsYou: false };
    if (s.status === 'busy') return { dot: 'busy', label: TERMINAL.working, needsYou: false };
    return { dot: 'busy', label: TERMINAL.starting, needsYou: false };
  }
  if (s.state === 'sleeping') return { dot: 'ended', label: TERMINAL.sleeping, needsYou: false };
  return { dot: 'ended', label: endedLabel(s), needsYou: false };
}

/** How an exited session ended. */
export function endedLabel(s: Pick<HostedSession, 'exitReason' | 'exitCode'>): string {
  if (s.exitReason === 'stopped') return TERMINAL.stopped;
  if (s.exitReason === 'crashed') return TERMINAL.crashed(s.exitCode);
  return TERMINAL.exited;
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
 * session that started waiting on them, or one that went from working to idle (its turn ended).
 * A session seen for the first time is no news.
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
    if (s.status === 'waiting' && was.status !== 'waiting') {
      notices.push({
        id: s.id,
        kind: 'waiting',
        title: TERMINAL.needsYouNotice(title),
        body: s.waitingFor ?? shortPath(s.cwd),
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
