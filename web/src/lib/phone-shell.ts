// What the page and the iPhone app around it say to each other (docs/ios.md, "What the page and the
// app say to each other"). The app puts `__VITRINE_NATIVE__` in the page with what it can do, takes
// the page's messages by one handler, and answers by one event on the window. In a browser and in
// an older app there is neither. The app checks every message again (NativeMessage.swift in
// ios/VitrineKit/), so the limits below are its own: phone-shell.test.ts compares them.
import type { SystemNotice } from '@shared/types';
import { isInFront } from './system-notice';

/** The handler's name in the app's web view, and the event the app's words come by. */
export const SHELL_HANDLER = 'vitrineNative';
export const SHELL_EVENT = 'vitrine-native';

/** The longest each part of a message may be, in UTF-16 units; the app drops a longer one whole. */
export const SHELL_LIMITS = {
  word: 300,
  title: 200,
  subtitle: 200,
  body: 1000,
  path: 500,
} as const;

/** What the page asks of the app. */
export type ToShell =
  | {
      kind: 'notify';
      /** The notification's own, by which it is taken back. */
      id: string;
      title: string;
      subtitle: string;
      body: string;
      /** Those of one thread stack: a session's. */
      thread: string;
      /** A newer one with the same word takes the older one's place. */
      replaces: string;
      urgent: boolean;
      sound: boolean;
      /** The session's picture, a path of the Mac's Vitrine; null for none. */
      picture: string | null;
      /** Where a tap goes, a path of the Mac's Vitrine. */
      where: string;
      /** The page shows that very session: no banner over it while the app is in front. */
      onScreen: boolean;
    }
  /** How the phone stands to the app's notifications; `ask`: it asks the person first, once. */
  | { kind: 'permission'; ask: boolean }
  | { kind: 'clear'; id: string };

/** allowed, turned off in the phone's Settings, or not asked yet. */
export type ShellPermission = 'allowed' | 'denied' | 'not-asked';
const PERMISSIONS: readonly unknown[] = [
  'allowed',
  'denied',
  'not-asked',
] satisfies ShellPermission[];

/** What the app tells the page. */
export type FromShell =
  | { kind: 'permission'; state: ShellPermission }
  /** One was tapped. */
  | { kind: 'opened'; where: string };

interface Shell {
  __VITRINE_NATIVE__?: { version?: unknown; can?: unknown };
  webkit?: {
    messageHandlers?: Partial<Record<string, { postMessage?: (message: unknown) => void }>>;
  };
}

/** Whether the app around this page (its `window`) shows notifications. */
export function shellNotifies(page: object): boolean {
  const { __VITRINE_NATIVE__: native, webkit } = page as Shell;
  const can = native?.can;
  return (
    Array.isArray(can) &&
    can.includes('notify') &&
    typeof webkit?.messageHandlers?.[SHELL_HANDLER]?.postMessage === 'function'
  );
}

/** Says it to the app; nothing where there is none. */
export function tellShell(page: object, message: ToShell): void {
  if (!shellNotifies(page)) return;
  (page as Shell).webkit?.messageHandlers?.[SHELL_HANDLER]?.postMessage?.(message);
}

/** A path of this Vitrine and of nobody else: `//host` and `/\host` lead to another one. */
export const isOwnPath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path.length <= SHELL_LIMITS.path &&
  /^\/(?![/\\])[^\\\s\p{Cc}]*$/u.test(path);

/** What the app said, as its event carries it; null for anything else. */
export function fromShell(detail: unknown): FromShell | null {
  const said = (detail ?? {}) as { kind?: unknown; state?: unknown; where?: unknown };
  if (said.kind === 'permission' && PERMISSIONS.includes(said.state)) {
    return { kind: 'permission', state: said.state as ShellPermission };
  }
  if (said.kind === 'opened' && isOwnPath(said.where)) return { kind: 'opened', where: said.where };
  return null;
}

/** A notification in the app's words; `onScreen`: the page shows the session it is about. */
export const shellNotice = (n: SystemNotice, onScreen: boolean): ToShell => ({
  kind: 'notify',
  id: n.id,
  title: n.title,
  subtitle: n.subtitle,
  body: n.body,
  thread: n.group,
  replaces: n.replaces,
  urgent: n.urgent,
  sound: n.sound,
  picture: isOwnPath(n.picture) ? n.picture : null,
  where: isOwnPath(n.to) ? n.to : '/',
  onScreen,
});

/** By which way a page shows notifications: the iPhone app around it, its browser, or neither. */
export type WayHere = 'shell' | 'browser' | null;

export interface HereFacts {
  /** Turned on in this browser or app. */
  on: boolean;
  /** How the phone stands to the app's; undefined where no app that notifies is around the page. */
  shell: ShellPermission | null | undefined;
  /** The page is a paired device's: a browser there is told of none. */
  device: boolean;
  /** `Notification.permission`; null where the browser has none. */
  browser: string | null;
}

export function wayHere({ on, shell, device, browser }: HereFacts): WayHere {
  if (!on) return null;
  if (shell !== undefined) return shell === 'allowed' ? 'shell' : null;
  return !device && browser === 'granted' ? 'browser' : null;
}

/** The one the stream's `phone-notice` event tells of; null for anything else. */
export function phoneOffer(data: string): { id: string; over: boolean } | null {
  try {
    const { id, over } = (JSON.parse(data) ?? {}) as { id?: unknown; over?: unknown };
    return typeof id === 'string' && id !== '' ? { id, over: over === true } : null;
  } catch {
    return null;
  }
}

export interface ShellNoticesOptions {
  /** What the Mac says of one; `over` once it waits for no answer, null when the Mac does not say. */
  read: (id: string) => Promise<SystemNotice | 'over' | null>;
  tell: (message: ToShell) => void;
  /** The page's own path. */
  path: () => string;
}

/** Has the app show what the Mac tells of, and take back what was answered elsewhere. */
export class ShellNotices {
  /** Those that wait for an answer, or are read just now. */
  readonly #open = new Set<string>();

  constructor(private readonly options: ShellNoticesOptions) {}

  async hear({ id, over }: { id: string; over: boolean }): Promise<void> {
    if (over) return this.#takeBack(id);
    const { read, tell, path } = this.options;
    this.#open.add(id);
    const notice = await read(id);
    // Answered while it was read.
    if (!this.#open.has(id)) return;
    const shows = notice !== null && notice !== 'over';
    if (!shows || !notice.urgent) this.#open.delete(id);
    if (shows) tell(shellNotice(notice, isInFront(notice, path())));
  }

  /** The page shows again: the phone may have cut it off while these were answered. */
  async look(): Promise<void> {
    for (const id of [...this.#open]) {
      if ((await this.options.read(id)) === 'over') this.#takeBack(id);
    }
  }

  #takeBack(id: string): void {
    this.#open.delete(id);
    this.options.tell({ kind: 'clear', id });
  }
}
