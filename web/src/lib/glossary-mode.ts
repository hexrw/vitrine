// The modes' words (docs/web.md, "Simple mode and Advanced mode"): the switch in Settings, at the
// column's foot and in the palette, and the line on a page the simple mode hides. The setting's own
// name and description come from src/shared/settings-registry.ts.

/** The full app: every page. The setting's label. */
export const ADVANCED_MODE = 'Advanced mode';

/** Sessions, To do, the Inbox and the basics. */
export const SIMPLE_VIEW = 'Simple view';

export const MODE = {
  /** The switch's two actions, in the column's foot and the palette. */
  turnOn: 'Turn on Advanced mode',
  turnOff: 'Back to the simple view',
  /** Extra words the palette finds the switch by. */
  words: 'mode simple advanced everything all pages full app hide show',
  /** The column's foot: what the button does now. */
  footOn: 'Advanced mode is on: every page shows. Turn it off for the simple view',
  footOff: 'Simple view: Sessions, To do and the Inbox. Turn on Advanced mode for every page',
  /** The one line on a page the simple mode hides, opened by its address. */
  partOf: 'This page is part of Advanced mode.',
  showAll: 'Turn on Advanced mode',
  /** This browser's own choice, in Settings' Mode group. */
  ownLabel: 'Only in this browser',
  ownAbout:
    'Keep a choice for this browser alone: another computer can stay simple while this one shows everything.',
  ownSimple: 'Simple view here',
  ownAdvanced: 'Advanced mode here',
  ownFollow: 'As the install says',
  /** Why the switch cannot change here. */
  phone: 'A phone always shows the simple view.',
  /** The same on a paired device that is no computer (lib/device.ts, alwaysSimple). */
  device: 'A paired phone or tablet always shows the simple view.',
  /** Said once the switch has flipped. */
  nowAdvanced: 'Advanced mode is on',
  nowSimple: 'Simple view',
} as const;
