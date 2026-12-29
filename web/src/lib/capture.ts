// Quick capture, /capture (docs/desktop.md, "Quick capture"), as plain data: where a prompt can go,
// the one chosen first, what is sent, and the text kept until it is. Only the owner's typing fills
// the box: nothing comes from the page's address.
import type { AppSettings, HostedFolderChoice } from '@shared/types';

export const TO_MASTER = 'master';
/** The Master, or the folder a new session starts in, by its whole path. */
export type CaptureTarget = typeof TO_MASTER | `/${string}`;

const isFolder = (target: unknown): target is `/${string}` =>
  typeof target === 'string' && target.startsWith('/');

/** Where a prompt can go: the Master while it is on, then the folders used lately. */
export const captureTargets = (
  master: boolean,
  folders: readonly HostedFolderChoice[],
): CaptureTarget[] => [
  ...(master ? [TO_MASTER as CaptureTarget] : []),
  ...folders.map((folder) => folder.path).filter(isFolder),
];

/**
 * The one chosen when the box opens: what the setting says, as GET /api/settings answers it, a new
 * session in the folder a prompt went to last. Null when there is none to choose.
 */
export function firstTarget(
  targets: readonly CaptureTarget[],
  answer: { settings: Pick<AppSettings, 'captureTarget'> } | undefined,
  last: string | null,
): CaptureTarget | null {
  const folders = targets.filter(isFolder);
  const folder = folders.find((path) => path === last) ?? folders[0];
  const master = targets.find((target) => target === TO_MASTER);
  const setting = answer?.settings.captureTarget;
  return (setting === 'session' ? (folder ?? master) : (master ?? folder)) ?? null;
}

/** What is sent, trimmed; null while there is nothing to send or nowhere to. */
export type Captured =
  | { to: 'master'; body: { text: string } }
  | { to: 'session'; body: { cwd: string; prompt: string } };
export function captured(target: CaptureTarget | null, typed: string): Captured | null {
  const text = typed.trim();
  if (!text || !target) return null;
  return target === TO_MASTER
    ? { to: 'master', body: { text } }
    : { to: 'session', body: { cwd: target, prompt: text } };
}

/** What of a key's event is looked at. */
interface Pressed {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}
/** Whether a key sends: Enter alone, not one that ends a word an input method composes. */
export const sendsCapture = (event: Pressed): boolean =>
  event.key === 'Enter' &&
  !event.shiftKey &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.isComposing;

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** The app loads the page again as it shows after a while, and a text half written stays. */
const DRAFT = 'vitrine-capture-draft';
const FOLDER = 'vitrine-capture-folder';

export const keptDraft = (storage: Kept): string => storage.getItem(DRAFT) ?? '';
export const keepDraft = (storage: Kept, text: string): void =>
  text ? storage.setItem(DRAFT, text) : storage.removeItem(DRAFT);
export const lastFolder = (storage: Kept): string | null => storage.getItem(FOLDER);
export const keepFolder = (storage: Kept, target: CaptureTarget): void => {
  if (target !== TO_MASTER) storage.setItem(FOLDER, target);
};
