// What a waiting session needs from the owner, in a line (the sidebar and the cards show it).
// What the owner did and decided is in decisions.ts.
import { waitsOnRefusal } from '@shared/refusal';
import type { NeedsBrief, NeedsKind } from '@shared/types';
import { NEEDS_YOU } from './glossary';

/** What each kind of wait is called, above the detail. */
export const NEEDS_TITLE: Record<NeedsKind, string> = {
  question: 'It asks you',
  plan: 'A plan to approve',
  permission: 'It asks for permission',
  input: 'Waiting for your input',
  dialog: 'A dialog is open in Claude Code',
};

/**
 * What kind of wait it is, above the detail: a model that refused by its card's own words, and with
 * no kind what Claude Code says it waits for.
 */
export const needsTitle = (
  kind: NeedsKind | null,
  waitingFor: string | null | undefined,
): string =>
  kind && !waitsOnRefusal(waitingFor) ? NEEDS_TITLE[kind] : needsLine(null, waitingFor);

const capital = (text: string) => (text ? (text[0] ?? '').toUpperCase() + text.slice(1) : text);

/**
 * One line for a card or the sidebar: what the session asks, or, when Claude
 * Code gave no detail (kind input), plainly that it waits for input.
 */
export function needsLine(
  needs: NeedsBrief | null | undefined,
  waitingFor: string | null | undefined,
): string {
  if (needs) return needs.kind === 'input' ? NEEDS_TITLE.input : needs.text;
  if (waitingFor?.trim()) return capital(waitingFor.trim());
  return NEEDS_YOU;
}

/** How long the session has waited: "12 min", "3 h"; null when unknown. */
export function waitedFor(since: number | null | undefined, now: number): string | null {
  if (!since) return null;
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}
