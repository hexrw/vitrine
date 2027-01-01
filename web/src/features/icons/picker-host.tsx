// Change icon…, from wherever it is offered (a session's menus and page, the palette, a project's
// page and heading, a team's page): one dialog for all of them, loaded the first time it is wanted
// (icon-picker.tsx). This host is all the first load carries of it.
import type { IconChoice } from '@shared/types';
import {
  type ComponentType,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export interface PickerTarget {
  kind: 'session' | 'project' | 'team';
  /** A session's Claude session id, a project's id or a team's. */
  id: string;
  /** Its name, as it shows. */
  label: string;
  /** What its default colour is derived from (IconMark's seed). */
  seed: string;
  icon: IconChoice | null;
}

export interface PickerProps {
  target: PickerTarget;
  onClose: () => void;
}

let current: PickerTarget | null = null;
/** What had the focus: it gets it back when the dialog closes. */
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();
const loadPicker = () => import('./icon-picker');

/**
 * Opens the picker for a session, a project or a team. `from` gets the focus back when it closes;
 * without it, what has the focus now (an entry of a menu that is closing has none to give back).
 */
export function openIconPicker(target: PickerTarget, from?: HTMLElement | null): void {
  opener = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  current = target;
  void loadPicker();
  for (const fn of listeners) fn();
}

function close(): void {
  current = null;
  for (const fn of listeners) fn();
  const back = opener;
  opener = null;
  // After the dialog has gone, so its own focus return does not win.
  requestAnimationFrame(() => back?.isConnected && back.focus());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * The hosts mounted now, oldest first. Only the first draws the dialog: a page with a host of its
 * own (a project's, a session's) has the column's Sessions list, with its host, beside it.
 */
const hosts: symbol[] = [];

function notify(): void {
  for (const fn of listeners) fn();
}

export function IconPickerHost() {
  const [me] = useState(() => Symbol('host'));
  useLayoutEffect(() => {
    hosts.push(me);
    notify();
    return () => {
      hosts.splice(hosts.indexOf(me), 1);
      notify();
    };
  }, [me]);
  const first = useSyncExternalStore(subscribe, () => hosts[0] === me);
  const target = useSyncExternalStore(subscribe, () => (first ? current : null));
  const [Picker, setPicker] = useState<ComponentType<PickerProps> | null>(null);
  useEffect(() => {
    if (!target || Picker) return;
    let live = true;
    void loadPicker().then((m) => live && setPicker(() => m.IconPicker));
    return () => {
      live = false;
    };
  }, [target, Picker]);
  return target && Picker ? (
    <Picker key={`${target.kind}:${target.id}`} target={target} onClose={close} />
  ) : null;
}
