// What New session sends of a long-living session (docs/long-living.md): whether it is one, and what
// it is for.

/** The most of a first prompt that is taken as the purpose; a longer one is a task, not a purpose. */
export const PURPOSE_FROM_PROMPT = 1000;

/** What New session sends as the purpose: what was typed for it, else the first prompt when short. */
export function purposeOf(typed: string | null, prompt: string): string {
  if (typed !== null) return typed;
  const text = prompt.trim();
  return text.length <= PURPOSE_FROM_PROMPT ? text : '';
}

/** What a create says of it: nothing while it stands as the setting has it and nothing was typed. */
export function longRequest(
  chosen: boolean | null,
  byDefault: boolean,
  purpose: string,
): { long?: boolean; purpose?: string } {
  const on = chosen ?? byDefault;
  return {
    ...(chosen === null || chosen === byDefault ? {} : { long: chosen }),
    ...(on && purpose.trim() ? { purpose: purpose.trim() } : {}),
  };
}
