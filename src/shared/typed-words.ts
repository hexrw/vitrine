// Words that Vitrine types into a session's terminal. A terminal takes a control character for a
// key, so none is left in them: what is typed is text, and the keys are Vitrine's own (the marks of
// a paste, Enter). Every prompt passes here on its way to the session daemon (src/daemon/client.ts)
// and in it (daemon.ts).

/** `text` without control characters: the line breaks stay, and a tab where there are several lines. */
export function typedWords(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n');
  // Several lines go in as one paste, where a tab is a tab. In a single one it would be the key.
  const tabs = lines.includes('\n') ? lines : lines.replace(/\t/g, ' ');
  return tabs.replace(/[^\P{Cc}\n\t]/gu, '');
}
