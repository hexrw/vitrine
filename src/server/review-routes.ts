// The owner's comments on a session's changes (docs/reviews.md; the contract in src/shared/types.ts,
// "comments on changes"). The comments are on the board's app; sending types into the session, so it
// is on the terminal bridge, with its token. Who may call them: the owner and a paired device. A
// Claude Code session and a linked computer are refused by the gate (owner-table.ts,
// computer-may.ts), the reading of comments included; from outside they are read with the board
// access token, since what is not sent yet is among them.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { findHosted } from '../core/hosted.ts';
import {
  addComment,
  CUT_OFF,
  claimReview,
  editComment,
  NOT_HERE,
  ReviewError,
  readReview,
  removeComment,
  reviewNotSent,
  reviewSent,
} from '../core/reviews.ts';
import { secret } from '../core/secrets.ts';
import { sendAsOwner } from '../core/sent-from.ts';
import { getSession } from '../core/store.ts';
import { DaemonError } from '../daemon/client.ts';
import type { ReviewCommentRequest, ReviewPlace, ReviewResponse } from '../shared/types.ts';
import { promptSession } from './chat-routes.ts';
import { sentFrom } from './sent-from.ts';
import { writeRefused } from './settings-routes.ts';

type Body = Record<string, unknown>;

const PLACES: ReadonlySet<unknown> = new Set<ReviewPlace>([
  'committed',
  'uncommitted',
  'commit',
  'since',
]);
const SHA = /^[0-9a-f]{7,64}$/;

/** An answer of reviews.ts, its refusals in words. */
export async function reviewAnswer<T extends object>(
  c: Context,
  run: () => Promise<T>,
): Promise<Response> {
  try {
    return c.json(await run());
  } catch (error) {
    if (error instanceof ReviewError) return c.json({ error: error.message }, error.status);
    throw error;
  }
}

async function bodyOf(c: Context): Promise<Body> {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ReviewError('expected a JSON object', 400);
  }
  return body as Body;
}

const wordsOf = (body: Body): string => {
  if (typeof body.text !== 'string') throw new ReviewError('expected { text }', 400);
  return body.text;
};

function commentOf(body: Body): ReviewCommentRequest {
  const bad = (what: string) => new ReviewError(`expected ${what}`, 400);
  const line = (key: 'from' | 'to') => {
    const value = body[key] ?? null;
    if (value !== null && typeof value !== 'number') throw bad(`${key} as a number or null`);
    return value;
  };
  const text = (key: 'repository' | 'sha' | 'since') => {
    const value = body[key] ?? null;
    if (value !== null && typeof value !== 'string') throw bad(`${key} as text or null`);
    return value;
  };
  if (typeof body.path !== 'string') throw bad('path as text');
  if (!PLACES.has(body.place)) throw bad('place: committed, uncommitted, commit or since');
  if (body.side !== 'new' && body.side !== 'old') throw bad('side: new or old');
  if (body.seen !== undefined && typeof body.seen !== 'string') throw bad('seen as text');
  const sha = text('sha');
  if (sha !== null && !SHA.test(sha)) throw bad('sha as a commit');
  return {
    repository: text('repository'),
    path: body.path,
    place: body.place as ReviewPlace,
    sha,
    since: text('since'),
    side: body.side,
    from: line('from'),
    to: line('to'),
    seen: body.seen,
    text: wordsOf(body),
  };
}

export function reviewRoutes(
  app: Hono,
  db: Db,
  {
    notify,
    boardToken = () => secret('boardToken'),
  }: {
    notify: (sessionId: string) => void;
    /** The board access token; the secrets' when not given. */
    boardToken?: () => string | undefined;
  },
): void {
  const answer = (c: Context, act?: (id: string) => Promise<void> | void) =>
    reviewAnswer(c, async (): Promise<ReviewResponse> => {
      const session = getSession(db, c.req.param('id') ?? '');
      if (!session) throw new ReviewError('no such session', 404);
      if (act) {
        await act(session.id);
        notify(session.id);
      }
      return readReview(db, session.id, { brief: !act && c.req.query('brief') === '1' });
    });

  app.get('/api/sessions/:id/review', (c) => {
    const no = writeRefused(c, boardToken, 'comments on a session’s changes are read');
    return no ? c.json({ error: no }, 403) : answer(c);
  });
  app.post('/api/sessions/:id/review/comments', (c) =>
    answer(c, async (id) => addComment(db, id, commentOf(await bodyOf(c)))),
  );
  app.patch('/api/sessions/:id/review/comments/:comment', (c) =>
    answer(c, async (id) => editComment(db, id, c.req.param('comment'), wordsOf(await bodyOf(c)))),
  );
  app.delete('/api/sessions/:id/review/comments/:comment', (c) =>
    answer(c, (id) => removeComment(db, id, c.req.param('comment'))),
  );
}

/** Send: the review as one prompt, typed as the page's own prompts are (promptSession). */
export function reviewSendRoute(
  app: Hono,
  db: Db,
  readBody: (req: Request) => Promise<Body>,
  { socket, notify }: { socket: string; notify: (sessionIds: string[]) => void },
): void {
  app.post('/api/hosted-sessions/:id/review/send', (c) =>
    reviewAnswer(c, async (): Promise<ReviewResponse> => {
      const row = findHosted(db, c.req.param('id'));
      const { review } = await readBody(c.req.raw);
      if (typeof review !== 'string') throw new ReviewError('expected { review }', 400);
      const sessionId = row.claudeSessionId;
      if (!sessionId) throw new ReviewError(NOT_HERE, 409);
      const text = claimReview(db, sessionId, review);
      if (text !== null) {
        try {
          await sendAsOwner(db, row, { via: 'prompt', text, from: sentFrom(c, db) }, () =>
            promptSession(db, row.id, text, { socket }),
          );
          reviewSent(db, review);
        } catch (error) {
          // No answer in time: it may stand in the session all the same.
          const late = error instanceof DaemonError && error.status === 503;
          reviewNotSent(db, review, late || !(error instanceof Error) ? CUT_OFF : error.message);
          throw error;
        } finally {
          notify([sessionId]);
        }
      }
      return readReview(db, sessionId);
    }),
  );
}
