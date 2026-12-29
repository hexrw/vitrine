// A session's request to the desktop app in words, the same on a page, in the menu bar, on a
// notification and in a terminal (docs/desktop.md, "What a session may ask for"). What the session
// wrote itself is only ever its `why`.
import type { SavedDraft, SystemAction, SystemPlace, SystemRequest, SystemRule } from './types.ts';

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
  if (action === 'propose') return 'Save an action it wrote';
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

/** What a proposal holds as its target: the action as it would be saved. */
export type AskedProposal = Pick<SavedDraft, 'name' | 'kind' | 'text' | 'args'>;
export function askedProposal(target: string): AskedProposal | null {
  try {
    const { name, kind, text, args } = JSON.parse(target);
    return typeof name === 'string' && typeof text === 'string' && Array.isArray(args)
      ? { name, kind, text, args }
      : null;
  } catch {
    // One that was refused holds the name alone.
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
 * action with its values. Of a proposal the name alone: its text is only ever shown whole, on a page.
 */
export const systemTarget = ({
  action,
  target,
  folder,
}: Pick<SystemRequest, 'action' | 'target' | 'folder'>): string => {
  if (action === 'open-folder') return folder;
  if (action === 'run') return runWords(target);
  return action === 'propose' ? (askedProposal(target)?.name ?? target) : target;
};

/** What a rule for a folder or its files fixes: `terminal:/srv/shop`, the place and the folder. */
function placed(fixed: string): { where: string; folder: string; editor: boolean } {
  const at = fixed.indexOf(':');
  const place = fixed.slice(0, at) as SystemPlace;
  return { where: IN[place] ?? place, folder: fixed.slice(at + 1), editor: place === 'editor' };
}

const FIXED: Readonly<Record<Exclude<SystemAction, 'run'>, (fixed: string) => string>> = {
  // No rule is ever made for it.
  propose: () => 'propose an action',
  'open-url': (host) => `open addresses on ${host}`,
  'open-folder': (fixed) => {
    const { folder, where } = placed(fixed);
    return `open the folder ${folder} ${where}`;
  },
  'show-file': (fixed) => {
    const { folder, where, editor } = placed(fixed);
    return `${editor ? 'open' : 'show'} files of ${folder} ${where}`;
  },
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
  return `${who} may ${may}`;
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
      return r.action === 'propose' ? 'Dismissed' : 'Not allowed';
    case 'lapsed':
      return 'Lapsed';
    case 'refused':
      return 'Refused';
    case 'cancelled':
      return 'Taken back';
    case 'allowed':
      if (r.outcome === 'done') return r.action === 'propose' ? 'Saved' : 'Done';
      if (r.outcome) return 'Not done';
      return 'Allowed';
  }
}
