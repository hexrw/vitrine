// Whether a terminal takes the focus: as it attaches, and when the person asks for it (Show the
// terminal, the views' switch, T). Attaching takes a moment, in which the person may have gone on
// to another control: then the keys stay there. Plain data: what has the focus is read from the
// page by features/terminal/use-attach-focus.ts.

export type FocusHolder =
  /** Nothing in particular: the page itself, or its heading, where a navigation puts it. */
  | { kind: 'page' }
  /** The terminal, or a control in its box. */
  | { kind: 'terminal' }
  | {
      kind: 'control';
      /**
       * It had the focus as the view opened, or as the terminal was asked for: the row, the link or
       * the button that did it.
       */
      opener: boolean;
      /** A key or a click since then put the focus there; false: a closing dialog gave it back. */
      moved: boolean;
    };

/** Only a control, a menu, a dialog or a field the person has gone to since keeps the focus. */
export const attachTakesFocus = (held: FocusHolder): boolean =>
  held.kind !== 'control' || held.opener || !held.moved;

/**
 * Whether the terminal takes the focus now, as it attaches or, attached already, as it is asked
 * for. One that only attaches behind what the person is doing (under the chat, or on a session
 * passed over in the list) does not; one asked for does, unless they have gone on since.
 */
export const terminalTakesFocus = ({
  asked,
  opens,
  held,
}: {
  /** The person asked for the terminal. */
  asked: boolean;
  /** It is what the page opened on. */
  opens: boolean;
  /** What has the focus, `opener` and `moved` counted since it was asked for or opened. */
  held: FocusHolder;
}): boolean => (asked || opens) && attachTakesFocus(held);
