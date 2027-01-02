// What the page and the desktop app around it say to each other (docs/desktop.md). The app's start
// script (desktop/src-tauri/src/start.js) puts the bridge in the page of its main window and listens
// for the panel's word. In a browser and on a phone there is no bridge, and nothing hears the word.

import type { DesktopProgram } from '@shared/desktop-programs';

/** Said by the panel's page on Escape: the app hides the panel's window. */
export const PANEL_HIDE = 'vitrine-panel-hide';

interface DesktopBridge {
  /** The system's folder dialog: the path the person chose, null when they chose none. */
  chooseFolder: () => Promise<unknown>;
  /** How the system stands to the app's notifications (`Permission` in notices.rs). */
  noticesState: () => Promise<unknown>;
  /** Has the system ask the person whether the app may notify; how it stands then. */
  askNotices: () => Promise<unknown>;
  /** The editors and terminals on this computer, of those the app knows. */
  programs: () => Promise<unknown>;
  /** Opens a session's folder; the app asks the server for it. */
  openSessionFolder: (session: string, place: OpenPlace) => Promise<unknown>;
  /** Opens a file of a session's folder, or shows it there: its path from that folder. */
  showSessionFile: (session: string, file: string, place: FilePlace) => Promise<unknown>;
  /** The files of the drop that just happened, with their paths, once. */
  droppedFiles: () => Promise<unknown>;
  /** The picture (PNG) of the window the person picks in the system's own picker; empty for none. */
  captureWindow: () => Promise<unknown>;
}

/** Where a session's folder can be opened, and where a file of it. */
export type OpenPlace = 'editor' | 'terminal' | 'files';
export type FilePlace = Exclude<OpenPlace, 'terminal'>;

const bridgeOf = (page: object): Partial<DesktopBridge> | undefined =>
  (page as { __VITRINE_DESKTOP_BRIDGE__?: Partial<DesktopBridge> }).__VITRINE_DESKTOP_BRIDGE__;

/** Whether this page is in the desktop app's main window. */
export const inApp = (page: object): boolean => bridgeOf(page) !== undefined;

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

/** The programs found on this computer, each list in the order the app looks. */
export interface ProgramsHere {
  editors: DesktopProgram[];
  terminals: DesktopProgram[];
}

/** Whether this page can have a session's folder opened: not in a browser or an older app. */
export const canOpen = (page: object): boolean => {
  const bridge = bridgeOf(page);
  return [bridge?.programs, bridge?.openSessionFolder, bridge?.showSessionFile].every(
    (part) => typeof part === 'function',
  );
};

const programList = (given: unknown): DesktopProgram[] =>
  Array.isArray(given)
    ? given.filter((p) => typeof p?.id === 'string' && typeof p?.name === 'string')
    : [];

/** The editors and terminals here; null where the app does not say. */
export async function programsHere(page: object): Promise<ProgramsHere | null> {
  if (!canOpen(page)) return null;
  try {
    const said = (await bridgeOf(page)?.programs?.()) as Partial<ProgramsHere> | null;
    if (!said) return null;
    return { editors: programList(said.editors), terminals: programList(said.terminals) };
  } catch {
    return null;
  }
}

/** What became of an opening: null when it is done, else why not, in the app's words or `refused`. */
async function outcome(asked: Promise<unknown> | undefined, refused: string) {
  try {
    const said = (await asked) as { ok?: unknown; say?: unknown } | null | undefined;
    if (said?.ok === true) return null;
    return typeof said?.say === 'string' && said.say ? said.say : refused;
  } catch {
    return refused;
  }
}

export const openFolder = (page: object, session: string, place: OpenPlace, refused: string) =>
  outcome(bridgeOf(page)?.openSessionFolder?.(session, place), refused);

export const openFile = (
  page: object,
  session: string,
  file: string,
  place: FilePlace,
  refused: string,
) => outcome(bridgeOf(page)?.showSessionFile?.(session, file, place), refused);

/** Whether this page can have a window's picture taken: not in a browser or an older app. */
export const canCapture = (page: object): boolean =>
  typeof bridgeOf(page)?.captureWindow === 'function';

/**
 * The picture of the window the person picks, null when they pick none; throws the app's sentence
 * when it cannot be had. Asked at a press alone.
 */
export async function captureWindow(page: object, now = new Date()): Promise<File | null> {
  let said: unknown;
  try {
    said = await bridgeOf(page)?.captureWindow?.();
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'The app did not say why.');
  }
  // Bytes, or a list of them where the web view hands no bytes over.
  const bytes = said instanceof ArrayBuffer ? said : Array.isArray(said) ? said : [];
  const picture = new Uint8Array(bytes);
  if (picture.length === 0) return null;
  const at = [now.getHours(), now.getMinutes(), now.getSeconds()];
  const name = `window-${at.map((n) => String(n).padStart(2, '0')).join('')}.png`;
  return new File([picture], name, { type: 'image/png' });
}

export interface DroppedFile {
  /** Its place among the files the page was handed. */
  n: number;
  name: string;
  /** Its whole path on this computer. */
  path: string;
  size: number;
  folder: boolean;
}

/** Whether the app notes the paths of what is dropped on this page. */
export const knowsDrops = (page: object): boolean =>
  typeof bridgeOf(page)?.droppedFiles === 'function';

const isDropped = (f: Partial<DroppedFile> | null): f is DroppedFile =>
  typeof f?.name === 'string' &&
  typeof f.path === 'string' &&
  f.path.startsWith('/') &&
  typeof f.size === 'number';

/**
 * The files of the page's own `drop` that the app saw go by, with their paths. The app is asked once
 * for each drop and names those of the last one, so each is matched with a file the page was handed
 * by its name and its size; a folder's size is the web view's own idea. One without a match is left
 * out: the page then has its content, as in a browser.
 */
export async function droppedFiles(
  page: object,
  given: readonly Pick<File, 'name' | 'size'>[],
): Promise<DroppedFile[]> {
  if (!knowsDrops(page)) return [];
  let said: unknown;
  try {
    said = await bridgeOf(page)?.droppedFiles?.();
  } catch {
    return [];
  }
  const told = Array.isArray(said) ? said.filter(isDropped) : [];
  return given.flatMap(({ name, size }, n) => {
    // A Mac's web view may spell a name's accents in another way than the disk does.
    const at = told.findIndex(
      (f) => f.name.normalize() === name.normalize() && (f.folder || f.size === size),
    );
    const [found] = at < 0 ? [] : told.splice(at, 1);
    return found ? [{ ...found, n, folder: found.folder === true }] : [];
  });
}
