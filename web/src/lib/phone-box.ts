// The prompt row on a phone (docs/web.md, "On a phone"; features/conversation/prompt-box.tsx):
// three controls in one row, each 44 px high: "+" opening a bottom sheet of what sits beside the
// desk's box, the text box taking the rest of the width, and one button at the right, Send or
// Interrupt. What is written goes past one line: the text takes the whole width and the three stand
// under it. One state line above the row; placeholders short enough for one line. The desk's row
// keeps them, and Speak, in a row of their own under the text, its "+" a menu. Plain data.
import type { ChatStrip } from './chat-strips';
import type { BoxState } from './conversation';
import { BOX, CHAT, PREPARED, SAVED } from './glossary-chat';
import type { BoxConfig } from './prompt-box';
import type { MenuEntry } from './row-menu';

/** A placeholder on a phone holds at most this many characters, so it stays on one line. */
export const PHONE_PLACEHOLDER_MAX = 28;

export interface RowState {
  /** Claude works (the box's state is 'busy'). */
  busy: boolean;
  /** Nothing written and no file attached: what Send would send is nothing. */
  empty: boolean;
}

/**
 * The one button at the right of the row, at a desk too: Interrupt while Claude works and the box is
 * empty, else Send.
 */
export function rightControl(s: RowState): 'send' | 'stop' {
  return s.busy && s.empty ? 'stop' : 'send';
}

/**
 * Send has the place while something is written: Interrupt moves to the state line on a phone, and
 * before Send at a desk.
 */
export function stopOnLine(s: RowState): boolean {
  return s.busy && !s.empty;
}

/**
 * The quiet note above the row: the desk's longer placeholder while Claude works ("a message now
 * waits its turn"), shown only while something is written; only where a message does wait (a
 * session's terminal, `queues`).
 */
export function waitsNote(s: RowState & { queues: boolean }): string | null {
  return s.queues && s.busy && !s.empty ? BOX.placeholderBusy : null;
}

/** The placeholder on a phone: the page's own short one, else one line for the box's state. */
export function phonePlaceholder(s: {
  held: boolean;
  state: BoxState;
  page?: string | null;
}): string {
  if (s.page) return s.page;
  if (s.held) return BOX.phone.placeholderHeld;
  if (s.state === 'trust') return BOX.placeholderTrust;
  if (s.state === 'busy') return BOX.phone.placeholderBusy;
  if (s.state === 'asleep') return BOX.placeholderAsleep;
  return BOX.placeholder;
}

/**
 * The one line above the row in a session's chat: what Claude does now ("Working", or "Working ·
 * <what>"), then how many subagents work and the first one's task; the page cuts it with an
 * ellipsis. Null when there is neither.
 */
export function phoneStateLine(s: {
  working: boolean;
  doing: string | null;
  subagents: ChatStrip | null;
}): string | null {
  const parts: string[] = [];
  if (s.working) parts.push(s.doing ? CHAT.workingOn(s.doing) : CHAT.working);
  if (s.subagents && s.subagents.count > 0) {
    parts.push(CHAT.strips.subagentsShort(s.subagents.count, s.subagents.labels[0] ?? ''));
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export type PlusId =
  | 'sendNow'
  | 'pick'
  | 'attachImage'
  | 'attach'
  | 'window'
  | 'saved'
  | 'setAside'
  | 'prepared';

/**
 * The "+" sheet's entries: what the desk shows beside the box, under the same names, for what this
 * page's box offers. Set aside with nothing written shows, disabled, saying why; the others carry
 * the desk's tooltip as their second line. Prepared prompts only while there are some.
 */
export function plusEntries(
  box: Pick<BoxConfig, 'attach' | 'images' | 'saved' | 'prepare'>,
  s: {
    empty: boolean;
    /** How many prepared prompts the session has. */
    prepared: number;
    /** Send now beside Send (lib/prompt-box.ts, boxOffer); absent or null: not offered. */
    now?: 'ready' | 'empty' | null;
    /** The Master page's "Pick a session" (its @ button at the desk); null where @ picks a file. */
    pick: string | null;
  },
): MenuEntry<PlusId>[] {
  const out: MenuEntry<PlusId>[] = [];
  if (s.now) {
    out.push({
      id: 'sendNow',
      label: BOX.sendNow,
      group: 'answer',
      disabled: s.now === 'empty' ? BOX.sendNowEmpty : null,
      note: BOX.sendNowHint,
    });
  }
  if (s.pick) out.push({ id: 'pick', label: s.pick, group: 'open' });
  if (box.attach && box.images) {
    out.push({
      id: 'attachImage',
      label: BOX.attach.addImage,
      group: 'open',
      note: BOX.attach.imageHint,
    });
  }
  if (box.attach) {
    out.push({
      id: 'attach',
      label: BOX.attach.action,
      group: 'open',
      note: box.images ? BOX.attach.fileHint : BOX.attach.hintPhone,
    });
  }
  if (box.saved) {
    out.push({
      id: 'saved',
      label: SAVED.picker,
      group: 'open',
      shortcut: 'terminals.savedPrompts',
      note: SAVED.pickerHint,
    });
  }
  if (box.prepare) {
    out.push({
      id: 'setAside',
      label: PREPARED.setAsideThis,
      name: PREPARED.setAside,
      group: 'organise',
      shortcut: 'terminals.setAside',
      disabled: s.empty ? PREPARED.refused.empty : null,
      note: PREPARED.setAsideHint,
    });
    if (s.prepared > 0) {
      out.push({
        id: 'prepared',
        label: PREPARED.list,
        group: 'organise',
        note: PREPARED.count(s.prepared),
      });
    }
  }
  return out;
}

/**
 * The same at a desk, in the menu of the "+" before the box: Attach a file (images too, where they
 * go as images), Saved prompts, Set aside and the prepared prompts. Send now stands beside Send, and
 * Pick a session is a button of its own. `capture`: in the desktop app a window's picture too.
 */
export function deskPlusEntries(
  box: Pick<BoxConfig, 'attach' | 'images' | 'saved' | 'prepare'>,
  { capture = false, ...s }: { empty: boolean; prepared: number; capture?: boolean },
): MenuEntry<PlusId>[] {
  const picture: MenuEntry<PlusId> = {
    id: 'window',
    label: BOX.attach.window,
    group: 'open',
    note: BOX.attach.windowHint,
  };
  return plusEntries({ ...box, images: false }, { ...s, pick: null }).flatMap((entry) =>
    entry.id !== 'attach'
      ? [entry]
      : [
          { ...entry, note: box.images ? BOX.attach.hintImages : BOX.attach.hint },
          ...(capture ? [picture] : []),
        ],
  );
}

/** The field's height with one line in it (px); a second line adds 24. */
const ONE_LINE = 46;

/**
 * The text's width in the row of one line, which is the field: less its start ("+" and 6 px, or 14
 * px alone), the microphone and Send.
 */
export const lineRoom = (row: number, plus: boolean): number => row - (plus ? 50 : 14) - 44 - 44;

/**
 * Whether the buttons stand under the text. They go there as the text wraps beside them, and come
 * back once it would fit there again: measured by its own width (`width`), since under the buttons'
 * full width it wraps later. A little less than `room`, so that one letter does not turn it to and
 * fro.
 */
export function goesTall(
  was: boolean,
  m: { text: string; height: number; width: number; room: number },
): boolean {
  if (m.text === '') return false;
  if (!was) return m.height > ONE_LINE;
  return m.text.includes('\n') || m.width > m.room - 8;
}
