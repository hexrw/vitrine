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
  if (action === 'run') return 'Run a saved action';
  return place === 'editor' ? 'Open a file in the editor' : 'Show a file in the file manager';
}

/** What a request for a saved action holds as its target: the name it had, and each input's value. */
export interface AskedRun {
  name: string;
  values: [name: string, value: string][];
}
export function askedRun(target: string): AskedRun | null {
  try {
    const { name, values } = JSON.parse(target);
    return typeof name === 'string' && Array.isArray(values) ? { name, values } : null;
  } catch {
    // A request that was refused holds what was typed.
    return null;
  }
}

/** `Say hello (to: "World", loud: "yes")`: every value whole, a line end in one shown as `\n`. */
function runWords(target: string): string {
  const run = askedRun(target);
  if (!run) return target;
  const values = run.values.map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
  return values.length > 0 ? `${run.name} (${values.join(', ')})` : run.name;
}

/**
 * With what, whole: the address, the folder, the file's path from the session's folder, or the saved
 * action with its values.
 */
export const systemTarget = ({
  action,
  target,
  folder,
}: Pick<SystemRequest, 'action' | 'target' | 'folder'>): string =>
  action === 'open-folder' ? folder : action === 'run' ? runWords(target) : target;

const FIXED: Readonly<Record<Exclude<SystemAction, 'run'>, (fixed: string) => string>> = {
  'open-url': (host) => `open addresses on ${host}`,
  'open-folder': (place) => `open their folder ${IN[place as SystemPlace] ?? place}`,
  'show-file': (place) =>
    place === 'editor'
      ? 'open files of their folder in the editor'
      : 'show files of their folder in the file manager',
};

/**
 * A saved action is allowed with whatever a session gives it, which this says; and only as it is
 * written now.
 */
const runReach = (name: string | null | undefined): string =>
  name ? `run “${name}”, with any input` : 'run a saved action that is gone or was changed';

/** What remembering a request would allow from then on: "open addresses on localhost:5173". */
export const systemReach = ({
  action,
  fixed,
  target,
}: Pick<SystemRequest, 'action' | 'fixed' | 'target'>): string =>
  action === 'run' ? runReach(askedRun(target)?.name) : FIXED[action](fixed);

/** A line of the allow list: "Sessions of Shop may open addresses on localhost:5173". */
export function ruleWords(
  rule: Pick<SystemRule, 'action' | 'fixed' | 'reach' | 'name' | 'runs'>,
): string {
  const who =
    rule.reach === 'project'
      ? `Sessions of ${rule.name ?? 'a project that is gone'}`
      : `The session “${rule.name ?? 'that is gone'}”`;
  const may = rule.action === 'run' ? runReach(rule.runs) : FIXED[rule.action](rule.fixed);
  return `${who} may ${rule.reach === 'project' ? may : may.replace('their folder', 'its folder')}`;
}

/** Where a request stands, for the record and for the session that asked. */
export function systemStands(
  r: Pick<SystemRequest, 'state' | 'decidedBy' | 'reach' | 'outcome' | 'say' | 'ready'> & {
    action?: SystemAction;
  },
): string {
  switch (r.state) {
    case 'waiting':
      return r.ready
        ? r.action === 'run'
          ? 'Ready to run'
          : 'Ready to open'
        : 'Waits for the person';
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
