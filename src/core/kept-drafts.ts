// What is written in a hosted session's chat and not sent, kept so that it follows the owner from the
// Mac to the phone and back (docs/chat.md, "The draft"): the box's text and caret, the files attached
// to it, and the prepared prompts. The Master page's box is kept the same way under a key of its own
// (MASTER_DRAFT), with the sessions picked with @. One draft a session; the last save wins, and the page that lost
// says so (web/src/lib/draft-sync.ts). It is the owner's alone: only the chat's pages read it
// (src/server/follow-routes.ts), no command, hook or tool of a session does, and `vitrine sql` refuses
// its table (src/core/data.ts).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, lt, ne, notInArray, or } from 'drizzle-orm';
import {
  DRAFT_DAYS,
  DRAFT_TEXT_MAX,
  MASTER_DRAFT,
  parseFiles,
  parsePicks,
  parsePrepared,
} from '../shared/kept-draft.ts';
import type { KeptDraft, KeptDraftFile, KeptDraftInput } from '../shared/types.ts';
import { ATTACHMENT_NAME, attachmentsDir } from './attachments.ts';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';

const DAY_MS = 86_400_000;

/** A draft the server does not keep; the page's own copy holds it. */
export class KeptDraftError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 = 400,
  ) {
    super(message);
  }
}

type Row = typeof t.chatDrafts.$inferSelect;

const read = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

/**
 * Files as a session's own: a name the server made, at the path the server keeps it under, whatever
 * path was sent with it.
 */
const ownFiles = (hostedId: string, files: readonly KeptDraftFile[]): KeptDraftFile[] =>
  files
    .filter((f) => ATTACHMENT_NAME.test(f.name))
    .map((f) => ({ ...f, path: join(attachmentsDir(hostedId), f.name) }));

function toDraft(row: Row): KeptDraft {
  // A file attached so long ago that the hourly sweep took it is not offered again.
  const here = (files: readonly KeptDraftFile[]) => files.filter((f) => existsSync(f.path));
  const picks = parsePicks(read(row.picks));
  return {
    text: row.text,
    caret: Math.max(0, Math.min(row.caret, row.text.length)),
    files: here(parseFiles(read(row.files))),
    prepared: parsePrepared(read(row.prepared)).map((p) => ({ ...p, files: here(p.files) })),
    ...(picks.length > 0 ? { picks } : {}),
    textAt: row.textAt,
    page: row.page,
  };
}

const rowOf = (db: Db, hostedId: string): Row | undefined =>
  db.select().from(t.chatDrafts).where(eq(t.chatDrafts.hostedId, hostedId)).get();

/** What a session's chat holds and has not sent; null when nothing. */
export function keptDraft(db: Db, hostedId: string): KeptDraft | null {
  const row = rowOf(db, hostedId);
  return row ? toDraft(row) : null;
}

/**
 * Saves what a page sends: the box, the prepared prompts, or both; what it leaves out stays. A
 * prepared prompt kept here that the page never had (`known`) was set aside on another device, and
 * stays after the page's own. A box left empty with nothing prepared keeps no row. `changed` says
 * whether the other pages have something to read.
 */
export function keepDraft(
  db: Db,
  hostedId: string,
  input: Omit<KeptDraftInput, 'page'> & { page?: string },
  now = Date.now(),
): { draft: KeptDraft | null; changed: boolean } {
  if (input.text === undefined && input.prepared === undefined) {
    throw new KeptDraftError('expected { text } or { prepared }');
  }
  if ((input.text?.length ?? 0) > DRAFT_TEXT_MAX) {
    throw new KeptDraftError(`a draft has at most ${DRAFT_TEXT_MAX} characters`, 413);
  }
  return atomic(db, () => {
    const was = rowOf(db, hostedId);
    let text = was?.text ?? '';
    let caret = was?.caret ?? 0;
    let files = was?.files ?? '[]';
    let picks = was?.picks ?? '[]';
    let textAt = was?.textAt ?? 0;
    let page = was?.page ?? '';
    if (input.text !== undefined) {
      const attached = JSON.stringify(ownFiles(hostedId, parseFiles(input.files)));
      const picked = JSON.stringify(parsePicks(input.picks));
      // A version of its own for each change, also for two in one millisecond.
      if (input.text !== text || attached !== files || picked !== picks) {
        textAt = Math.max(now, textAt + 1);
        page = input.page ?? '';
      }
      text = input.text;
      files = attached;
      picks = picked;
      caret = Number.isInteger(input.caret) ? Number(input.caret) : text.length;
    }
    let prepared = was?.prepared ?? '[]';
    if (input.prepared !== undefined) {
      const known = new Set(input.known ?? []);
      const others = parsePrepared(read(prepared)).filter((p) => !known.has(p.id));
      prepared = JSON.stringify(
        parsePrepared([
          ...parsePrepared(input.prepared).map((p) => ({
            ...p,
            files: ownFiles(hostedId, p.files),
          })),
          ...others,
        ]),
      );
    }
    const changed = textAt !== (was?.textAt ?? 0) || prepared !== (was?.prepared ?? '[]');
    if (text === '' && files === '[]' && prepared === '[]' && picks === '[]') {
      if (was) db.delete(t.chatDrafts).where(eq(t.chatDrafts.hostedId, hostedId)).run();
      return { draft: null, changed: was !== undefined };
    }
    const row = { text, caret, files, prepared, page, textAt, updatedAt: now, picks };
    db.insert(t.chatDrafts)
      .values({ hostedId, ...row })
      .onConflictDoUpdate({ target: t.chatDrafts.hostedId, set: row })
      .run();
    return { draft: toDraft({ hostedId, ...row }), changed };
  });
}

/** A session removed: what was written in its chat goes. */
export function forgetDraft(db: Db, hostedId: string): void {
  db.delete(t.chatDrafts).where(eq(t.chatDrafts.hostedId, hostedId)).run();
}

/**
 * The hourly sweep's part: drafts not changed for DRAFT_DAYS, and those of sessions Vitrine no longer
 * has (the Master page's belongs to none).
 */
export function sweepDrafts(db: Db, now = Date.now()): void {
  db.delete(t.chatDrafts)
    .where(
      or(
        lt(t.chatDrafts.updatedAt, now - DRAFT_DAYS * DAY_MS),
        and(
          ne(t.chatDrafts.hostedId, MASTER_DRAFT),
          notInArray(
            t.chatDrafts.hostedId,
            db.select({ id: t.hostedSessions.id }).from(t.hostedSessions),
          ),
        ),
      ),
    )
    .run();
}
