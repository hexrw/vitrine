// A model that refuses to answer, and what the owner may do then, in a session through the Agent SDK
// (docs/sessions.md, "When the model refuses"): Claude Code asks whether another model should answer
// or the prompt be changed, as its own dialog in a terminal does. The Agent SDK hands the dialog over
// with a payload its types leave open, so everything here is read with care, and a Claude Code that
// says more or less than this still gets a card. The daemon, the server and the page read it here.
import type { ChatRefusal } from './types.ts';

/** The dialog's kind, as Claude Code names it: the only one Vitrine says it can draw. */
export const REFUSAL_DIALOG = 'refusal_fallback_prompt';

/** What may be chosen, in Claude Code's words; anything else is no answer, which ends the turn. */
export const REFUSAL_CHOICES = ['retry_fallback', 'edit_prompt'] as const;
export type RefusalChoice = (typeof REFUSAL_CHOICES)[number];
export const isRefusalChoice = (value: unknown): value is RefusalChoice =>
  REFUSAL_CHOICES.some((choice) => choice === value);

const REFUSED = ' refused to answer';
/** The card's heading, and what its session waits for: "Opus 5.6 refused to answer". */
export const refusedWords = (model: string): string => `${model}${REFUSED}`;
/** Whether what a session waits for is that choice. */
export const waitsOnRefusal = (waitingFor: string | null | undefined): boolean =>
  waitingFor?.endsWith(REFUSED) ?? false;

const TEXT_CHARS = 1000;
const NAME_CHARS = 120;

const text = (value: unknown, max: number): string | null => {
  const said = typeof value === 'string' ? value.trim() : '';
  if (!said) return null;
  return said.length > max ? `${said.slice(0, max - 1)}…` : said;
};

/** A link of the notice, only to a page of the web. */
function link(value: unknown): string | null {
  const said = text(value, TEXT_CHARS);
  return said && /^https:\/\/[^\s]+$/.test(said) ? said : null;
}

/** The dialog's payload, as the card needs it; nothing of it is trusted. */
export function refusalOf(payload: Record<string, unknown>): ChatRefusal {
  const notice =
    payload.servedNotice && typeof payload.servedNotice === 'object'
      ? (payload.servedNotice as Record<string, unknown>)
      : {};
  return {
    model: text(payload.originalModel, NAME_CHARS),
    fallback: text(payload.fallbackModel, NAME_CHARS),
    category: text(payload.apiRefusalCategory, NAME_CHARS),
    guidance: text(payload.guidanceText, TEXT_CHARS),
    // "{model}" stands for the model's name in it.
    notice: text(notice.text, TEXT_CHARS),
    learnMore: link(notice.learnMoreUrl),
  };
}
