// The keys [ and ] in the chat (docs/chat.md): from where the person is to the prompt before or
// after it. Plain data.

/**
 * The nearest prompt past `from` in a direction; null when there is none. `at` and `from` count the
 * same thing: rows, or px from the top of the view (a row not drawn is above it: -Infinity).
 */
export function promptStep(
  prompts: readonly { key: string; at: number }[],
  from: number,
  by: 1 | -1,
): string | null {
  const past = by > 0 ? prompts.find((p) => p.at > from) : prompts.findLast((p) => p.at < from);
  return past?.key ?? null;
}
