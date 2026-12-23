// The form on the card of an MCP server's question (features/chat/elicit-form.tsx), as plain
// data: what is typed in it, the answer made of that, and how long is left to give it. The fields
// come from the server, which checks the answer by the same rules (src/shared/elicitation.ts).
import { type ElicitProblem, elicitProblem } from '@shared/elicitation';
import type { ChatRequest, ElicitField } from '@shared/types';
import { CARD } from './glossary-chat';

/** What a form holds, by field: a text as typed, `yes` or `no`, an option's value; '' for none. */
export type ElicitDraft = Record<string, string>;

/** The form as it opens: with what the server filled in beforehand. */
export const elicitDraft = (fields: readonly ElicitField[]): ElicitDraft =>
  Object.fromEntries(
    fields.map(({ name, initial }) => [
      name,
      initial === null
        ? ''
        : typeof initial === 'boolean'
          ? initial
            ? 'yes'
            : 'no'
          : `${initial}`,
    ]),
  );

/** A field's value for the answer; undefined when it is left out. */
function valueOfField(field: ElicitField, typed: string): unknown {
  if (field.type === 'text') return typed === '' ? undefined : typed;
  const text = typed.trim();
  if (text === '') return undefined;
  if (field.type === 'number') return Number(text);
  return field.type === 'boolean' ? text === 'yes' : typed;
}

export interface ElicitForm {
  /** What Send gives the server; null while a field does not fit. */
  content: Record<string, unknown> | null;
  /** Why, by field, for those with something in them; one still to fill in is not wrong yet. */
  problems: Record<string, string>;
}

function problemWords(field: ElicitField, problem: ElicitProblem): string | null {
  const words = CARD.elicit.problem;
  const text = field.type === 'text';
  if (problem === 'number') return words.number;
  if (problem === 'whole') return words.whole;
  if (problem === 'least' && field.min !== null) return words.least(field.min, text);
  if (problem === 'most' && field.max !== null) return words.most(field.max, text);
  return null;
}

/** The answer a filled form makes, and what is wrong with it. */
export function elicitForm(fields: readonly ElicitField[], draft: ElicitDraft): ElicitForm {
  const given: [string, unknown][] = [];
  const problems: [string, string][] = [];
  let fits = true;
  for (const field of fields) {
    const value = valueOfField(field, draft[field.name] ?? '');
    const problem = elicitProblem(field, value);
    if (problem) {
      fits = false;
      const words = problemWords(field, problem);
      if (words) problems.push([field.name, words]);
    } else if (value !== undefined) given.push([field.name, value]);
  }
  return {
    content: fits ? Object.fromEntries(given) : null,
    problems: Object.fromEntries(problems),
  };
}

/** An answer written as JSON; null while it is no JSON object. */
export function elicitJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Whole seconds until the session daemon declines the question by itself. */
export const elicitSecondsLeft = (request: Pick<ChatRequest, 'until'>, now: number): number =>
  Math.max(0, Math.ceil((request.until - now) / 1000));
