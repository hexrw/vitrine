// A session's code changes: the summary in words, and git's diff text cut into parts to show.
import type { DiffFileStatus, DiffRepository, DiffResponse, DiffUnavailable } from '@shared/types';

export interface DiffPart {
  /** The commit this part comes from, in 'commits' mode; null for a plain diff. */
  sha: string | null;
  subject: string | null;
  diff: string;
}

const COMMIT = /^commit ([0-9a-f]{4,64})\s*$/;

const trimEnd = (lines: string[]) => {
  let end = lines.length;
  while (end > 0 && lines[end - 1]?.trim() === '') end--;
  return lines.slice(0, end).join('\n');
};

/**
 * Git's text for one file, cut into its commits: in 'commits' mode the server
 * sends each of the session's commits touching the file in turn, each headed
 * "commit <sha>" and its subject. A plain diff stays one part.
 */
export function splitCommits(text: string): DiffPart[] {
  if (!text.trim()) return [];
  const lines = text.split('\n');
  if (!COMMIT.test(lines[0] ?? '')) return [{ sha: null, subject: null, diff: trimEnd(lines) }];
  const parts: DiffPart[] = [];
  let current: { sha: string; subject: string | null; body: string[]; inDiff: boolean } | null =
    null;
  const close = () => {
    if (current)
      parts.push({ sha: current.sha, subject: current.subject, diff: trimEnd(current.body) });
  };
  for (const line of lines) {
    const commit = COMMIT.exec(line);
    // Diff lines always start with a space, a sign, "@@" or a header word, never with "commit ".
    if (commit?.[1]) {
      close();
      current = { sha: commit[1], subject: null, body: [], inDiff: false };
      continue;
    }
    if (!current) continue;
    if (!current.inDiff && line.startsWith('diff --git')) current.inDiff = true;
    if (current.inDiff) current.body.push(line);
    else if (current.subject === null && line.trim()) current.subject = line.trim();
  }
  close();
  return parts;
}

/**
 * One file's diff cut between hunks into pieces of about `maxLines` lines,
 * each with the file's header, so a long diff can be shown a piece at a time.
 * A hunk longer than that stays whole; a diff without hunks stays whole.
 */
export function chunkDiff(diff: string, maxLines: number): string[] {
  const lines = diff.split('\n');
  const first = lines.findIndex((l) => l.startsWith('@@'));
  if (first < 0) return [diff];
  const header = lines.slice(0, first);
  const hunks: string[][] = [];
  for (const line of lines.slice(first)) {
    if (line.startsWith('@@') || hunks.length === 0) hunks.push([line]);
    else hunks[hunks.length - 1]?.push(line);
  }
  const pieces: string[][] = [];
  let size = 0;
  for (const hunk of hunks) {
    const current = pieces[pieces.length - 1];
    if (current && size + hunk.length <= maxLines) {
      current.push(...hunk);
      size += hunk.length;
    } else {
      pieces.push([...hunk]);
      size = hunk.length;
    }
  }
  return pieces.map((piece) => [...header, ...piece].join('\n'));
}

/** Lines per piece: each piece is prepared and shown in a task of its own, so none runs long. */
const PIECE_LINES = 240;

export interface DiffPiece {
  key: string;
  /** The commit it belongs to, shown above its first piece (commits mode). */
  sha: string | null;
  subject: string | null;
  first: boolean;
  diff: string;
}

/** One file's diff in the pieces the viewer draws one after another. */
export const diffPieces = (text: string): DiffPiece[] =>
  splitCommits(text).flatMap((part, p) =>
    chunkDiff(part.diff, PIECE_LINES).map((diff, i) => ({
      key: `${p}:${i}`,
      sha: part.sha,
      subject: part.subject,
      first: i === 0,
      diff,
    })),
  );

/** "app/[slug]/page.tsx" → its folder "app/[slug]/" and its name "page.tsx". */
export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf('/');
  return at < 0
    ? { dir: '', name: path }
    : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}

const n = (value: number) => value.toLocaleString('en-US');
const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

const SHORT: Record<DiffUnavailable, string> = {
  'other-host': 'On another machine',
  'no-folder': 'No folder on record',
  'no-repository': 'Not in a git repository',
  'no-branch': 'Its branch is gone',
  'git-failed': 'Git did not answer',
};

/** The Changes row's line: "39 files, +3,263 −694", or why there is nothing to show. */
/** Every repository of the session's changes; the response itself for a server that lists none. */
export function repositoriesOf(diff: DiffResponse): DiffRepository[] {
  return diff.repositories && diff.repositories.length > 0 ? diff.repositories : [diff];
}

/** The changes in one line: files and lines committed (across repositories), and what is not. */
export function diffSummary(diff: DiffResponse): string {
  const ready = repositoriesOf(diff).filter((r) => r.state === 'ready');
  if (ready.length === 0) {
    return diff.state === 'unavailable' && diff.reason ? SHORT[diff.reason] : 'Unavailable';
  }
  const sum = (of: (r: DiffRepository) => number) => ready.reduce((total, r) => total + of(r), 0);
  const filesTotal = sum((r) => r.filesTotal);
  const pending = sum((r) => r.uncommitted.length);
  if (filesTotal === 0) {
    return pending > 0 ? `${files(pending)} not committed` : 'No changes';
  }
  const changed = ready.filter((r) => r.filesTotal > 0 || r.uncommitted.length > 0).length;
  const where = changed > 1 ? ` in ${changed} repositories` : '';
  const committed = `${files(filesTotal)}${where}, +${n(sum((r) => r.added))} −${n(sum((r) => r.removed))}`;
  return pending > 0 ? `${committed}, ${pending} not committed` : committed;
}

const LONG: Record<DiffUnavailable | 'not-in-diff', string> = {
  'other-host':
    'This session ran on another machine, so its repository is not here to compare against.',
  'no-folder': 'Vitrine has no folder on record for this session, so there is nothing to compare.',
  'no-repository':
    'Its folder is gone or is not a git repository, so there are no code changes to show.',
  'no-branch':
    'Its branch is gone and none of the commits it made are left in the repository, so there is nothing to compare.',
  'git-failed': 'Git refused or took too long to answer. Try again in a moment.',
  'not-in-diff':
    "This file is no longer part of the session's changes; the list may be out of date.",
};

/** Why changes cannot be shown, in a sentence. */
export const unavailableText = (reason: DiffUnavailable | 'not-in-diff') => LONG[reason];

/** One letter per status, as git prints them, and its word. */
export const FILE_STATUS: Record<DiffFileStatus, { letter: string; word: string }> = {
  added: { letter: 'A', word: 'Added' },
  modified: { letter: 'M', word: 'Modified' },
  deleted: { letter: 'D', word: 'Deleted' },
  renamed: { letter: 'R', word: 'Renamed' },
  copied: { letter: 'C', word: 'Copied' },
  typechange: { letter: 'T', word: 'Type changed' },
  untracked: { letter: 'U', word: 'New, not committed' },
};
