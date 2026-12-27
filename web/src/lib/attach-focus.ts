// Whether a terminal takes the focus as it attaches. Attaching takes a moment, in which the person
// may have gone on to another control: then the keys stay there. Plain data: what has the focus is
// read from the page by features/terminal/use-attach-focus.ts.

export type FocusHolder =
  /** Nothing in particular: the page itself, or its heading, where a navigation puts it. */
  | { kind: 'page' }
  /** The terminal, or a control in its box. */
  | { kind: 'terminal' }
  | {
      kind: 'control';
      /** It had the focus as the view opened: the row, the link or the button that opened it. */
      opener: boolean;
      /** A key or a click since then put the focus there; false: a closing dialog gave it back. */
      moved: boolean;
    };

/** Only a control, a menu, a dialog or a field the person has gone to since keeps the focus. */
export const attachTakesFocus = (held: FocusHolder): boolean =>
  held.kind !== 'control' || held.opener || !held.moved;
