// What the page and the desktop app around it say to each other (docs/desktop.md). The app's start
// script (desktop/src-tauri/src/start.js) puts the bridge in the page of its main window and listens
// for the panel's word. In a browser and on a phone there is no bridge, and nothing hears the word.

/** Said by the panel's page on Escape: the app hides the panel's window. */
export const PANEL_HIDE = 'vitrine-panel-hide';

interface DesktopBridge {
  /** The system's folder dialog: the path the person chose, null when they chose none. */
  chooseFolder: () => Promise<unknown>;
}

/** The bridge in this page (its `window`); null outside the app and in an app older than it. */
export function desktopBridge(page: object): DesktopBridge | null {
  const { __VITRINE_DESKTOP_BRIDGE__: bridge } = page as {
    __VITRINE_DESKTOP_BRIDGE__?: Partial<DesktopBridge>;
  };
  const chooseFolder = bridge?.chooseFolder;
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
