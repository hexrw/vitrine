// The first prompt of a new session, where it is made for the create route and for
// `vitrine session new`: the rule of src/shared/ticket-start.ts with the store's settings, and the
// ticket's title and link filled in from its work item when the caller did not give them.
import { desc, eq, sql } from 'drizzle-orm';
import { firstPrompt, type TicketFacts } from '../shared/ticket-start.ts';
import type { Db } from './db.ts';
import { projectHolding } from './hosted-rows.ts';
import { liftRemovedTicket } from './removed.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { workItemAddress } from './work.ts';

const text = (value: unknown): string | null | undefined =>
  typeof value === 'string' ? value : value === null ? null : undefined;

/**
 * The ticket a request or a command names: a key alone ("PRJ-12"), or `{ key, title?, url? }`.
 * What is not given (undefined) comes from the store's work item of that key, the most recently
 * updated one; what is given, null included, stays as given, so the prompt the New session dialog
 * shows is the one made here. A number alone ("#12") is an issue of the repository the folder `cwd`
 * belongs to, and no other's: without a known one it stays a number. Null when no key is named.
 */
export function ticketOf(db: Db, named: unknown, cwd?: string | null): TicketFacts | null {
  const given = typeof named === 'string' ? { key: named } : named;
  if (!given || typeof given !== 'object') return null;
  const fields = given as Record<string, unknown>;
  const key = typeof fields.key === 'string' ? fields.key.trim() : '';
  if (!key) return null;
  let title = text(fields.title);
  let url = text(fields.url);
  if (title === undefined || url === undefined) {
    const ref = key.startsWith('#')
      ? workItemAddress(db, key, cwd ? projectHolding(db, cwd) : null)?.ref
      : null;
    const item =
      ref === undefined
        ? undefined
        : db
            .select({ title: t.workItems.title, url: t.workItems.url })
            .from(t.workItems)
            .where(
              ref
                ? eq(t.workItems.ref, ref)
                : sql`upper(${t.workItems.key}) = ${key.toUpperCase()}`,
            )
            .orderBy(desc(t.workItems.updatedAt))
            .get();
    if (title === undefined) title = item?.title ?? null;
    if (url === undefined) url = item?.url ?? null;
  }
  return { key, title, url };
}

/**
 * The prompt a new session for this ticket starts with when nothing is typed, as newSessionPrompt
 * would make it now, and the ticket's title as its tracker wrote it; only read (nothing removed is
 * brought back). Null when no prompt would be made (no key, `ticketStartsWork` off).
 */
export function ticketPromptOf(
  db: Db,
  ticket: unknown,
  cwd?: string | null,
): { prompt: string; title: string | null } | null {
  const facts = ticketOf(db, ticket, cwd);
  if (!facts) return null;
  const prompt = firstPrompt({ ticket: facts, settings: getSettings(db) });
  return prompt ? { prompt, title: facts.title ?? null } : null;
}

/**
 * A new session's first prompt: what was typed, else for a ticket (and no resume, no wait asked)
 * the setting's words when `ticketStartsWork` is on; null for none.
 */
export function newSessionPrompt(
  db: Db,
  {
    typed,
    resume,
    ticket,
    start,
    cwd,
  }: {
    typed: string | null;
    resume: string | null;
    ticket: unknown;
    start?: boolean | null;
    /** The folder it starts in, which says whose issue a number alone is. */
    cwd?: string | null;
  },
): string | null {
  // A ticket picked on purpose brings back a work item removed for good under it.
  const named = ticketOf(db, ticket, cwd);
  if (named) {
    liftRemovedTicket(db, named.key);
    if (named.url) liftRemovedTicket(db, named.url);
  }
  if (typed?.trim()) return typed;
  const facts = resume ? null : named;
  if (!facts) return null;
  return firstPrompt({ typed, resume, ticket: facts, start, settings: getSettings(db) });
}
