// The owner's comments on a session's changes (docs/reviews.md). Comments collect in one draft per
// session; one press sends them as one prompt (src/server/review-routes.ts types it, by the path
// of the page's own prompts). With the first comment the state of every repository of the session's
// changes is kept (review-snapshot.ts): "since your last review" compares it with now, so what
// changed while the owner was still reading is in it too.
//
// A comment keeps the version of the file it was written on, which says later whether its lines
// changed. Comments are the owner's words: no session reads or writes them here, and `vitrine sql`
// and the Data page do not show them (data.ts).
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';
import type {
  DiffFile,
  DiffRepository,
  DiffResponse,
  FileDiffResponse,
  Review,
  ReviewCommentRequest,
  ReviewResponse,
} from '../shared/types.ts';
import { hostedFor } from './answers.ts';
import { atomic, type Db, newId } from './db.ts';
import {
  capped,
  existing,
  git,
  lead,
  MAX_FILE_DIFF,
  MAX_FILES,
  type Plan,
  planDiffs,
  repositoryOf,
  safePath,
  shown,
} from './diff.ts';
import { SUBMODULES_SHUT } from './git.ts';
import {
  blobsOf,
  commentsSince,
  filesSince,
  keptObjects,
  type ReviewSnapshot,
  reviewObjects,
  takeSnapshot,
  withScratch,
} from './review-snapshot.ts';
import { plain, reviewPrompt, type SaidComment } from './review-text.ts';
import * as t from './schema.ts';

/** Why a comment or a review cannot be taken; `status` is the HTTP status it means. */
export class ReviewError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

export const COMMENT_MAX = 4_000;
/** What one prompt can carry: comments, and their words together. */
export const COMMENTS_MAX = 100;
const WORDS_MAX = 50_000;
/** Lines of one comment, and what of them is kept. */
const LINES_MAX = 2_000;
const SEEN_MAX = 20_000;
/** A file larger than this is not read for its lines. */
const FILE_MAX = 5 << 20;

export const CUT_OFF =
  'Sending was cut off. It may have arrived: look at the session before you send it again.';
export const NOT_HERE =
  'This session does not run in Vitrine. Resume it here to send it your comments; they are kept.';

type ReviewRow = typeof t.reviews.$inferSelect;
type CommentRow = typeof t.reviewComments.$inferSelect;

const snapshotsOf = (row: ReviewRow): ReviewSnapshot[] => JSON.parse(row.snapshots);

const draftOf = (db: Db, sessionId: string): ReviewRow | undefined =>
  db
    .select()
    .from(t.reviews)
    .where(and(eq(t.reviews.sessionId, sessionId), eq(t.reviews.state, 'draft')))
    .get();

const commentsOf = (db: Db, reviewId: string): CommentRow[] =>
  db
    .select()
    .from(t.reviewComments)
    .where(eq(t.reviewComments.reviewId, reviewId))
    .orderBy(asc(t.reviewComments.createdAt), asc(t.reviewComments.id))
    .all();

/** The looks at a session's files under way, each of which writes them to a folder of its own. */
const looking = new Map<string, Promise<unknown>>();

/** One look for all who ask the same while it is under way; `what` names everything it depends on. */
function oneLook<T>(what: readonly (string | null)[], look: () => Promise<T>): Promise<T> {
  const key = JSON.stringify(what);
  const now = looking.get(key) as Promise<T> | undefined;
  if (now) return now;
  const begun = look().finally(() => looking.delete(key));
  looking.set(key, begun);
  return begun;
}

// -------------------------------------------------------------------- read

/**
 * The session's review as it stands: the comments not sent, the last sent ones, what became of them.
 * `brief`: without what became of each comment's lines, which asks git.
 */
export async function readReview(
  db: Db,
  sessionId: string,
  { brief = false }: { brief?: boolean } = {},
): Promise<ReviewResponse> {
  const sent = db
    .select()
    .from(t.reviews)
    .where(and(eq(t.reviews.sessionId, sessionId), eq(t.reviews.state, 'sent')))
    .orderBy(desc(t.reviews.sentAt), desc(t.reviews.id))
    .all();
  const open =
    draftOf(db, sessionId) ??
    db
      .select()
      .from(t.reviews)
      .where(and(eq(t.reviews.sessionId, sessionId), eq(t.reviews.state, 'sending')))
      .get();
  const rows = [open, sent[0]].filter((r): r is ReviewRow => r !== undefined);
  const comments = new Map(rows.map((r) => [r.id, commentsOf(db, r.id)]));
  const asked = brief ? [] : [...comments.values()].flat();
  // A comment's place and lines stay as they were written: its id stands for them.
  const stands = await oneLook(['standing', sessionId, ...asked.map((c) => c.id)], () =>
    standing(db, sessionId, asked),
  );
  const shape = (row: ReviewRow | undefined): Review | null =>
    row
      ? {
          id: row.id,
          state: row.state as Review['state'],
          why: row.why,
          createdAt: row.createdAt,
          sentAt: row.sentAt,
          // A restored store has no folder of what was looked at: backups leave it out.
          compares: snapshotsOf(row).length > 0 && existsSync(keptMark(sessionId, row.id)),
          comments: (comments.get(row.id) ?? []).map((c) => ({
            id: c.id,
            repository: shown(c.repository) ?? '',
            path: c.path,
            place: c.place as ReviewCommentRequest['place'],
            sha: c.sha,
            side: c.side === 'old' ? 'old' : 'new',
            from: c.fromLine,
            to: c.toLine,
            lines: c.lines,
            text: c.text,
            createdAt: c.createdAt,
            ...(stands.get(c.id) ?? { since: 'unknown', lineNow: null }),
          })),
        }
      : null;
  const hosted = hostedFor(db, sessionId);
  return {
    sessionId,
    hostedId: hosted?.id ?? null,
    draft: shape(open),
    last: shape(sent[0]),
    earlier: Math.max(0, sent.length - 1),
    cannotSend: hosted ? null : NOT_HERE,
    now: Date.now(),
  };
}

type Standing = Pick<Review['comments'][number], 'since' | 'lineNow'>;

/** What became of each comment's lines, asked of every repository once. */
async function standing(
  db: Db,
  sessionId: string,
  comments: readonly CommentRow[],
): Promise<Map<string, Standing>> {
  const out = new Map<string, Standing>();
  if (comments.length === 0) return out;
  const plans = await planDiffs(db, sessionId);
  await withScratch(async (scratch) => {
    for (const top of new Set(comments.map((c) => c.repository))) {
      const ours = comments.filter((c) => c.repository === top);
      const plan = plans.find((p) => p.top === top);
      const now = plan && (await takeSnapshot(plan, scratch));
      if (!now) continue;
      const found = await commentsSince(
        now,
        ours.map((c) => ({
          path: c.path,
          side: c.side === 'old' ? 'old' : 'new',
          from: c.fromLine,
          to: c.toLine,
          blob: c.blob,
        })),
        keptObjects(reviewObjects(sessionId), scratch),
      );
      for (const [i, c] of ours.entries()) {
        const at = found[i];
        if (at) out.set(c.id, { since: at.since, lineNow: at.line });
      }
    }
  });
  return out;
}

// ------------------------------------------------------------------- write

/** As git counts them: a return inside a line ends none. */
const splitLines = (text: string) =>
  text.split('\n').map((line) => plain(line.replace(/\r+$/, '').replace(/\r/g, ' ')));

/** A file's lines: the break at its end begins no further one. */
const fileLines = (text: string) => splitLines(text.replace(/\n$/, ''));

/** An empty file beside the objects of a review says that they are there: no backup holds either. */
const keptMark = (sessionId: string, reviewId: string) =>
  join(reviewObjects(sessionId), '..', `kept-${reviewId}`);

/** The only place in `file` where `seen` stands, by its first line's number; null when none or several. */
export function findLines(file: readonly string[], seen: readonly string[]): number | null {
  let at: number | null = null;
  for (let i = 0; i + seen.length <= file.length; i++) {
    if (!seen.every((line, n) => file[i + n] === line)) continue;
    if (at !== null) return null;
    at = i + 1;
  }
  return at;
}

interface Anchor {
  blob: string | null;
  from: number | null;
  to: number | null;
  lines: string;
}

/** The plan of the repository a request names, as the diff does. */
function planOf(plans: Plan[], repository: string | null): Plan {
  const plan =
    repository === null
      ? lead(plans)
      : plans.find((p) => p.top !== null && shown(p.top) === repository);
  if (!plan?.top) throw new ReviewError('These changes are not there any more.', 409);
  return plan;
}

const NOT_IN_DIFF =
  'This file is no longer part of the session’s changes: open the changes again and look.';

/** The version of the file the comment is on, and its lines in it. */
async function anchor(
  db: Db,
  sessionId: string,
  plan: Plan,
  input: ReviewCommentRequest,
  objects: string,
): Promise<Anchor> {
  const top = plan.top ?? '';
  const env = keptObjects(objects);
  const old = input.side === 'old';
  const specs: string[] = [];
  const named = (list: readonly DiffFile[]) => {
    const file = list.find((f) => f.path === input.path);
    if (!file) throw new ReviewError(NOT_IN_DIFF, 409);
    return file;
  };
  const before = (file: DiffFile, at: string) => `${at}:${file.oldPath ?? file.path}`;
  const now = async () => {
    const snapshot = await takeSnapshot(plan, objects);
    if (!snapshot) throw new ReviewError('git did not answer. Try again in a moment.', 409);
    return snapshot;
  };
  if (input.place === 'committed') {
    const file = named(plan.files);
    specs.push(old ? before(file, plan.baseSha ?? '') : `${plan.headSha}:${input.path}`);
  } else if (input.place === 'commit') {
    const file = named(plan.files);
    const [sha] = input.sha ? await existing(top, [input.sha]) : [];
    if (!sha || !plan.shas?.includes(sha)) throw new ReviewError(NOT_IN_DIFF, 409);
    specs.push(`${sha}${old ? '^' : ''}:${input.path}`);
    if (old && file.oldPath) specs.push(before(file, `${sha}^`));
  } else if (input.place === 'uncommitted') {
    const file = named(plan.uncommitted);
    specs.push(old ? before(file, 'HEAD') : `${(await now()).tree}:${input.path}`);
  } else {
    const then = snapshotIn(db, sessionId, input.since ?? null, top);
    const snapshot = await now();
    const file = named((await filesSince(then, snapshot, env)) ?? []);
    specs.push(old ? before(file, then.tree) : `${snapshot.tree}:${input.path}`);
  }
  const at = plan.checkout ?? top;
  const blob = (await blobsOf(at, specs, env)).find((b) => b !== null) ?? null;
  const { from, to } = input;
  if (from === null || to === null) return { blob, from: null, to: null, lines: '' };
  const seen = input.seen === undefined ? null : splitLines(input.seen);
  const read = blob ? await git(at, ['cat-file', 'blob', blob], { env, maxBytes: FILE_MAX }) : null;
  const file = read?.code === 0 && !read.truncated ? fileLines(read.out.toString('utf8')) : null;
  const there = file?.slice(from - 1, to);
  if (file && there?.length === to - from + 1 && (!seen || seen.join('\n') === there.join('\n'))) {
    return { blob, from, to, lines: there.join('\n') };
  }
  // The file changed while it was being read: the lines are looked for where they went.
  const moved = file && seen?.length === to - from + 1 ? findLines(file, seen) : null;
  if (moved && seen)
    return { blob, from: moved, to: moved + seen.length - 1, lines: seen.join('\n') };
  if (!seen) throw new ReviewError(`${input.path} has no ${from} to ${to}.`, 400);
  return { blob: null, from, to, lines: seen.join('\n') };
}

/** What a request says, held to its limits. */
function checked(input: ReviewCommentRequest): ReviewCommentRequest {
  const text = plain(input.text).trim();
  if (!text) throw new ReviewError('A comment needs words.', 400);
  if (text.length > COMMENT_MAX) {
    throw new ReviewError(`A comment has at most ${COMMENT_MAX} characters.`, 400);
  }
  if (!safePath(input.path)) throw new ReviewError('Not a file of these changes.', 400);
  const { from, to } = input;
  const whole = from === null && to === null;
  const lines =
    Number.isInteger(from) && Number.isInteger(to) && (from ?? 0) >= 1 && (to ?? 0) >= (from ?? 0);
  if (!whole && !lines) throw new ReviewError('Name a first line and a last one after it.', 400);
  if (lines && (to ?? 0) - (from ?? 0) >= LINES_MAX) {
    throw new ReviewError(`A comment is on at most ${LINES_MAX} lines.`, 400);
  }
  if ((input.seen?.length ?? 0) > SEEN_MAX) {
    throw new ReviewError('These lines are too long to quote: choose fewer.', 400);
  }
  return { ...input, text };
}

const TOO_MANY = `One review holds ${COMMENTS_MAX} comments and ${WORDS_MAX.toLocaleString('en-US')} characters: send these first.`;

function roomFor(db: Db, reviewId: string, text: string, but?: string): void {
  const others = commentsOf(db, reviewId).filter((c) => c.id !== but);
  const words = others.reduce((sum, c) => sum + c.text.length, text.length);
  if (others.length >= COMMENTS_MAX || words > WORDS_MAX) throw new ReviewError(TOO_MANY, 409);
}

/** Adds a comment to the session's draft, which the first one begins. */
export async function addComment(
  db: Db,
  sessionId: string,
  request: ReviewCommentRequest,
  now = Date.now(),
): Promise<void> {
  const input = checked(request);
  const open = draftOf(db, sessionId);
  if (open) roomFor(db, open.id, input.text);
  const plans = await planDiffs(db, sessionId);
  const plan = planOf(plans, input.repository);
  const objects = reviewObjects(sessionId, true);
  const at = await anchor(db, sessionId, plan, input, objects);
  const look = async () => {
    const snapshots: ReviewSnapshot[] = [];
    for (const p of plans) {
      const s = await takeSnapshot(p, objects);
      if (s) snapshots.push({ top: s.top, tree: s.tree, paths: s.paths, leftOut: s.leftOut });
    }
    return snapshots;
  };
  let snapshots = open ? null : await look();
  const add = () => {
    // Another press may have begun it meanwhile, or sent it.
    let id = draftOf(db, sessionId)?.id;
    if (!id) {
      if (!snapshots) return false;
      id = newId();
      writeFileSync(keptMark(sessionId, id), '', { mode: 0o600 });
      db.insert(t.reviews)
        .values({
          id,
          sessionId,
          snapshots: JSON.stringify(snapshots),
          createdAt: now,
          stateAt: now,
        })
        .run();
    }
    roomFor(db, id, input.text);
    db.insert(t.reviewComments)
      .values({
        id: newId(),
        reviewId: id,
        repository: plan.top ?? '',
        path: input.path,
        place: input.place,
        sha: input.place === 'commit' ? (input.sha ?? null) : null,
        side: input.side,
        fromLine: at.from,
        toLine: at.to,
        lines: at.lines,
        blob: at.blob,
        text: input.text,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return true;
  };
  if (atomic(db, add)) return;
  snapshots = await look();
  atomic(db, add);
}

/** A comment of the session's draft; one that was sent is as the session read it. */
function ownDraft(db: Db, sessionId: string, commentId: string): CommentRow {
  const row = db
    .select()
    .from(t.reviewComments)
    .innerJoin(t.reviews, eq(t.reviews.id, t.reviewComments.reviewId))
    .where(and(eq(t.reviewComments.id, commentId), eq(t.reviews.sessionId, sessionId)))
    .get();
  if (!row) throw new ReviewError('No such comment.', 404);
  if (row.reviews.state !== 'draft') {
    throw new ReviewError('This comment was sent: write another one.', 409);
  }
  return row.review_comments;
}

export function editComment(
  db: Db,
  sessionId: string,
  commentId: string,
  words: string,
  now = Date.now(),
): void {
  atomic(db, () => {
    const comment = ownDraft(db, sessionId, commentId);
    const text = plain(words).trim();
    if (!text) throw new ReviewError('A comment needs words.', 400);
    if (text.length > COMMENT_MAX) {
      throw new ReviewError(`A comment has at most ${COMMENT_MAX} characters.`, 400);
    }
    roomFor(db, comment.reviewId, text, comment.id);
    db.update(t.reviewComments)
      .set({ text, updatedAt: now })
      .where(eq(t.reviewComments.id, commentId))
      .run();
  });
}

/** Takes a comment out of the draft, and the draft with its last one. */
export function removeComment(db: Db, sessionId: string, commentId: string): void {
  atomic(db, () => {
    const { reviewId } = ownDraft(db, sessionId, commentId);
    db.delete(t.reviewComments).where(eq(t.reviewComments.id, commentId)).run();
    if (commentsOf(db, reviewId).length === 0) {
      db.delete(t.reviews).where(eq(t.reviews.id, reviewId)).run();
    }
  });
}

/** A comment as a command names it: on a file as it is now, and lines of it. */
export interface NamedComment {
  path: string;
  from: number | null;
  to: number | null;
  text: string;
}

/**
 * `vitrine session review`: comments on files of a session's changes, with their lines as the files
 * stand now. Nothing is kept: they are the words of who runs the command, not the owner's draft.
 */
export async function namedComments(
  db: Db,
  sessionId: string,
  asked: readonly NamedComment[],
): Promise<SaidComment[]> {
  if (asked.length > COMMENTS_MAX) throw new ReviewError(TOO_MANY, 400);
  const plans = await planDiffs(db, sessionId);
  return withScratch(async (scratch) => {
    const out: SaidComment[] = [];
    for (const one of asked) {
      const input = checked({ ...one, repository: null, place: 'committed', side: 'new' });
      const plan = plans.find((p) =>
        [...p.files, ...p.uncommitted].some((f) => f.path === input.path),
      );
      const now = plan && (await takeSnapshot(plan, scratch));
      if (!now) throw new ReviewError(`${input.path} is not a file this session changed.`, 400);
      const { from, to } = input;
      let lines = '';
      if (from !== null && to !== null) {
        const spec = `${now.tree}:${input.path}`;
        const env = keptObjects(scratch);
        const read = await git(now.top, ['cat-file', 'blob', spec], { env, maxBytes: FILE_MAX });
        const file = read.code === 0 ? fileLines(read.out.toString('utf8')) : [];
        if (to > file.length) {
          throw new ReviewError(`${input.path} has ${file.length} lines: there is no ${to}.`, 400);
        }
        lines = file.slice(from - 1, to).join('\n');
      }
      out.push({
        repository: shown(now.top) ?? '',
        path: input.path,
        place: 'committed',
        sha: null,
        side: 'new',
        from,
        to,
        lines,
        text: input.text,
      });
    }
    return out;
  });
}

// -------------------------------------------------------------------- sent

/**
 * Takes the draft for sending, once, and gives its prompt: what two presses ask for is typed by one
 * of them. Null when it was sent before.
 */
export function claimReview(
  db: Db,
  sessionId: string,
  reviewId: string,
  now = Date.now(),
): string | null {
  return atomic(db, () => {
    const row = db
      .select()
      .from(t.reviews)
      .where(and(eq(t.reviews.id, reviewId), eq(t.reviews.sessionId, sessionId)))
      .get();
    if (!row) throw new ReviewError('These comments are not there any more.', 404);
    if (row.state === 'sent') return null;
    if (row.state !== 'draft') throw new ReviewError('These comments are being sent now.', 409);
    db.update(t.reviews)
      .set({ state: 'sending', why: null, stateAt: now })
      .where(eq(t.reviews.id, reviewId))
      .run();
    return reviewPrompt(
      commentsOf(db, reviewId).map((c) => ({
        repository: shown(c.repository) ?? '',
        path: c.path,
        place: c.place as ReviewCommentRequest['place'],
        sha: c.sha,
        side: c.side === 'old' ? 'old' : 'new',
        from: c.fromLine,
        to: c.toLine,
        lines: c.lines,
        text: c.text,
      })),
    );
  });
}

export function reviewSent(db: Db, reviewId: string, now = Date.now()): void {
  db.update(t.reviews)
    .set({ state: 'sent', why: null, stateAt: now, sentAt: now })
    .where(eq(t.reviews.id, reviewId))
    .run();
}

/** Not sent: a draft again, with the reason. One begun meanwhile joins it: the older look is kept. */
export function reviewNotSent(db: Db, reviewId: string, why: string, now = Date.now()): void {
  atomic(db, () => {
    const row = db.select().from(t.reviews).where(eq(t.reviews.id, reviewId)).get();
    if (row?.state !== 'sending') return;
    const begun = draftOf(db, row.sessionId);
    if (begun) {
      db.update(t.reviewComments)
        .set({ reviewId })
        .where(eq(t.reviewComments.reviewId, begun.id))
        .run();
      db.delete(t.reviews).where(eq(t.reviews.id, begun.id)).run();
    }
    db.update(t.reviews)
      .set({ state: 'draft', why, stateAt: now })
      .where(eq(t.reviews.id, reviewId))
      .run();
  });
}

/** As the server starts: what the one before it was sending when it stopped is a draft again. */
export function settleReviews(db: Db): void {
  const cut = db
    .select({ id: t.reviews.id })
    .from(t.reviews)
    .where(eq(t.reviews.state, 'sending'))
    .all();
  for (const { id } of cut) reviewNotSent(db, id, CUT_OFF);
}

// ------------------------------------------------------ since the last review

/** The state a review of this session kept of a repository. */
function snapshotIn(
  db: Db,
  sessionId: string,
  reviewId: string | null,
  top: string,
): ReviewSnapshot {
  const row = reviewId ? sentReview(db, sessionId, reviewId) : null;
  const kept = row && snapshotsOf(row).find((s) => s.top === top);
  if (!kept) throw new ReviewError('Vitrine did not keep what that review looked at.', 404);
  return kept;
}

function sentReview(db: Db, sessionId: string, reviewId: string): ReviewRow {
  const row = db
    .select()
    .from(t.reviews)
    .where(
      and(
        eq(t.reviews.id, reviewId),
        eq(t.reviews.sessionId, sessionId),
        isNotNull(t.reviews.sentAt),
      ),
    )
    .get();
  if (!row) throw new ReviewError('No such review.', 404);
  return row;
}

const sum = (files: readonly DiffFile[], of: 'added' | 'removed') =>
  files.reduce((total, f) => total + (f[of] ?? 0), 0);

/** The session's changes since that review, committed or not; a repository it did not see whole. */
export const diffSince = (db: Db, sessionId: string, reviewId: string): Promise<DiffResponse> =>
  oneLook(['since', sessionId, reviewId], () => lookSince(db, sessionId, reviewId));

async function lookSince(db: Db, sessionId: string, reviewId: string): Promise<DiffResponse> {
  const review = sentReview(db, sessionId, reviewId);
  const snapshots = snapshotsOf(review);
  const plans = (await planDiffs(db, sessionId)).filter((p) => p.top !== null);
  const repositories = await withScratch(async (scratch) => {
    const env = keptObjects(reviewObjects(sessionId), scratch);
    const out: DiffRepository[] = [];
    for (const plan of plans) {
      const whole = repositoryOf(plan);
      const then = snapshots.find((s) => s.top === plan.top);
      if (!then || plan.state !== 'ready') {
        out.push(whole);
        continue;
      }
      const now = await takeSnapshot(plan, scratch);
      const files = now && (await filesSince(then, now, env));
      const since = {
        at: review.createdAt,
        leftOut: Math.max(then.leftOut, now?.leftOut ?? 0),
        ...(now ? { tree: now.tree } : {}),
      };
      const none = { added: 0, removed: 0, filesTotal: 0, files: [], uncommitted: [] };
      out.push(
        files
          ? {
              ...whole,
              ...none,
              files: files.slice(0, MAX_FILES),
              filesTotal: files.length,
              added: sum(files, 'added'),
              removed: sum(files, 'removed'),
              since,
            }
          : { ...whole, ...none, state: 'unavailable', reason: 'git-failed', since },
      );
    }
    return out;
  });
  const first =
    repositories.find((r) => r.state === 'ready' && r.files.length + r.uncommitted.length > 0) ??
    repositories[0] ??
    repositoryOf(lead(await planDiffs(db, sessionId)));
  return { sessionId, ...first, repositories, now: Date.now() };
}

/** One file of diffSince, in a repository the review saw. */
export async function fileDiffSince(
  db: Db,
  sessionId: string,
  reviewId: string,
  path: string,
  repository: string | null,
): Promise<FileDiffResponse> {
  const answer = (fields: Partial<FileDiffResponse>): FileDiffResponse => ({
    sessionId,
    path,
    state: 'unavailable',
    reason: null,
    binary: false,
    diff: null,
    truncated: false,
    now: Date.now(),
    ...fields,
  });
  const snapshots = snapshotsOf(sentReview(db, sessionId, reviewId));
  const plans = await planDiffs(db, sessionId);
  const plan =
    repository === null
      ? lead(plans)
      : plans.find((p) => p.top !== null && shown(p.top) === repository);
  const then = snapshots.find((s) => s.top === plan?.top);
  if (!plan?.top || !then || !safePath(path)) return answer({ reason: 'not-in-diff' });
  return withScratch(async (scratch) => {
    const env = keptObjects(reviewObjects(sessionId), scratch);
    const now = await takeSnapshot(plan, scratch);
    const files = now && (await filesSince(then, now, env));
    if (!files) return answer({ reason: 'git-failed' });
    const file = files.find((f) => f.path === path);
    if (!file) return answer({ reason: 'not-in-diff' });
    if (file.binary) return answer({ state: 'ready', binary: true });
    const paths = [...(file.oldPath ? [file.oldPath] : []), path].map((p) => `:(literal)${p}`);
    const r = await git(
      then.top,
      [
        'diff',
        '-M',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        SUBMODULES_SHUT,
        then.tree,
        now.tree,
        '--',
        ...paths,
      ],
      { maxBytes: MAX_FILE_DIFF + 1, env },
    );
    if (r.code !== 0) return answer({ reason: 'git-failed' });
    return answer({ state: 'ready', ...capped(r.out, MAX_FILE_DIFF, r.truncated) });
  });
}
