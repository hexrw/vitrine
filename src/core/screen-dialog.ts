// A screen of Claude Code's own in place of its input box, as a hosted session's terminal shows
// it, read so the chat can say what the terminal shows when it cannot draw it (docs/chat.md,
// "Claude Code's own screens"). A slash command such as /config, /model, /resume or /login opens
// one, and so do the question dialog, the folder trust question and a "press Enter" screen.
// Checked with Claude Code 2.1.346 (tests/claude-screens/): every slash command's screen replaces
// the input box with a panel under a line of ▔, its title (or its tabs) on the first line, its keys
// on the last ("↑/↓ to navigate · enter to save · esc to cancel"; the key a person bound to close
// shows in place of esc, such as "n to close"), and Claude's live status says `waiting` for
// `dialog open` meanwhile.

import type { ScreenDialog } from '../shared/types.ts';
import { readAskDialog } from './ask-dialog.ts';
import { conversationText, readTrustDialog } from './hosted.ts';

/** The panel's top edge: a run of ▔. */
const PANEL_TOP = /^\s*▔{8,}\s*$/;
/** A key line's words: "<key> to <what>" parts joined by " · ". */
const KEY_WORDS =
  /\bto (?:navigate|close|cancel|go back|select|continue|confirm|switch|save|view|add|search|toggle|exit|submit|adjust)\b/i;
/** Its words for leaving without choosing: Esc (or the key bound in its place) does it. */
const CLOSES = /\bto (?:close|cancel|go back)\b/i;
/** A screen that waits for Enter alone. */
const PRESS_ENTER = /\bpress enter to continue\b/i;
/** How many lines from the foot the key line may be (a panel's last rows can be blank). */
const KEYS_WITHIN = 6;

const words = (line: string) => line.replace(/\s+/g, ' ').trim();

/** The last lines with text on them, the foot of the screen first. */
function footLines(lines: readonly string[], n: number): string[] {
  const out: string[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
    const line = words(lines[i] ?? '');
    if (line) out.push(line);
  }
  return out;
}

/** A tabbed panel's title is its first tab ("Settings  Status   Config" is Settings). */
const nameOf = (title: string): string =>
  title
    .trim()
    .split(/\s{2,}/)[0]
    ?.trim() || title.trim();

/**
 * The screen of Claude Code's own that `screen` shows in place of its input box, or null: null
 * while the input box shows (Claude idle or working), and for a screen that shows neither the box
 * nor anything known (a shell, the screen still drawing).
 */
export function readScreenDialog(screen: string): ScreenDialog | null {
  // The input box shows: Claude takes a prompt (or works, with the box still there).
  if (conversationText(screen) !== screen) return null;
  const lines = screen.split('\n');
  const ask = readAskDialog(screen);
  if (ask) {
    return {
      kind: 'question',
      title: ask.header ?? ask.question,
      name: ask.header ?? null,
      keys: footLines(lines, 1)[0] ?? null,
      escCloses: true,
    };
  }
  // Esc on the folder trust question is "No, exit": it ends Claude Code. Never offered.
  if (readTrustDialog(screen)) {
    return { kind: 'trust', title: null, name: null, keys: null, escCloses: false };
  }
  const foot = footLines(lines, KEYS_WITHIN);
  const keys = foot.find((line) => KEY_WORDS.test(line) || PRESS_ENTER.test(line)) ?? null;
  let top = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (PANEL_TOP.test(lines[i] ?? '')) {
      top = i;
      break;
    }
  }
  // As written: a tabbed panel's tabs stand two or more spaces apart.
  const title =
    top >= 0
      ? (lines
          .slice(top + 1)
          .find((line) => line.trim() !== '')
          ?.trim() ?? null)
      : null;
  if (keys && PRESS_ENTER.test(keys)) {
    return { kind: 'continue', title, name: title ? nameOf(title) : null, keys, escCloses: false };
  }
  if (top < 0 && !keys) return null;
  return {
    kind: 'other',
    title,
    name: title ? nameOf(title) : null,
    keys,
    // A slash command's panel: Esc cancels it without choosing (checked for each in the tests);
    // a screen without a panel only when its keys offer to close it.
    escCloses: top >= 0 || (keys !== null && CLOSES.test(keys)),
  };
}

/** Why a prompt is not typed while Claude Code shows a screen of its own, in the owner's words. */
export function screenRefusal(shows: ScreenDialog): string {
  const what = shows.name ? `“${shows.name}”` : 'a screen of its own';
  return `Claude Code shows ${what} in the terminal, so the message was not typed: it would go into that screen. Close it there (Esc) or answer it, then send again.`;
}
