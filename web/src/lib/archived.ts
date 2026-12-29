// Why and when a session was archived, from what the life cycle stores on its row (archivedAt,
// archivedWhy; docs/sessions.md, "Life cycle"): the board's Archived mark and the session's page
// say it. Loads with the board, so it takes its words from glossary.ts only.
import type { Session } from '@shared/types';
import { stamp } from './format';
import { ARCHIVED } from './glossary';

/**
 * Why it was archived, in words. `archiveAfterDays` is the owner's sessionArchiveAfterDays, the
 * limit the rule ran with; a row archived before the reason was kept reads as archived by the owner.
 */
export function archivedWhyWords(
  s: Pick<Session, 'archivedWhy' | 'archivedFrom'>,
  archiveAfterDays: number,
): string {
  if (s.archivedWhy === 'untouched') {
    return archiveAfterDays > 0
      ? ARCHIVED.by.untouched(archiveAfterDays)
      : ARCHIVED.by.untouchedLong;
  }
  if (s.archivedWhy === 'gone') return ARCHIVED.by.gone;
  if (s.archivedWhy === 'self') return ARCHIVED.by.self;
  if (s.archivedWhy === 'routine') return ARCHIVED.by.routine;
  // The owner's by its reason: another session's command did it, when its send says so.
  if (s.archivedFrom) {
    const { title } = s.archivedFrom;
    return title ? ARCHIVED.by.session(title) : ARCHIVED.by.another;
  }
  return ARCHIVED.by.owner;
}

/** Why and when, in one line; null when the session is not archived. */
export function archivedNote(
  s: Pick<Session, 'archived' | 'archivedAt' | 'archivedWhy' | 'archivedFrom'>,
  archiveAfterDays: number,
  now: number,
  locale?: string,
): string | null {
  if (!s.archived) return null;
  const why = archivedWhyWords(s, archiveAfterDays);
  return s.archivedAt ? ARCHIVED.when(why, stamp(s.archivedAt, now, locale)) : why;
}

/**
 * The session page's quiet line while it is archived: why and when, and its one action, Bring
 * back; null when it is not archived. Opening the page changes nothing: only Bring back, a prompt
 * sent or its terminal started brings it back (docs/sessions.md, "D: archive").
 */
export function archivedLine(
  s: Pick<Session, 'archived' | 'archivedAt' | 'archivedWhy' | 'archivedFrom'>,
  archiveAfterDays: number,
  now: number,
  locale?: string,
): { text: string; action: string } | null {
  const text = archivedNote(s, archiveAfterDays, now, locale);
  return text === null ? null : { text, action: ARCHIVED.bringBack };
}
