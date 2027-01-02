// Which texts have Claude read the whole conversation (lib/context.ts says what that costs). In a file
// of its own: it reads Claude Code's command list, which only a page with a prompt box needs.
import { BUILT_IN_COMMANDS } from './slash-commands';

/** Claude Code's own commands that reach no model, or are what the send confirm offers instead. */
const NEVER_ASKS = new Set([
  'clear',
  'compact',
  ...BUILT_IN_COMMANDS.filter((c) => c.screen).map((c) => c.name),
]);

/**
 * Whether sending `text` has Claude read the conversation, so that a cache gone makes it costly
 * (the chat's send confirm asks only then). A command Claude Code runs itself does not: one that
 * opens a screen of its own (with its arguments it sets a value, still no model), /clear; nor
 * /compact, which is what the confirm offers in its place. A skill's command does.
 */
export function sendReadsContext(text: string): boolean {
  const name = /^\/([\w:-]+)(?:\s|$)/.exec(text.trim())?.[1];
  return !(name && NEVER_ASKS.has(name));
}
