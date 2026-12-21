// Saved prompts' limits and scope, for the server (src/core/saved-prompts.ts) and the page
// (web/src/lib/saved-prompts.ts): docs/chat.md, "Prepared and saved prompts".

/** The scope of a saved prompt offered in every session ("Everywhere"); else a project's id. */
export const SAVED_EVERYWHERE = 'global';
/** A saved prompt's name is at most this long. */
export const SAVED_NAME_MAX = 80;
/** A saved prompt's text is at most this long (the prompt route's own limit). */
export const SAVED_TEXT_MAX = 20_000;
/** At most this many saved prompts in an install. */
export const SAVED_PROMPTS_MAX = 500;
