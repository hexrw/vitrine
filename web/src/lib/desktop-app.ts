// What the page and the desktop app around it say to each other (docs/desktop.md). The app's start
// script (desktop/src-tauri/src/start.js) puts the bridge in the page of its main window and listens
// for the panel's word. In a browser and on a phone there is no bridge, and nothing hears the word.

/** Said by the panel's page on Escape: the app hides the panel's window. */
export const PANEL_HIDE = 'vitrine-panel-hide';

interface DesktopBridge {
  /** The system's folder dialog: the path the person chose, null when they chose none. */
  chooseFolder: () => Promise<unknown>;
  /** How the system stands to the app's notifications (`Permission` in notices.rs). */
  noticesState: () => Promise<unknown>;
  /** Has the system ask the person whether the app may notify; how it stands then. */
  askNotices: () => Promise<unknown>;
}

const bridgeOf = (page: object): Partial<DesktopBridge> | undefined =>
  (page as { __VITRINE_DESKTOP_BRIDGE__?: Partial<DesktopBridge> }).__VITRINE_DESKTOP_BRIDGE__;

/** The folder's part of the bridge in this page (its `window`); null outside the app and in an app older than it. */
export function desktopBridge(page: object): Pick<DesktopBridge, 'chooseFolder'> | null {
  const chooseFolder = bridgeOf(page)?.chooseFolder;
  return typeof chooseFolder === 'function' ? { chooseFolder } : null;
}

/** The folder the person chooses in the system's dialog; null for none, a refusal or an error. */
export async function chooseFolder(page: object): Promise<string | null> {
  try {
    const path = await desktopBridge(page)?.chooseFolder();
    return typeof path === 'string' && path.startsWith('/') ? path : null;
  } catch {
    return null;
  }
}

/**
 * allowed: the app notifies; denied: turned off in the system's settings; not-asked: the system asks
 * once, when the app has it to; none: nothing here shows notifications.
 */
export type NoticesState = 'allowed' | 'denied' | 'not-asked' | 'none';
const NOTICES_STATES: readonly unknown[] = [
  'allowed',
  'denied',
  'not-asked',
  'none',
] satisfies NoticesState[];

/** Whether this page can ask the app about its notifications: not in a browser or an older app. */
export const hasNotices = (page: object): boolean =>
  typeof bridgeOf(page)?.noticesState === 'function' &&
  typeof bridgeOf(page)?.askNotices === 'function';

async function noticesBy(
  page: object,
  what: 'noticesState' | 'askNotices',
): Promise<NoticesState | null> {
  if (!hasNotices(page)) return null;
  try {
    const state = await bridgeOf(page)?.[what]?.();
    return NOTICES_STATES.includes(state) ? (state as NoticesState) : null;
  } catch {
    return null;
  }
}

/** How the system stands to the app's notifications; null where the app does not say. */
export const noticesState = (page: object): Promise<NoticesState | null> =>
  noticesBy(page, 'noticesState');

/** Turn on: the system asks the person, and this answers how it stands once they have answered. */
export const askNotices = (page: object): Promise<NoticesState | null> =>
  noticesBy(page, 'askNotices');
