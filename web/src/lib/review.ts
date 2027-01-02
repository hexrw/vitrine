// The owner's comments on the lines of a session's changes (docs/reviews.md): which lines a pointer
// took, what they say, and where a comment stands in a diff read later. Plain data in and out; the
// words are in glossary-review.ts.
import type {
  ReviewComment,
  ReviewCommentRequest,
  ReviewPlace,
  ReviewResponse,
} from '@shared/types';

/** new: the lines as they are in that version; old: the ones it removed. */
export type Side = 'new' | 'old';

/** One line of a diff: its number on each side, null on the side that has no such line. */
export interface ShownLine {
  old: number | null;
  new: number | null;
  text: string;
  /** Lines of one hunk follow one another in the file. */
  hunk: number;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** The lines of one file's diff, as the viewer shows them. */
export function shownLines(diff: string): ShownLine[] {
  const out: ShownLine[] = [];
  let hunk = -1;
  let before = 0;
  let after = 0;
  for (const line of diff.split('\n')) {
    const head = HUNK.exec(line);
    if (head) {
      hunk++;
      before = Number(head[1]);
      after = Number(head[2]);
      continue;
    }
    if (hunk < 0) continue;
    const text = line.slice(1);
    if (line.startsWith('+')) out.push({ old: null, new: after++, text, hunk });
    else if (line.startsWith('-')) out.push({ old: before++, new: null, text, hunk });
    else if (line.startsWith(' ')) out.push({ old: before++, new: after++, text, hunk });
  }
  return out;
}

/** A line as it was pressed. */
export interface Spot {
  side: Side;
  line: number;
}

export interface Lines {
  side: Side;
  from: number;
  to: number;
}

const only = ({ side, line }: Spot): Lines => ({ side, from: line, to: line });

/**
 * The lines from one that was pressed to another, whichever comes first, within the first one's
 * hunk. A comment is on one version of the file: the new one, unless every line taken was removed
 * or stands unchanged among removed ones. `apart`: side by side, where a column is one version, and
 * its lines that stand in both are those of the new one all the same.
 */
export function linesBetween(
  lines: readonly ShownLine[],
  first: Spot,
  other: Spot,
  apart = false,
): Lines {
  const at = (spot: Spot) => lines.findIndex((l) => l[spot.side] === spot.line);
  const a = at(first);
  const b = at(other);
  const hunk = lines[a]?.hunk;
  if (hunk === undefined || b < 0) return only(first);
  const taken = lines.slice(Math.min(a, b), Math.max(a, b) + 1).filter((l) => l.hunk === hunk);
  const ours = apart ? taken.filter((l) => l[first.side] !== null) : taken;
  const side: Side = ours.every((l) => l.old !== null && l.new !== null)
    ? 'new'
    : apart
      ? first.side
      : taken.some((l) => l.old === null)
        ? 'new'
        : 'old';
  const numbers = taken.flatMap((l) => l[side] ?? []);
  const from = numbers[0];
  const to = numbers.at(-1);
  return from === undefined || to === undefined ? only(first) : { side, from, to };
}

/** What these lines say, when all of them are shown; null otherwise. */
export function wordsOf(lines: readonly ShownLine[], { side, from, to }: Lines): string | null {
  const by = new Map(lines.flatMap((l) => (l[side] === null ? [] : [[l[side], l.text] as const])));
  const out: string[] = [];
  for (let n = from; n <= to; n++) {
    const text = by.get(n);
    if (text === undefined) return null;
    out.push(text);
  }
  return out.join('\n');
}

/** Lines that were taken, with what they said then; null when the diff did not show all of them. */
export interface Taken extends Lines {
  seen: string | null;
}

export const takenOf = (lines: readonly ShownLine[], at: Lines): Taken => ({
  side: at.side,
  from: at.from,
  to: at.to,
  seen: wordsOf(lines, at),
});

/**
 * Where lines that were taken stand in the diff as it is shown now, which another version of the
 * file may have moved: by what they said, never by their numbers alone. Null when they are not
 * shown any more, or in several places. `sha`: of the one commit they were taken in.
 */
export function takenNow(
  pieces: readonly Piece[],
  sha: string | null,
  { seen, side, from, to }: Taken,
): { piece: number; lines: Lines } | null {
  const ours = [...pieces.entries()].filter(([, p]) => p.sha === sha);
  const same = { side, from, to };
  if (seen === null) return ours[0] ? { piece: ours[0][0], lines: same } : null;
  const still = ours.find(([, p]) => wordsOf(p.lines, same) === seen);
  if (still) return { piece: still[0], lines: same };
  const said = seen.split('\n');
  const found: { piece: number; lines: Lines }[] = [];
  for (const [piece, p] of ours) {
    const shown = p.lines.filter((l) => l[side] !== null);
    for (const [i, line] of shown.entries()) {
      const start = line[side] ?? 0;
      const here = said.every(
        (text, k) => shown[i + k]?.text === text && shown[i + k]?.[side] === start + k,
      );
      if (here) found.push({ piece, lines: { side, from: start, to: start + to - from } });
    }
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The lines field: "12", "12-18", "12 to 18"; empty is the whole file; null is none of these. */
export function readLines(field: string): { from: number; to: number } | 'whole' | null {
  const words = field.trim();
  if (words === '') return 'whole';
  const m = /^(\d{1,7})(?:\s*(?:-|–|to)\s*(\d{1,7}))?$/.exec(words);
  if (!m) return null;
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (from < 1 || to < 1) return null;
  return { from: Math.min(from, to), to: Math.max(from, to) };
}

export const linesField = (lines: Lines | null): string =>
  lines === null ? '' : lines.from === lines.to ? String(lines.from) : `${lines.from}-${lines.to}`;

// ------------------------------------------------------------ where a comment stands

/** Which list of a session's files: on its branch, not committed yet, or since the last review. */
export type Section = 'committed' | 'uncommitted' | 'since';

/** A piece of a file's diff as the viewer draws it; `sha`: of the one commit it shows. */
export interface Piece {
  sha: string | null;
  lines: readonly ShownLine[];
}

const clean = (text: string | undefined) => text?.replace(/\r$/, '');

/** Whether the comment's lines stand on that side with the last one at `last`, as far as shown. */
function fits({ lines }: Piece, side: Side, last: number, said: readonly string[]): boolean {
  const first = last - said.length + 1;
  let seen = false;
  for (const line of lines) {
    const n = line[side];
    if (n === null || n < first || n > last) continue;
    if (clean(line.text) !== clean(said[n - first])) return false;
    seen ||= n === last;
  }
  return seen;
}

const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** Under which line of which piece a comment stands, when the diff still shows its lines. */
export function spotOf(
  comment: ReviewComment,
  section: Section,
  pieces: readonly Piece[],
): (Spot & { piece: number }) | null {
  const { from, to, side, sha } = comment;
  if (from === null || to === null) return null;
  const said = comment.lines.split('\n');
  for (const [piece, p] of pieces.entries()) {
    const ours = p.sha === null || (sha !== null && sameCommit(p.sha, sha));
    if (!ours) continue;
    const places: Spot[] = [];
    if (p.sha === null && side === 'new' && comment.lineNow !== null) {
      places.push({ side, line: comment.lineNow + to - from });
    }
    places.push({ side, line: to });
    // What it was written on is the earlier version there, when the lines changed since.
    if (section === 'since' && side === 'new') places.push({ side: 'old', line: to });
    const found = places.find((s) => fits(p, s.side, s.line, said));
    if (found) return { ...found, piece };
  }
  return null;
}

/**
 * In one column, a comment on removed lines stands below the whole change they are part of, so that
 * what went and what came in its place are read together.
 */
export function belowChange(lines: readonly ShownLine[], spot: Spot): Spot {
  let i = lines.findIndex((l) => l[spot.side] === spot.line);
  if (lines[i]?.new !== null) return spot;
  for (let next = lines[i + 1]; next?.hunk === lines[i]?.hunk; next = lines[i + 1]) {
    if (next?.old !== null && next?.new !== null) break;
    i++;
  }
  const last = lines[i];
  if (typeof last?.new === 'number') return { side: 'new', line: last.new };
  return typeof last?.old === 'number' ? { side: 'old', line: last.old } : spot;
}

/** In which of a file's sections a comment stands: where it was written, else where the file is. */
export function sectionOf(
  place: ReviewPlace,
  has: { committed: boolean; uncommitted: boolean },
): Section | null {
  const later = place === 'uncommitted' || place === 'since';
  if (later) return has.uncommitted ? 'uncommitted' : has.committed ? 'committed' : null;
  return has.committed ? 'committed' : has.uncommitted ? 'uncommitted' : null;
}

/** A comment and the review it is in. */
export interface ShownComment {
  comment: ReviewComment;
  /** Its words can be changed until it is sent. */
  draft: boolean;
}

/** What is shown among the lines: the comments not sent yet, and the last review's. */
export function shownComments(review: ReviewResponse | undefined): ShownComment[] {
  if (!review) return [];
  return [
    ...(review.draft?.comments ?? []).map((comment) => ({
      comment,
      draft: review.draft?.state === 'draft',
    })),
    ...(review.last?.comments ?? []).map((comment) => ({ comment, draft: false })),
  ];
}

/** The same comment to write again, after an Undo. `since`: the review it was compared with. */
export const againOf = (comment: ReviewComment, since: string | null): ReviewCommentRequest => ({
  repository: comment.repository,
  path: comment.path,
  place: comment.place,
  sha: comment.sha,
  since: comment.place === 'since' ? since : null,
  side: comment.side,
  from: comment.from,
  to: comment.to,
  ...(comment.from === null ? {} : { seen: comment.lines }),
  text: comment.text,
});

/** The key a file of a list is kept open by. */
export const fileKey = (repository: string | null, section: Section, path: string): string =>
  `${repository ?? ''}\n${section}\n${path}`;
