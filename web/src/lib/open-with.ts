// The person's Open in … in the desktop app (docs/desktop.md, "Opening a session's folder"), as plain
// data: which editor and terminal it means, the entries a session's menus and the palette show for
// it, which of a session's changed files it can open, and which programs Settings offers. A
// browser, a phone and an older app have no bridge for it (lib/desktop-app.ts), and nothing shows.
import { type DesktopProgram, FIRST_FOUND } from '@shared/desktop-programs';
import type { AppSettings, SettingOption } from '@shared/types';
import type { OpenPlace, ProgramsHere } from './desktop-app';
import { OPEN_WITH } from './glossary-menus';
import type { MenuEntry } from './row-menu';

export type OpenAction = 'openEditor' | 'openTerminal' | 'openFiles';

export const OPEN_PLACE: Readonly<Record<OpenAction, OpenPlace>> = {
  openEditor: 'editor',
  openTerminal: 'terminal',
  openFiles: 'files',
};

export interface OpenWith {
  /** The editor's name; null when none is here. */
  editor: string | null;
  terminal: string | null;
  /** The file manager's name. */
  files: string;
}

/** The program chosen in Settings when it is here, else the first that is: the app's own rule. */
const chosen = (here: readonly DesktopProgram[], wanted: string | undefined): string | null =>
  (here.find((p) => p.id === wanted) ?? here[0])?.name ?? null;

export function openWith(
  here: ProgramsHere | null | undefined,
  settings: Pick<AppSettings, 'editorProgram' | 'terminalProgram'> | undefined,
  mac: boolean,
): OpenWith | null {
  if (!here) return null;
  return {
    editor: chosen(here.editors, settings?.editorProgram),
    terminal: chosen(here.terminals, settings?.terminalProgram),
    files: mac ? OPEN_WITH.finder : OPEN_WITH.files,
  };
}

/** Open in the editor, Open in terminal, Show in Finder; none outside the desktop app. */
export function openEntries(w: OpenWith | null | undefined): MenuEntry<OpenAction>[] {
  if (!w) return [];
  const entries: (MenuEntry<OpenAction> | null)[] = [
    w.editor ? { id: 'openEditor', label: OPEN_WITH.openIn(w.editor), group: 'open' } : null,
    w.terminal ? { id: 'openTerminal', label: OPEN_WITH.terminal, group: 'open' } : null,
    { id: 'openFiles', label: OPEN_WITH.showIn(w.files), group: 'open' },
  ];
  return entries.filter((e): e is MenuEntry<OpenAction> => e !== null);
}

/**
 * Whether a changed file's path, which starts at its repository, also starts at the session's
 * folder, as the app takes it: only when the two are one. `repository` as the server shows it, with
 * the home folder as `~`.
 */
export function atRoot(cwd: string | null | undefined, repository: string | null): boolean {
  if (!cwd || !repository) return false;
  const folder = cwd.replace(/\/+$/, '');
  if (!repository.startsWith('~')) return folder === repository;
  const home = /^(?:\/Users\/[^/]+|\/home\/[^/]+|\/root)(?=\/|$)/.exec(folder)?.[0];
  return home !== undefined && folder.slice(home.length) === repository.slice(1);
}

/** A program setting's options in the app: those here, what leaving it alone means, and the value. */
export function optionsHere(
  options: readonly SettingOption[],
  here: readonly DesktopProgram[] | undefined,
  value: string,
): readonly SettingOption[] {
  if (!here) return options;
  const shown = new Set([FIRST_FOUND, value, ...here.map((p) => p.id)]);
  return options.filter((o) => shown.has(o.value));
}
