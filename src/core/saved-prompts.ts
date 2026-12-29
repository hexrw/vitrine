// Saved prompts (docs/chat.md, "Prepared and saved prompts"): the owner's own prompts, kept to put
// into any session's chat box at the caret, never sent by themselves. Each is offered Everywhere
// (scope `global`) or in one project's sessions (its id). Made, changed and deleted only through
// the chat routes the page calls (src/server/chat-routes.ts): no command, hook or tool of a
// session writes one. Text only (no attachments), at most 20,000 characters.
import { asc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  SAVED_EVERYWHERE,
  SAVED_NAME_MAX,
  SAVED_PROMPTS_MAX,
  SAVED_TEXT_MAX,
} from '../shared/saved-prompts.ts';
import type { SavedPrompt, SavedPromptInput, SavedPromptPatch } from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import * as t from './schema.ts';

export class SavedPromptError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

type Row = typeof t.savedPrompts.$inferSelect;

/** Project names by id, for the prompts saved for a project. */
function projectNames(db: Db, ids: readonly string[]): Map<string, string> {
  const wanted = [...new Set(ids.filter((id) => id !== SAVED_EVERYWHERE))];
  if (wanted.length === 0) return new Map();
  const rows = db
    .select({ id: t.projects.id, name: t.projects.name })
    .from(t.projects)
    .where(inArray(t.projects.id, wanted))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toSaved(row: Row, names: Map<string, string>): SavedPrompt {
  return {
    id: row.id,
    name: row.name,
    text: row.text,
    scope: row.scope,
    projectName: row.scope === SAVED_EVERYWHERE ? null : (names.get(row.scope) ?? null),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    uses: row.uses,
    usedAt: row.usedAt ?? null,
  };
}

function one(db: Db, id: string): SavedPrompt {
  const row = db.select().from(t.savedPrompts).where(eq(t.savedPrompts.id, id)).get();
  if (!row) throw new SavedPromptError('no such saved prompt', 404);
  return toSaved(row, projectNames(db, [row.scope]));
}

/** Everywhere's and one project's saved prompts (no project: every one), by name. */
export function listSavedPrompts(db: Db, project: string | null = null): SavedPrompt[] {
  const rows = db
    .select()
    .from(t.savedPrompts)
    .where(
      project
        ? or(eq(t.savedPrompts.scope, SAVED_EVERYWHERE), eq(t.savedPrompts.scope, project))
        : undefined,
    )
    .orderBy(asc(t.savedPrompts.name), asc(t.savedPrompts.id))
    .all();
  const names = projectNames(
    db,
    rows.map((r) => r.scope),
  );
  return rows.map((r) => toSaved(r, names));
}

const projectExists = (db: Db, id: string) =>
  db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.id, id)).get() !==
  undefined;

/** A field checked: its type and limits; a scope that names a project the store knows. */
export function checkSavedPrompt(db: Db, input: SavedPromptPatch): SavedPromptPatch {
  const out: SavedPromptPatch = {};
  if (input.name !== undefined) {
    if (typeof input.name !== 'string') throw new SavedPromptError('name must be a string');
    const name = input.name.replace(/\s+/g, ' ').trim();
    if (!name) throw new SavedPromptError('a saved prompt needs a name');
    if (name.length > SAVED_NAME_MAX) {
      throw new SavedPromptError(`a name is at most ${SAVED_NAME_MAX} characters`);
    }
    out.name = name;
  }
  if (input.text !== undefined) {
    if (typeof input.text !== 'string') throw new SavedPromptError('text must be a string');
    if (!input.text.trim()) throw new SavedPromptError('a saved prompt needs its text');
    if (input.text.length > SAVED_TEXT_MAX) {
      throw new SavedPromptError(`a saved prompt is at most ${SAVED_TEXT_MAX} characters`);
    }
    out.text = input.text;
  }
  if (input.scope !== undefined) {
    if (typeof input.scope !== 'string' || input.scope === '') {
      throw new SavedPromptError(`scope must be "${SAVED_EVERYWHERE}" or a project's id`);
    }
    if (input.scope !== SAVED_EVERYWHERE && !projectExists(db, input.scope)) {
      throw new SavedPromptError('no such project', 404);
    }
    out.scope = input.scope;
  }
  return out;
}

/** Saves a new prompt; refused past SAVED_PROMPTS_MAX in the install. */
export function createSavedPrompt(
  db: Db,
  input: Partial<SavedPromptInput>,
  now = Date.now(),
): SavedPrompt {
  if (input.name === undefined || input.text === undefined) {
    throw new SavedPromptError('expected { name, text, scope }');
  }
  const fields = checkSavedPrompt(db, { ...input, scope: input.scope ?? SAVED_EVERYWHERE });
  const id = newId();
  atomic(db, () => {
    const count = db.select({ n: sql<number>`count(*)` }).from(t.savedPrompts).get();
    if ((count?.n ?? 0) >= SAVED_PROMPTS_MAX) {
      throw new SavedPromptError(
        `at most ${SAVED_PROMPTS_MAX} saved prompts: delete one first`,
        409,
      );
    }
    db.insert(t.savedPrompts)
      .values({
        id,
        name: fields.name ?? '',
        text: fields.text ?? '',
        scope: fields.scope ?? SAVED_EVERYWHERE,
        createdAt: now,
        updatedAt: now,
        uses: 0,
        usedAt: null,
      })
      .run();
  });
  return one(db, id);
}

/** Changes a saved prompt's name, text or place (moved to a project or Everywhere). */
export function changeSavedPrompt(
  db: Db,
  id: string,
  patch: SavedPromptPatch,
  now = Date.now(),
): SavedPrompt {
  const fields = checkSavedPrompt(db, patch);
  if (Object.keys(fields).length === 0) {
    throw new SavedPromptError('expected any of { name, text, scope }');
  }
  one(db, id);
  db.update(t.savedPrompts)
    .set({ ...fields, updatedAt: now })
    .where(eq(t.savedPrompts.id, id))
    .run();
  return one(db, id);
}

/** One as a linked computer has it (src/core/shared-rows.ts): made, or changed to that. */
export function putSavedPrompt(
  db: Db,
  { id, createdAt, ...input }: SavedPromptInput & { id: string; createdAt: number },
  now = Date.now(),
): SavedPrompt {
  const { name = '', text = '', scope = SAVED_EVERYWHERE } = checkSavedPrompt(db, input);
  const fields = { name, text, scope, createdAt, updatedAt: now };
  atomic(db, () => {
    const known = db.select().from(t.savedPrompts).where(eq(t.savedPrompts.id, id)).get();
    const count = db.select({ n: sql<number>`count(*)` }).from(t.savedPrompts).get();
    if (!known && (count?.n ?? 0) >= SAVED_PROMPTS_MAX) {
      throw new SavedPromptError(`at most ${SAVED_PROMPTS_MAX} saved prompts`, 409);
    }
    db.insert(t.savedPrompts)
      .values({ id, uses: 0, usedAt: null, ...fields })
      .onConflictDoUpdate({ target: t.savedPrompts.id, set: fields })
      .run();
  });
  return one(db, id);
}

/** Deletes a saved prompt. */
export function deleteSavedPrompt(db: Db, id: string): void {
  one(db, id);
  db.delete(t.savedPrompts).where(eq(t.savedPrompts.id, id)).run();
}

/** Counts one use (put into a box): how often used and when last. */
export function countSavedPromptUse(db: Db, id: string, now = Date.now()): SavedPrompt {
  one(db, id);
  db.update(t.savedPrompts)
    .set({ uses: sql`${t.savedPrompts.uses} + 1`, usedAt: now })
    .where(eq(t.savedPrompts.id, id))
    .run();
  return one(db, id);
}
