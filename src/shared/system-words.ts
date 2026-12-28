// A session's request to the desktop app in words, the same on a page, in the menu bar, on a
// notification and in a terminal (docs/desktop.md, "What a session may ask for"). What the session
// wrote itself is only ever its `why`.
import type { SystemAction, SystemPlace, SystemRequest, SystemRule } from './types.ts';

type Asked = Pick<SystemRequest, 'action' | 'place'>;

const IN: Readonly<Record<SystemPlace, string>> = {
  editor: 'in the editor',
  terminal: 'in the terminal',
  files: 'in the file manager',
};

/** What would happen: "Open its folder in the terminal". */
export function systemAct({ action, place }: Asked): string {
  if (action === 'open-url') return 'Open an address';
  if (action === 'open-folder') return `Open its folder ${IN[place ?? 'files']}`;
  return place === 'editor' ? 'Open a file in the editor' : 'Show a file in the file manager';
}

/** With what, whole: the address, the folder, or the file's path from the session's folder. */
export const systemTarget = ({
  action,
  target,
  folder,
}: Pick<SystemRequest, 'action' | 'target' | 'folder'>): string =>
  action === 'open-folder' ? folder : target;

const FIXED: Readonly<Record<SystemAction, (fixed: string) => string>> = {
  'open-url': (host) => `open addresses on ${host}`,
  'open-folder': (place) => `open their folder ${IN[place as SystemPlace] ?? place}`,
  'show-file': (place) =>
    place === 'editor'
      ? 'open files of their folder in the editor'
      : 'show files of their folder in the file manager',
};

/** What remembering a request would allow from then on: "open addresses on localhost:5173". */
export const systemReach = ({ action, fixed }: Pick<SystemRequest, 'action' | 'fixed'>): string =>
  FIXED[action](fixed);

/** A line of the allow list: "Sessions of Shop may open addresses on localhost:5173". */
export function ruleWords(rule: Pick<SystemRule, 'action' | 'fixed' | 'reach' | 'name'>): string {
  const who =
    rule.reach === 'project'
      ? `Sessions of ${rule.name ?? 'a project that is gone'}`
      : `The session “${rule.name ?? 'that is gone'}”`;
  const may = systemReach(rule);
  return `${who} may ${rule.reach === 'project' ? may : may.replace('their folder', 'its folder')}`;
}

/** Where a request stands, for the record and for the session that asked. */
export function systemStands(
  r: Pick<SystemRequest, 'state' | 'decidedBy' | 'reach' | 'outcome' | 'say' | 'ready'>,
): string {
  switch (r.state) {
    case 'waiting':
      return r.ready ? 'Ready to open' : 'Waits for the person';
    case 'denied':
      return 'Not allowed';
    case 'lapsed':
      return 'Lapsed';
    case 'refused':
      return 'Refused';
    case 'cancelled':
      return 'Taken back';
    case 'allowed':
      if (r.outcome === 'done') return 'Done';
      if (r.outcome) return 'Not done';
      return 'Allowed';
  }
}
