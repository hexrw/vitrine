// The first prompts New session hands to the chat (lib/first-prompt.ts), held in the tab's
// storage. The dialog keeps one as it starts a session; the chat reads it, and lets it go once the
// transcript shows it. Where the storage is refused, they are held for the page's life.
import { type FirstPrompt, parseFirstPrompts, withFirstPrompt } from '@/lib/first-prompt';

const KEY = 'vitrine.chat.first-prompts';

let held: string | null = null;
let read = false;

function all() {
  if (!read) {
    read = true;
    try {
      held = sessionStorage.getItem(KEY);
    } catch {
      // Refused: nothing was kept.
    }
  }
  return parseFirstPrompts(held, Date.now());
}

function write(id: string, kept: FirstPrompt | null): void {
  held = JSON.stringify(withFirstPrompt(all(), id, kept));
  try {
    sessionStorage.setItem(KEY, held);
  } catch {
    // Full or refused: held for the page's life.
  }
}

/** The prompt a session was started with here, as typed or as the ticket's words read. */
export function keepFirstPrompt(hostedId: string, text: string): void {
  if (text.trim()) write(hostedId, { text: text.trim(), at: Date.now() });
}

export const firstPromptOf = (hostedId: string): FirstPrompt | null => all()[hostedId] ?? null;

export function forgetFirstPrompt(hostedId: string): void {
  if (firstPromptOf(hostedId)) write(hostedId, null);
}
