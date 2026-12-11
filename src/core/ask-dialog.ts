// Claude Code's question dialog (its AskUserQuestion tool) as a hosted session's screen shows it,
// read so the board can answer it in the terminal. Claude Code 2.1.341 writes the question call to
// the transcript only once it is answered, so while the dialog waits the screen is the only place
// that says what it asks. Drawn like this (the options numbered; a description, when there is one,
// on the lines under its option; the last option takes free text; long lines wrap at the
// terminal's width, and the key line shortens on a narrow one):
//
//   ──────────────────────────────
//     Ask · Sign colour                       one question: "Ask · <its header>"
//                                             several: "Ask  Colour   Size   Submit" (tabs)
//     Which colour for the sign?
//     ❯ 1. Teal                               the pointer on the option Enter takes
//          Matches the logo
//       2. Amber
//       3. Type something else                typing replaces these words with the text typed
//
//     ↑/↓ to navigate · enter to select · esc to cancel     "enter to submit" while typing
//
// A question that takes several answers draws "[ ]" before each option and a "Next" line.
// Pressing an option's number chooses it; on a question that takes one answer, in a dialog of one
// question, that also sends it. The number of the free-text option moves there to type.
import type { AskedQuestion } from '../shared/types.ts';

export interface AskOption {
  /** The number its line shows, 1 first. */
  n: number;
  /** Its words: the option's line and the lines under it that belong to it, joined. */
  text: string;
  /** Its first line alone: the label, unless the label wrapped. */
  label: string;
  chosen: boolean;
}

export interface AskScreen {
  /** The header word after "Ask ·"; null for a dialog of several questions. */
  header: string | null;
  /** Several questions: the dialog shows tabs, not one header. */
  several: boolean;
  question: string;
  options: AskOption[];
  /** The question takes several answers ("[ ]" before the options). */
  multi: boolean;
  /** The free-text option is being typed into ("enter to submit"). */
  typing: boolean;
}

const HEAD = /^\s{0,4}Ask(?:\s·\s(.+?)|\s{2,}(.+?))\s*$/;
const KEYS = /esc to cancel\s*$/;
const OPTION = /^\s{0,4}(❯)?\s*(\d{1,2})\.\s(.*?)\s*$/;
/** How far in an option's line starts at most: two spaces, the pointer or two more. */
const OPTION_INDENT = 4;

const words = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The question dialog the screen shows at its foot, or null when it shows none. */
export function readAskDialog(screen: string): AskScreen | null {
  const lines = screen.split('\n');
  let head = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (HEAD.test(lines[i] ?? '')) {
      head = i;
      break;
    }
  }
  if (head < 0) return null;
  const keysAt = lines.findIndex((l, i) => i > head && KEYS.test(l));
  if (keysAt < 0) return null;
  const match = HEAD.exec(lines[head] ?? '');
  // The key line wraps on a narrow terminal: its block runs back to the blank line above it.
  let keysStart = keysAt;
  while (keysStart - 1 > head && words(lines[keysStart - 1] ?? '') !== '') keysStart--;
  const keys = words(lines.slice(keysStart, keysAt + 1).join(' '));
  const body = lines.slice(head + 1, keysStart);
  const question: string[] = [];
  const options: AskOption[] = [];
  for (const line of body) {
    const indent = line.length - line.trimStart().length;
    const option = indent <= OPTION_INDENT ? OPTION.exec(line) : null;
    if (option) {
      const label = words(option[3] ?? '');
      options.push({ n: Number(option[2]), text: label, label, chosen: option[1] === '❯' });
      continue;
    }
    const text = words(line);
    if (!text) continue;
    const last = options.at(-1);
    if (last) last.text = `${last.text} ${text}`;
    else question.push(text);
  }
  if (options.length === 0 || question.length === 0) return null;
  // The numbers run 1, 2, 3... with one pointer, or it is not this dialog.
  if (options.some((o, i) => o.n !== i + 1)) return null;
  if (options.filter((o) => o.chosen).length !== 1) return null;
  const multi = options.some((o) => /^\[[ x✔✓]\]/.test(o.label));
  // A multiple-answer question's "Next" line is not an option.
  return {
    header: match?.[1] ? words(match[1]) : null,
    several: !match?.[1],
    question: words(question.join(' ')),
    options,
    multi,
    typing: /enter to submit/.test(keys),
  };
}

/** Whether an option's words on the screen start with a label (whole words). */
function startsWith(text: string, label: string): boolean {
  const want = words(label);
  return text === want || text.startsWith(`${want} `);
}

/**
 * Whether the screen's dialog asks this question, with these options in this order and the
 * free-text option last: what is pressed is checked against it.
 */
export function asksThis(screen: AskScreen, question: AskedQuestion): boolean {
  if (screen.several || screen.multi || question.multiSelect) return false;
  if (screen.question !== words(question.question)) return false;
  if (screen.options.length !== question.options.length + 1) return false;
  return question.options.every((o, i) => startsWith(screen.options[i]?.text ?? '', o.label));
}

/** The question a screen's dialog asks, as the board shows one (options as their first lines). */
export function screenQuestion(screen: AskScreen): AskedQuestion {
  const options = screen.options.slice(0, -1);
  return {
    question: screen.question,
    header: screen.header,
    multiSelect: screen.multi,
    options: options.map((o) => {
      const rest = o.text.slice(o.label.length).trim();
      return { label: o.label, description: rest || null };
    }),
    answer: null,
    notes: null,
  };
}

/** A short, stable name for what a dialog asks, so a later read can tell it is the same one. */
export function askKey(question: AskedQuestion): string {
  const text = [question.question, ...question.options.map((o) => o.label)].join('\n');
  return `screen-${Bun.hash(text).toString(36)}`;
}

/**
 * The prompt for an answer to a dialog that went with its process (the session slept and was
 * resumed, and Claude Code does not ask it again): which question it was, with its options, and
 * the owner's answer, from the owner through Vitrine.
 */
export function lostDialogPrompt(question: AskedQuestion, answer: string): string {
  const options = question.options.map((o) => o.label).join(', ');
  const head =
    `Vitrine: the owner answers the question your question dialog asked before this session ` +
    `stopped, "${question.question}"${options ? ` (options: ${options})` : ''}.`;
  return answer.includes('\n')
    ? `${head} Their answer, in their own words:\n\n${answer}`
    : `${head} Their answer: ${answer}`;
}
