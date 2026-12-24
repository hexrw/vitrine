// What follows the owner from one device to the next (docs/remote.md, "What follows you"; the
// contract in src/shared/types.ts, "what follows the owner"): the read marks and each session's
// draft, the Master page's among them. On the terminal bridge with the chat's writes: its checks (Origin, Sec-Fetch-Site, this
// machine, a paired device or the board access token) and the terminal token, as sending a prompt to
// that session is; a paired device may use them all (src/server/mac-only.ts, DEVICE_MAY's
// /api/hosted-sessions/*). No command, hook or tool of a session calls them.
//
// A save here tells the other open pages by an event of its own (`read`, `draft`), never by a
// `change`: no page asks its lists again for it.
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { findHosted } from '../core/hosted.ts';
import { KeptDraftError, keepDraft, keptDraft } from '../core/kept-drafts.ts';
import { keepReadMarks } from '../core/read-marks.ts';
import { MASTER_DRAFT } from '../shared/kept-draft.ts';
import type {
  DraftEvent,
  KeptDraftFile,
  KeptDraftResponse,
  KeptPreparedPrompt,
  ReadMarksEvent,
  ReadMarksResponse,
} from '../shared/types.ts';

export const READ_MARKS_PATH = '/api/hosted-sessions/read-marks';
export const KEPT_DRAFT_PATH = '/api/hosted-sessions/:id/chat/kept-draft';

/**
 * Whether a request marks what was read or saves what is being written: made by itself as one reads
 * and types, so it is not in a paired device's record of what it changed (serve.ts).
 */
export const followsOwner = (path: string): boolean =>
  /^\/api\/hosted-sessions\/(read-marks|[^/]+\/chat\/kept-draft)$/.test(path);

/** Whose draft a request names: the Master page's, else a hosted session's (404 without one). */
const draftOf = (db: Db, id: string): string => (id === MASTER_DRAFT ? id : findHosted(db, id).id);

const PAGE_ID = /^[\w-]{1,64}$/;

const isMarks = (value: unknown): value is Record<string, number> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function followRoutes(
  app: Hono,
  db: Db,
  tell: (name: 'read' | 'draft', data: ReadMarksEvent | DraftEvent) => void,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  app.post(READ_MARKS_PATH, async (c) => {
    const input = await body(c.req.raw);
    if (typeof input.now !== 'number' || (input.sessions !== undefined && !isMarks(input.sessions)))
      return c.json({ error: 'expected { now, sessions?, home? }' }, 400);
    const { marks, moved } = keepReadMarks(db, {
      now: input.now,
      sessions: input.sessions as Record<string, number> | undefined,
      // What is not a moment is passed over where they are kept.
      home: input.home as number | undefined,
      since: input.since as number | undefined,
    });
    if (moved.home !== null || Object.keys(moved.sessions).length > 0) tell('read', moved);
    return c.json({ marks } satisfies ReadMarksResponse);
  });

  app.get(KEPT_DRAFT_PATH, (c) => {
    const id = draftOf(db, c.req.param('id'));
    return c.json({ draft: keptDraft(db, id) } satisfies KeptDraftResponse);
  });

  app.put(KEPT_DRAFT_PATH, async (c) => {
    const input = await body(c.req.raw);
    const page = typeof input.page === 'string' && PAGE_ID.test(input.page) ? input.page : null;
    if (page === null) return c.json({ error: 'expected { page }' }, 400);
    const id = draftOf(db, c.req.param('id'));
    try {
      // The lists are checked entry by entry where they are kept (src/shared/kept-draft.ts).
      const { draft, changed } = keepDraft(db, id, {
        page,
        ...(typeof input.text === 'string'
          ? {
              text: input.text,
              ...(typeof input.caret === 'number' ? { caret: input.caret } : {}),
              files: (Array.isArray(input.files) ? input.files : []) as KeptDraftFile[],
              picks: (Array.isArray(input.picks) ? input.picks : []) as string[],
            }
          : {}),
        ...(Array.isArray(input.prepared)
          ? {
              prepared: input.prepared as KeptPreparedPrompt[],
              known: Array.isArray(input.known)
                ? input.known.filter((id): id is string => typeof id === 'string')
                : [],
            }
          : {}),
      });
      if (changed) tell('draft', { id, page });
      return c.json({ draft } satisfies KeptDraftResponse);
    } catch (error) {
      if (error instanceof KeptDraftError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });
}
