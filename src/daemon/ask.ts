// Answering Claude Code's question dialog in a hosted session's terminal, for the board
// (src/server/answer-routes.ts). As the folder trust dialog's answer (trust.ts) does, it reads
// the screen before every key and after it, and stops as soon as the screen is not what it
// expects. Only a dialog of one question that takes one answer is answered:
//   an option   its number, which chooses and sends it;
//   other words the free-text option's number, the words as text (no line breaks, no control
//               characters), a read that shows them on that option, then Enter.
// Before the first key the dialog on the screen must ask the very question the board showed
// (asksThis), with the pointer where Claude Code puts it and nothing typed yet.
import { type AskScreen, asksThis, readAskDialog } from '../core/ask-dialog.ts';
import type { AskedQuestion } from '../shared/types.ts';
import { call } from './client.ts';

/** Between a key and the read that checks what it did. */
const SETTLE_MS = 120;
/** How long a key's effect is waited for. */
const EFFECT_MS = 2500;

export type AskOutcome =
  | { ok: true }
  /** Nothing was pressed, or what was pressed did not do what was expected: why. */
  | { ok: false; reason: string; pressed: boolean };

/** The words as typed text: one line, no control characters. */
export function typedText(text: string): string {
  const oneLine = text.replace(/[\r\n\t]+/g, ' ');
  // Control characters (escape sequences among them) could press keys: they are dropped.
  return [...oneLine]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && (code < 0x7f || code > 0x9f);
    })
    .join('')
    .trim();
}

async function screenOf(id: string, socket?: string): Promise<AskScreen | null> {
  const opts = socket ? { socket } : {};
  return readAskDialog((await call('read', { id }, opts)).text);
}

/** Reads the screen until `done` holds for it, or the time runs out; the last read. */
async function until(
  id: string,
  done: (screen: AskScreen | null) => boolean,
  socket?: string,
): Promise<AskScreen | null> {
  const end = Date.now() + EFFECT_MS;
  let screen: AskScreen | null = null;
  do {
    await Bun.sleep(SETTLE_MS);
    screen = await screenOf(id, socket);
    if (done(screen)) return screen;
  } while (Date.now() < end);
  return screen;
}

/** Why the screen's dialog may not be answered as `question`, or null when it may. */
export function refusal(screen: AskScreen | null, question: AskedQuestion): string | null {
  if (!screen) return 'the session shows no question dialog now';
  if (screen.several) return 'the dialog asks several questions';
  if (screen.multi || question.multiSelect) return 'the question takes several answers';
  if (screen.typing) return 'someone is typing an answer in the dialog';
  if (!asksThis(screen, question)) return 'the dialog on the screen asks something else';
  return null;
}

/**
 * Answers the dialog the session shows, when it asks `question`: an option's label chooses that
 * option, other words go into the free-text option.
 */
export async function answerAskDialog(
  id: string,
  question: AskedQuestion,
  answer: string,
  { socket }: { socket?: string } = {},
): Promise<AskOutcome> {
  const opts = socket ? { socket } : {};
  const send = (data: string) => call('send', { id, data }, opts);
  const screen = await screenOf(id, socket);
  const why = refusal(screen, question);
  if (why || !screen) return { ok: false, reason: why ?? 'no dialog', pressed: false };
  const gone = (s: AskScreen | null) => s === null || s.question !== screen.question;
  const chosen = question.options.findIndex((o) => o.label === answer.trim());
  if (chosen >= 0) {
    await send(String(chosen + 1));
    const after = await until(id, gone, socket);
    return gone(after)
      ? { ok: true }
      : { ok: false, reason: 'the dialog did not take the choice', pressed: true };
  }
  const text = typedText(answer);
  if (!text) return { ok: false, reason: 'the answer is empty', pressed: false };
  const other = screen.options.length;
  await send(String(other));
  const typing = await until(
    id,
    (s) => !!s && s.typing && s.options.find((o) => o.chosen)?.n === other,
    socket,
  );
  if (!typing?.typing) {
    return { ok: false, reason: 'the free-text answer did not open', pressed: true };
  }
  await send(text);
  const first = text.split(' ')[0] ?? '';
  const typed = await until(
    id,
    (s) => !!s?.typing && (s.options.at(-1)?.text ?? '').startsWith(first),
    socket,
  );
  if (!typed?.typing || !(typed.options.at(-1)?.text ?? '').startsWith(first)) {
    return { ok: false, reason: 'the typed answer did not show in the dialog', pressed: true };
  }
  await send('\r');
  const after = await until(id, gone, socket);
  return gone(after)
    ? { ok: true }
    : { ok: false, reason: 'the dialog did not take the typed answer', pressed: true };
}
