// What the chat's prompt box offers as it is typed (docs/chat.md, "Writing"): a file after @, a
// slash command at the start. Plain data only: the box and its menu are in features/chat/.
import type { SkillSource, SkillSummary } from '@shared/types';
import { SDK_COMMANDS, type SlashCommand } from './slash-commands';

export interface ComposerToken {
  kind: 'command' | 'file';
  /** Where the word starts (its / or @) and ends (the caret may be inside it). */
  start: number;
  end: number;
  /** What is typed after the / or @, up to the caret. */
  query: string;
}

/** The word at the caret: a slash command at the very start, else a file after @. */
export function tokenAt(text: string, caret: number): ComposerToken | null {
  const before = text.slice(0, caret);
  const rest = /^\S*/.exec(text.slice(caret))?.[0] ?? '';
  const command = /^\/([\w:.-]*)$/.exec(before);
  if (command)
    return { kind: 'command', start: 0, end: caret + rest.length, query: command[1] ?? '' };
  // An @ that starts a word (not an address), up to the caret with no space.
  const file = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!file) return null;
  const start = file.index + (file[1]?.length ?? 0);
  return { kind: 'file', start, end: caret + rest.length, query: file[2] ?? '' };
}

/**
 * The word replaced by what was chosen, and where the caret goes: after it, and after a space when
 * it asks for one (a file, a command: what follows is new), a space already there kept.
 */
export function insertToken(
  text: string,
  token: ComposerToken,
  insert: { text: string; space: boolean },
): { text: string; caret: number } {
  const head = text.slice(0, token.start) + insert.text;
  const after = text.slice(token.end);
  if (!insert.space) return { text: head + after, caret: head.length };
  const spaced = /^\s/.test(after) ? after : ` ${after}`;
  return { text: head + spaced, caret: head.length + 1 };
}

/**
 * What to list for a file typed after @: the path (the session's folder and what is typed, or
 * the path typed from / or ~/) and the folders typed before the last part, kept in what is put in.
 */
export function fileQuery(cwd: string | null, query: string): { path: string; dir: string } | null {
  const dir = query.slice(0, query.lastIndexOf('/') + 1);
  if (query.startsWith('/') || query.startsWith('~/')) return { path: query, dir };
  if (!cwd) return null;
  return { path: `${cwd.replace(/\/+$/, '')}/${query}`, dir };
}

/** A file or folder chosen after @: a folder goes on (its /), a name with a space is quoted. */
export function fileInsert(
  dir: string,
  choice: { name: string; file: boolean },
): { text: string; space: boolean } {
  const path = `${dir}${choice.name}${choice.file ? '' : '/'}`;
  return { text: /\s/.test(path) ? `@"${path}"` : `@${path}`, space: choice.file };
}

/** A command chosen: its name and a space, for what it takes. */
export const commandInsert = (command: SlashCommand): { text: string; space: boolean } => ({
  text: `/${command.name}`,
  space: true,
});

/** The word a menu is worked out for: its kind and what is typed after the / or @. */
export const menuFor = (token: ComposerToken): string => `${token.kind}:${token.query}`;

/**
 * The entry highlighted when nothing was chosen with the arrows for the word as it is: the entry
 * named exactly as typed (a command, or a file's or folder's name after the last /; case aside),
 * else the first.
 */
export function defaultActive(names: readonly string[], typed: string | null): number {
  if (typed === null || typed === '') return 0;
  const whole = names.findIndex((n) => n.toLowerCase() === typed.toLowerCase());
  return Math.max(whole, 0);
}

/**
 * What Enter or Tab takes from the open menu (docs/chat.md, "Writing"): never an entry worked out
 * for other text than the box holds now.
 * - The menu is still being read for the word as it is now, or was worked out for an older one:
 *   `wait`, and the key acts once the menu for this word is known.
 * - Nothing to offer: null (Enter sends what is typed, Tab moves on).
 * - Enter with a whole name typed (a command, a file or folder): that entry, unless the person
 *   moved the highlight with the arrows since the last key typed; then the entry moved to. A
 *   highlight never moved by hand never beats the typed text.
 * - Otherwise the highlighted entry.
 */
export function menuPick(p: {
  key: 'Enter' | 'Tab';
  /** The word at the caret now (`menuFor`). */
  now: string;
  /** The menu as drawn: the word it was worked out for, its entries' names (null while read). */
  menu: { for: string; names: readonly string[] | null };
  active: number;
  /** What is typed: after the / for commands, after the last / of the path for files. */
  typed: string | null;
  /** The arrows moved the highlight since the last key typed. */
  moved: boolean;
}): { take: number } | 'wait' | null {
  const { names } = p.menu;
  if (p.menu.for !== p.now || names === null) return 'wait';
  if (names.length === 0) return null;
  if (p.key === 'Enter' && p.typed && !p.moved) {
    const whole = names.findIndex((n) => n.toLowerCase() === p.typed?.toLowerCase());
    if (whole >= 0) return { take: whole };
  }
  return { take: Math.min(Math.max(p.active, 0), names.length - 1) };
}

/** Descriptions are searched from this many characters typed; fewer find names only. */
const IN_DESCRIPTIONS = 3;

/** The commands for what is typed: names that start with it, then names and descriptions holding it. */
export function filterCommands(list: readonly SlashCommand[], query: string): SlashCommand[] {
  const q = query.toLowerCase();
  if (!q) return [...list];
  const starts: SlashCommand[] = [];
  const holds: SlashCommand[] = [];
  for (const command of list) {
    const name = command.name.toLowerCase();
    if (name.startsWith(q)) starts.push(command);
    else if (
      name.includes(q) ||
      (q.length >= IN_DESCRIPTIONS && command.description.toLowerCase().includes(q))
    )
      holds.push(command);
  }
  return [...starts, ...holds];
}

/**
 * Everything the / menu reaches for what is typed, none cut: the session's skills first, then
 * Claude Code's own commands, each group ranked as `filterCommands` ranks. Skills first: a
 * command of Claude Code's is typed from memory, while / alone is how a person looks for one of
 * the session's skills.
 */
export function menuCommands(
  list: readonly SlashCommand[],
  query: string,
  builtIn: ReadonlySet<string>,
): SlashCommand[] {
  const found = filterCommands(list, query);
  return [
    ...found.filter((c) => !builtIn.has(c.name)),
    ...found.filter((c) => builtIn.has(c.name)),
  ];
}

const within = (folder: string | null, root: string) =>
  folder !== null && (folder === root || folder.startsWith(`${root.replace(/\/+$/, '')}/`));

/**
 * The / menu for a session: Claude Code's own commands, then the skills that load in its folder
 * (managed, personal, the account's, plugins', and its project's: the folder is in one of the
 * project's checkouts), those on and meant for the menu, not losing to another of their name. One
 * named as a built-in gives way to it.
 */
export function sessionCommands(
  skills: readonly SkillSummary[],
  sources: readonly SkillSource[],
  cwd: string | null,
  builtIn: readonly SlashCommand[],
): SlashCommand[] {
  const bySource = new Map(sources.map((s) => [s.key, s]));
  const names = new Set(builtIn.map((c) => c.name));
  const out: SlashCommand[] = [...builtIn];
  for (const skill of skills) {
    const source = bySource.get(skill.source);
    if (!source || skill.off || skill.user === false) continue;
    if (skill.problems.some((p) => p.kind === 'duplicate' && p.wins === false)) continue;
    if (
      source.kind === 'project' &&
      ![source.path, ...(source.checkouts ?? [])].some((root) => within(cwd, root))
    )
      continue;
    if (names.has(skill.invocation)) continue;
    names.add(skill.invocation);
    out.push({ name: skill.invocation, description: skill.description ?? skill.fallback ?? '' });
  }
  return out;
}

/**
 * The / menu for a session through the Agent SDK: the commands it said it has (`own`, without the
 * ones that need a terminal: the server leaves those out), else the few every one takes. `known`
 * gives each its description and what it takes; a name in none of it shows alone. None opens a
 * screen: there is no terminal for one.
 */
export function sdkCommands(
  own: readonly string[],
  known: readonly SlashCommand[],
): SlashCommand[] {
  const byName = new Map(known.map((c) => [c.name, c]));
  return [...new Set(own.length > 0 ? own : SDK_COMMANDS)].map((name) => {
    const { description = '', hint } = byName.get(name) ?? {};
    return { name, description, ...(hint ? { hint } : {}) };
  });
}
