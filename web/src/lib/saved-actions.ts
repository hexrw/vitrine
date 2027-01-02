// The owner's saved actions (docs/desktop.md, "Saved actions"), as plain data for Settings: a new or
// an example's draft, what of it can be tried and saved, and a run's end in a line.
import { SAVED_ARG_TYPES, SAVED_KINDS, SAVED_STARTERS } from '@shared/saved-actions';
import type {
  SavedAction,
  SavedActionsResponse,
  SavedArg,
  SavedArgType,
  SavedDraft,
  SavedKind,
  SavedRun,
} from '@shared/types';
import { SAVED_ACTIONS } from './glossary-saved';

export const ARGS_MAX = 3;
export const ARG_TYPES = Object.keys(SAVED_ARG_TYPES) as SavedArgType[];

export const emptyDraft = (kinds: readonly SavedKind[]): SavedDraft => ({
  name: '',
  kind: kinds[0] ?? 'command',
  about: '',
  text: '',
  args: [],
  sessions: false,
  whileAway: false,
});

/** An action, or an example, as the editor has it: a copy, without what is not written there. */
export const draftOf = ({
  name,
  kind,
  about,
  text,
  args,
  sessions,
  whileAway,
}: SavedDraft): SavedDraft => ({
  name,
  kind,
  about,
  text,
  args: args.map((arg) => ({ ...arg })),
  sessions,
  whileAway,
});

/** The examples that run on this computer and are not on the list by their name. */
export const startersFor = (
  kinds: readonly SavedKind[],
  actions: readonly Pick<SavedAction, 'name'>[],
): SavedDraft[] =>
  SAVED_STARTERS.filter(
    ({ kind, name }) => kinds.includes(kind) && !actions.some((action) => action.name === name),
  ).map(draftOf);

/** The kinds to choose from: those of this computer, and the one a saved action has already. */
export const kindChoices = (kinds: readonly SavedKind[], now: SavedKind): SavedKind[] =>
  (Object.keys(SAVED_KINDS) as SavedKind[]).filter((kind) => kinds.includes(kind) || kind === now);

/** One more input, with a name no other has. */
export function moreArgs(args: readonly SavedArg[]): SavedArg[] {
  const names = ['input', 'input2', 'input3', 'input4'];
  const name = names.find((one) => !args.some((arg) => arg.name === one)) ?? 'input';
  return [...args, { name, type: 'text' }];
}

/** How many the palette lists with nothing typed. */
const LISTED = 5;

/** Those the palette lists: of the kinds that run here, by the words of their name and their line. */
export function listed(
  { actions, kinds }: Pick<SavedActionsResponse, 'actions' | 'kinds'>,
  query: string,
): SavedAction[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const here = actions.filter(
    ({ kind, name, about }) =>
      kinds.includes(kind) &&
      words.every((word) => `${name} ${about}`.toLowerCase().includes(word)),
  );
  return words.length > 0 ? here : here.slice(0, LISTED);
}

/** The values typed for these inputs, without what was typed for one that is gone. */
export const valuesFor = (
  args: readonly SavedArg[],
  typed: Readonly<Record<string, string>>,
): Record<string, string> =>
  Object.fromEntries(args.flatMap(({ name }) => (typed[name] ? [[name, typed[name]]] : [])));

/** "Done", "Failed: Safari is not open.": how the last run of one ended. */
export function lastLine(
  action: Pick<SavedAction, 'lastRun'>,
  ago: (at: number) => string,
): string {
  const { lastRun } = action;
  if (!lastRun) return SAVED_ACTIONS.never;
  const how = lastRun.outcome === 'done' ? SAVED_ACTIONS.ran : SAVED_ACTIONS.failed;
  return `${how(ago(lastRun.at))}${lastRun.say ? `: ${lastRun.say}` : ''}`;
}

/** What a run that is over came to: its answer, or why it failed. */
export function endOf(run: SavedRun): { ok: boolean; text: string } | null {
  if (!run.outcome) return null;
  return run.outcome === 'done'
    ? { ok: true, text: run.output || SAVED_ACTIONS.silent }
    : { ok: false, text: run.say || SAVED_ACTIONS.noReason };
}
