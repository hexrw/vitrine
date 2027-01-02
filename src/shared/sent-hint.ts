// What a page says of where it is shown (docs/sent-from.md), and how: apart from sent-from.ts, whose
// words the first load does not need. The server believes it only where nothing surer speaks.

/** What the page says of itself with each write (web/src/lib/sent-from.ts): a hint, never a proof. */
export const FROM_HEADER = 'X-Vitrine-From';
/** The same in the address of a terminal's WebSocket, which takes no header from a page. */
export const FROM_QUERY = 'from';

/** What the page may say: it is in the desktop app; its screen is narrow; it is used by touch. */
export const FROM_HINTS = ['desktop', 'narrow', 'touch'] as const;
export type FromHint = (typeof FROM_HINTS)[number];
