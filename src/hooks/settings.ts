// Vitrine's hooks in Claude Code's settings.json. Each one is a command hook
// that runs `<vitrine> hook <event>`; that command text is the marker, so a
// second install changes nothing and an uninstall removes exactly these
// entries. The heavy slot's hooks (SLOT_HOOKS) go in only while "Coordinate
// heavy commands" is on; an install with it off takes them out. With the hooks
// go the allow rules (ALLOW_RULES), so a session runs those commands without a
// permission prompt in any mode; uninstall removes exactly those strings. The
// file is edited in place: formatting, comments, key order and every other
// hook and rule stay as they were. The write goes through a temp file and a
// rename, and the first change keeps a copy (backupPath), which uninstalling
// through `vitrine hooks uninstall` removes.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  applyEdits,
  type FormattingOptions,
  findNodeAtLocation,
  type JSONPath,
  modify,
  type Node,
  type ParseError,
  parse,
  parseTree,
  printParseErrorCode,
} from 'jsonc-parser';
import { SHELL_TOOLS } from '../shared/shell-line.ts';
import { replaceFile } from './instructions.ts';

export interface HookSpec {
  event: string;
  /** Tool or source filter; null for none. */
  matcher: string | null;
  /** The argument of `vitrine hook`. */
  arg: HookArg;
  /** More commands of the same event, each for an answer of its own beside the first. */
  also?: readonly HookArg[];
}

export type HookArg =
  | 'session-start'
  | 'long-start'
  | 'instructions'
  | 'subagent-start'
  | 'prompt'
  | 'post-tool'
  | 'post-tool-failure'
  | 'permission-denied'
  | 'pre-compact'
  | 'stop'
  | 'pre-tool'
  | 'session-end';

/** The hooks Vitrine installs. */
export const HOOKS: readonly HookSpec[] = [
  // long-start: a long-living session's charter and playbook (src/hooks/long.ts); instructions: what
  // Vitrine tells every session (src/hooks/instructions-note.ts). Each in an answer of its own,
  // since Claude Code passes at most 10,000 characters of each hook's on whole.
  {
    event: 'SessionStart',
    matcher: null,
    arg: 'session-start',
    also: ['long-start', 'instructions'],
  },
  // Two sentences for a subagent, which starts with a context of its own.
  { event: 'SubagentStart', matcher: null, arg: 'subagent-start' },
  { event: 'UserPromptSubmit', matcher: null, arg: 'prompt' },
  {
    event: 'PostToolUse',
    matcher: 'Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__.*',
    arg: 'post-tool',
  },
  // Improvements: the same command failing three times (src/hooks/improve.ts).
  { event: 'PostToolUseFailure', matcher: 'Bash', arg: 'post-tool-failure' },
  // What auto mode's own check refused a session, and why (src/hooks/blocked.ts): of any tool.
  { event: 'PermissionDenied', matcher: null, arg: 'permission-denied' },
  // Before Claude Code compacts a long-living session by itself: what its summary must keep
  // (beforeCompact in src/hooks/long.ts). Not before a /compact somebody asked for.
  { event: 'PreCompact', matcher: 'auto', arg: 'pre-compact' },
  // Self-compaction: the end of a turn, after a reminder that went unanswered (docs/compaction.md).
  { event: 'Stop', matcher: null, arg: 'stop' },
];

/**
 * The heavy slot's hooks (src/core/slot.ts), installed while it is on. The never-run list
 * (src/shared/never-run.ts) is looked at by the same PreToolUse on the tools that run a command,
 * Bash and Monitor, which is installed while either is on: one process before a command, whichever
 * asks.
 */
export const SLOT_HOOKS: readonly HookSpec[] = [
  { event: 'PreToolUse', matcher: [...SHELL_TOOLS].join('|'), arg: 'pre-tool' },
  { event: 'SessionEnd', matcher: null, arg: 'session-end' },
];

/** PreToolUse also sees Claude Code's own question tool, refused while questionToolOnly is on. */
export const ASK_TOOL = 'AskUserQuestion';

/**
 * The hooks an install writes: always HOOKS; the heavy slot's while it is on; PreToolUse on the shell
 * tools too while the never-run list has a line (`never`) or a session is long-living (`guard`,
 * src/hooks/long-guard.ts), and on AskUserQuestion while the question tool is on (`ask`), all in one
 * group.
 */
export function hookSpecs({
  slot = false,
  ask = false,
  never = false,
  guard = false,
} = {}): HookSpec[] {
  const shell = slot || never || guard;
  const matcher = [...(shell ? SHELL_TOOLS : []), ...(ask ? [ASK_TOOL] : [])].join('|');
  return [
    ...HOOKS,
    ...(matcher ? [{ event: 'PreToolUse', matcher, arg: 'pre-tool' as const }] : []),
    ...(slot ? SLOT_HOOKS.filter((s) => s.event !== 'PreToolUse') : []),
  ];
}

/** Whether Vitrine's PreToolUse hook sees a tool (Bash for the heavy slot and the never-run list) in these settings. */
export function preToolSees(text: string, tool: string): boolean {
  if (text.trim() === '') return false;
  const groups = eventGroups(read(text), 'PreToolUse') ?? [];
  return ours(groups).some(([g]) => {
    const group = groups[g];
    return (
      isObject(group) &&
      typeof group.matcher === 'string' &&
      group.matcher.split('|').includes(tool)
    );
  });
}

/** Whether the heavy slot's hooks are in these settings: SessionEnd is the slot's alone. */
export const slotHooked = (text: string): boolean =>
  preToolSees(text, 'Bash') && installedHooks(text).includes('SessionEnd');

/** Whether Vitrine's PreToolUse hook sees AskUserQuestion (the question tool's refusal). */
export const askHooked = (text: string): boolean => preToolSees(text, ASK_TOOL);

/**
 * The vault's rules: installed only while the `vault` setting is on (docs/vault.md). One per
 * subcommand that starts nothing: a rule matches whatever follows it, so one for all of
 * `vitrine vault` also let `vitrine vault run -- <any command>` run with no prompt. `run` has no
 * rule: Claude Code asks for it as for any command.
 */
export const VAULT_RULES: readonly string[] = ['code', 'find', 'list', 'get', 'add'].map(
  (sub) => `Bash(vitrine vault ${sub} *)`,
);

/**
 * Rules an earlier Vitrine wrote and none writes now: an install and a switch of a setting that
 * has a rule (ruleEdit) take them out, and so does an uninstall.
 */
export const RETIRED_RULES: readonly string[] = ['Bash(vitrine vault *)'];

/**
 * Rules Vitrine adds to `permissions.allow`: `vitrine compact` carries the handoff and schedules
 * the compaction, `vitrine wake` sets a wake-up (it runs no command of the session's: a check
 * command is `vitrine wake-check`, which has no rule), `vitrine session sleep` and
 * `vitrine session archive --why` end the session that runs them once its turn has ended (never
 * another one: neither form takes one), `vitrine remind` sets a reminder for the owner,
 * `vitrine routine` proposes a routine (it runs nothing until the owner accepts it on the Routines
 * page; inside a session the command only lists, shows and proposes, and says what came of the
 * session's own run), `vitrine suggest` files
 * an improvement, `vitrine vault` finds, reads or stores a login the owner keeps in the vault
 * (each use recorded; not `vault run`: VAULT_RULES), `vitrine mail` reads a code, a link or a mail
 * from a mailbox the owner added (read-only, each read recorded), `vitrine access` looks for
 * what a session lacks before it says so, `vitrine presence` says whether the person is at the
 * computer (it reads, and takes nothing but --word and --json), `vitrine blocked` says what it
 * cannot go on without, `vitrine lesson` keeps a long-living session's notes, `vitrine next` its list of steps, `vitrine charter propose` asks its owner for a
 * change of its charter, and `vitrine team` reads who is in its team and says how its own work goes: things a session must be able to do by itself (Claude Code asks before any unlisted command in Manual and accept-edits mode). The
 * question tool's rule is here for the same reason:
 * a session's question for the owner must not wait behind a permission prompt first. A rule
 * matches any arguments, so before one goes in here: can they make the command run another one,
 * read or write a file of the caller's choosing, or act on another session? Every rule an install
 * may write; the vault's only while the vault is on, the mailboxes' only while reading them is on
 * (allowRules).
 */
export const ALLOW_RULES: readonly string[] = [
  'Bash(vitrine compact *)',
  'Bash(vitrine wake *)',
  // A session ending itself, and only itself (src/cli/self-control.ts): sleep takes no id, and
  // --why is refused with another session's. None for archive with ids, nor for session stop.
  'Bash(vitrine session sleep *)',
  'Bash(vitrine session archive --why *)',
  'Bash(vitrine remind *)',
  'Bash(vitrine routine *)',
  'mcp__vitrine__ask_owner',
  'Bash(vitrine suggest *)',
  ...VAULT_RULES,
  'Bash(vitrine access *)',
  'Bash(vitrine presence *)',
  // A long-living session's notes about its own work, and a change of its charter that waits for the
  // owner (src/cli/long.ts). Both write this session's memory alone; `lesson import` reads a file of
  // its own folder only. None for the rest of `vitrine charter`, nor for `session memory export`,
  // which writes a file where it is told to.
  'Bash(vitrine lesson *)',
  // What it cannot go on without (src/cli/blocked.ts): records and clears its own, never another
  // session's nor one Vitrine recorded, and reads its own list. It allows it nothing.
  'Bash(vitrine blocked *)',
  // What it has left to do: its own list, which allows it nothing (src/cli/next.ts).
  'Bash(vitrine next *)',
  'Bash(vitrine charter propose *)',
  // Its team in one read, and this session's own word on its own work (src/cli/team.ts): of these only
  // `blocked` and `done` reach another session, its own team's lead, as a report that is said to be no
  // word of the owner's. None for `vitrine team *`: new, add, lead, goal and dissolve change
  // whom the owner sees together, so Claude Code asks as for any command.
  'Bash(vitrine team)',
  'Bash(vitrine team list *)',
  'Bash(vitrine team on *)',
  'Bash(vitrine team blocked *)',
  'Bash(vitrine team done *)',
  // It asks the person, who decides on a page (docs/desktop.md): the command itself opens nothing.
  'Bash(vitrine system *)',
  'Bash(vitrine mail *)',
  'mcp__vitrine__app_read_*',
];

/** The mailboxes' rule: installed only while the `mailboxes` setting is on (docs/mail.md). */
export const MAIL_RULE = 'Bash(vitrine mail *)';

/**
 * The relayed reading tools' rule (docs/composio.md, "Tools in Claude Code"): the tools of
 * Composio's apps that Composio marks read-only, which Vitrine names `app_read_<SLUG>`, run without
 * a prompt; `app_write_…` tools keep Claude Code's ordinary prompt. Claude Code's permissions page:
 * "Allow rules accept tool-name globs only after a literal `mcp__<server>__` prefix … and
 * `mcp__github__get_*` matches its `get_` tools." Installed only while `composio` is on.
 */
export const COMPOSIO_RULE = 'mcp__vitrine__app_read_*';

/**
 * The allow rules an install writes: every one, the vault's only while the vault is on, the
 * mailboxes' only while reading them is on, the relayed reading tools' only while Composio is on.
 */
export function allowRules({ vault = false, mail = false, composio = false } = {}): string[] {
  return ALLOW_RULES.filter(
    (rule) =>
      (vault || !VAULT_RULES.includes(rule)) &&
      (mail || rule !== MAIL_RULE) &&
      (composio || rule !== COMPOSIO_RULE),
  );
}

const TIMEOUT = 10;

/** True for a command Vitrine installed: `<path>/vitrine hook <event>`. */
export const isVitrineCommand = (command: unknown): boolean =>
  typeof command === 'string' &&
  /(^|[/\s'"])vitrine['"]? hook (session-start|long-start|instructions|subagent-start|prompt|post-tool-failure|post-tool|permission-denied|pre-compact|stop|pre-tool|session-end)\b/.test(
    command,
  );

const quote = (text: string) =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'"'"'`)}'`;

/** The command line of one hook. `|| true` keeps a missing binary from ever failing a session. */
export const hookCommand = (bin: string, arg: string) => `${quote(bin)} hook ${arg} || true`;

interface Handler {
  type: 'command';
  command: string;
  timeout: number;
}

interface Group {
  matcher?: string;
  hooks: Handler[];
}

/** Every command of an event, in the order they are written. */
export const argsOf = (spec: HookSpec): HookArg[] => [spec.arg, ...(spec.also ?? [])];

function desiredGroup(spec: HookSpec, bin: string): Group {
  const hooks = argsOf(spec).map(
    (arg): Handler => ({ type: 'command', command: hookCommand(bin, arg), timeout: TIMEOUT }),
  );
  return spec.matcher === null ? { hooks } : { matcher: spec.matcher, hooks };
}

export class SettingsError extends Error {}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function read(text: string): Json {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const first = errors[0];
    const where = first ? ` at character ${first.offset}` : '';
    throw new SettingsError(
      `not valid JSON (${first ? printParseErrorCode(first.error) : 'error'}${where}); left as it is`,
    );
  }
  if (!isObject(value)) throw new SettingsError('not a JSON object; left as it is');
  return value;
}

/**
 * The indentation and line ends the file already uses, for what is inserted;
 * undefined for a file written on one line, which stays on one line.
 */
export function formatOf(text: string): FormattingOptions | undefined {
  const body = text.trim();
  if (body.length > 2 && !body.includes('\n')) return undefined;
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';
  return {
    insertSpaces: !indent.includes('\t'),
    tabSize: indent.includes('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
}

/** Where Vitrine's handlers are: [group index, handler index], last first (safe to delete in order). */
function ours(groups: unknown[]): [number, number][] {
  const found: [number, number][] = [];
  groups.forEach((group, g) => {
    if (!isObject(group) || !Array.isArray(group.hooks)) return;
    group.hooks.forEach((handler, h) => {
      if (isObject(handler) && isVitrineCommand(handler.command)) found.push([g, h]);
    });
  });
  return found.reverse();
}

function eventGroups(root: Json, event: string): unknown[] | null {
  const hooks = root.hooks;
  if (hooks === undefined) return null;
  if (!isObject(hooks)) throw new SettingsError('"hooks" is not an object; left as it is');
  const groups = hooks[event];
  if (groups === undefined) return null;
  if (!Array.isArray(groups))
    throw new SettingsError(`"hooks.${event}" is not a list; left as it is`);
  return groups;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function nodeAt(text: string, path: JSONPath): Node | undefined {
  const tree = parseTree(text, [], { allowTrailingComma: true });
  return tree ? findNodeAtLocation(tree, path) : undefined;
}

/**
 * Removes a property or array item and the comma and white space that came
 * with it, and nothing else: the exact reverse of insertAt. The rest of the
 * file keeps its formatting.
 */
export function removeAt(text: string, path: JSONPath): string {
  const value = nodeAt(text, path);
  if (!value) return text;
  const node = value.parent?.type === 'property' ? value.parent : value;
  const siblings = node.parent?.children ?? [];
  const at = siblings.indexOf(node);
  const before = siblings[at - 1];
  const after = siblings[at + 1];
  const container = node.parent;
  if (!container || at < 0) return text;
  let [start, end] = [node.offset, node.offset + node.length];
  if (before) start = before.offset + before.length;
  else if (after) end = after.offset;
  else [start, end] = [container.offset + 1, container.offset + container.length - 1];
  return text.slice(0, start) + text.slice(end);
}

/**
 * Adds a property (`key`) or an array item (`key` null) at the end of the
 * object or array at `path`, on its own line with the indentation of the item
 * before it. Into an empty container, a one-line container or a file written
 * on one line, jsonc-parser places it: formatted in an empty container, inline
 * otherwise.
 */
export function insertAt(
  text: string,
  path: JSONPath,
  key: string | null,
  value: unknown,
  format: FormattingOptions | undefined,
): string {
  const container = nodeAt(text, path);
  const last = container?.children?.at(-1);
  if (container && last && format) {
    const lineStart = text.lastIndexOf('\n', last.offset - 1) + 1;
    const indent = text.slice(lineStart, last.offset);
    if (/^[ \t]*$/.test(indent)) {
      const eol = format.eol ?? '\n';
      const unit = format.insertSpaces === false ? '\t' : ' '.repeat(format.tabSize ?? 2);
      const body = JSON.stringify(value, null, unit)
        .split('\n')
        .join(eol + indent);
      const member = key === null ? body : `${JSON.stringify(key)}: ${body}`;
      const end = last.offset + last.length;
      return `${text.slice(0, end)},${eol}${indent}${member}${text.slice(end)}`;
    }
  }
  const target = key === null ? [...path, container?.children?.length ?? 0] : [...path, key];
  return applyEdits(
    text,
    modify(text, target, value, {
      formattingOptions: last ? undefined : format,
      isArrayInsertion: key === null,
    }),
  );
}

/** Removes Vitrine's handlers of one event, and the groups and event they leave empty. */
function removeEvent(text: string, event: string): string {
  let out = text;
  const groups = eventGroups(read(out), event) ?? [];
  const found = ours(groups);
  if (found.length === 0) return out;
  const emptied = new Set<number>();
  for (const [g, h] of found) {
    const group = groups[g];
    const handlers = isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
    const left = handlers.filter(
      (handler) => !(isObject(handler) && isVitrineCommand(handler.command)),
    );
    if (left.length === 0) emptied.add(g);
    else out = removeAt(out, ['hooks', event, g, 'hooks', h]);
  }
  for (const g of [...emptied].sort((a, b) => b - a)) out = removeAt(out, ['hooks', event, g]);
  const after = eventGroups(read(out), event);
  if (after && after.length === 0) out = removeAt(out, ['hooks', event]);
  return out;
}

/** `permissions.allow` as written; null when absent. Refuses shapes Claude Code does not read. */
function allowList(root: Json): unknown[] | null {
  const permissions = root.permissions;
  if (permissions === undefined) return null;
  if (!isObject(permissions)) {
    throw new SettingsError('"permissions" is not an object; left as it is');
  }
  const allow = permissions.allow;
  if (allow === undefined) return null;
  if (!Array.isArray(allow)) {
    throw new SettingsError('"permissions.allow" is not a list; left as it is');
  }
  return allow;
}

/** Adds the allow rules that are missing, at the end of the list. */
function addRules(
  text: string,
  format: FormattingOptions | undefined,
  rules: readonly string[],
): string {
  let out = text;
  for (const rule of rules) {
    const root = read(out);
    const allow = allowList(root);
    if (allow?.includes(rule)) continue;
    if (root.permissions === undefined) {
      out = insertAt(out, [], 'permissions', { allow: [rule] }, format);
    } else if (allow === null) {
      out = insertAt(out, ['permissions'], 'allow', [rule], format);
    } else out = insertAt(out, ['permissions', 'allow'], null, rule, format);
  }
  return out;
}

/** Removes the allow rules given (Vitrine's), and the list and object they leave empty. */
function removeRules(text: string, rules: readonly string[]): string {
  let out = text;
  for (const rule of rules) {
    for (;;) {
      const at = allowList(read(out))?.indexOf(rule) ?? -1;
      if (at < 0) break;
      out = removeAt(out, ['permissions', 'allow', at]);
    }
  }
  if (out === text) return out;
  if (allowList(read(out))?.length === 0) out = removeAt(out, ['permissions', 'allow']);
  const permissions = read(out).permissions;
  if (isObject(permissions) && Object.keys(permissions).length === 0) {
    out = removeAt(out, ['permissions']);
  }
  return out;
}

/**
 * settings.json text with Vitrine's hooks in it; the same text when they already are. `slot`:
 * the heavy slot's hooks too; without it they are taken out. `ask`: PreToolUse sees
 * AskUserQuestion, and with `never` (the never-run list) or `guard` (long-living sessions) the shell tools too (hookSpecs). Vitrine's allow rules go in too; `vault`: the vault's with them,
 * without it it is taken out; `mail`: the mailboxes' the same; `composio`: the relayed reading
 * tools' the same (allowRules). The rules an earlier Vitrine wrote go (RETIRED_RULES).
 */
export function installHooks(
  text: string,
  bin: string,
  {
    slot = false,
    ask = false,
    never = false,
    guard = false,
    vault = false,
    mail = false,
    composio = false,
  } = {},
): string {
  let out = text.trim() === '' ? '{}\n' : text;
  read(out);
  const format = formatOf(out);
  const specs = hookSpecs({ slot, ask, never, guard });
  for (const spec of SLOT_HOOKS) {
    if (!specs.some((s) => s.event === spec.event)) out = removeEvent(out, spec.event);
  }
  for (const spec of specs) {
    const want = desiredGroup(spec, bin);
    const groups = eventGroups(read(out), spec.event) ?? [];
    const found = ours(groups);
    const [at, more] = [...new Set(found.map(([group]) => group))];
    const only = at !== undefined && more === undefined ? groups[at] : undefined;
    if (only !== undefined && same(only, want)) continue;
    out = placeGroup(out, spec.event, want, format);
  }
  out = addRules(out, format, allowRules({ vault, mail, composio }));
  return removeRules(out, [
    ...RETIRED_RULES,
    ...(vault ? [] : VAULT_RULES),
    ...(mail ? [] : [MAIL_RULE]),
    ...(composio ? [] : [COMPOSIO_RULE]),
  ]);
}

/** Vitrine's group of an event put in place of the one before it. */
function placeGroup(
  text: string,
  event: string,
  want: Group,
  format: FormattingOptions | undefined,
): string {
  const out = removeEvent(text, event);
  const root = read(out);
  if (root.hooks === undefined) return insertAt(out, [], 'hooks', { [event]: [want] }, format);
  if (eventGroups(root, event) === null) {
    return insertAt(out, ['hooks'], event, [want], format);
  }
  return insertAt(out, ['hooks', event], null, want, format);
}

/**
 * The edit the first long-living session makes in settings.json: PreToolUse sees the shell tools, so
 * that the guard is asked (src/hooks/long-guard.ts). It runs the command the other hooks run. Only
 * where Vitrine's hooks are installed; the same text when it sees Bash already.
 */
export function guardEdit(text: string): string {
  if (preToolSees(text, 'Bash')) return text;
  const stop = eventGroups(text.trim() === '' ? {} : read(text), 'Stop') ?? [];
  const command = ours(stop).map(([g, h]) => {
    const group = stop[g];
    const handler = isObject(group) && Array.isArray(group.hooks) ? group.hooks[h] : null;
    return isObject(handler) ? String(handler.command) : '';
  })[0];
  if (!command?.includes(' hook stop ')) return text;
  const [spec] = hookSpecs({ guard: true, ask: preToolSees(text, ASK_TOOL) }).filter(
    (s) => s.event === 'PreToolUse',
  );
  const want: Group = {
    matcher: spec?.matcher ?? 'Bash',
    hooks: [
      {
        type: 'command',
        command: command.replace(' hook stop ', ' hook pre-tool '),
        timeout: TIMEOUT,
      },
    ],
  };
  return placeGroup(text, 'PreToolUse', want, formatOf(text));
}

/**
 * The edit a switch of a setting makes in settings.json: its rules (VAULT_RULES for `vault`,
 * MAIL_RULE for `mailboxes`) in while it is on, out while it is off, and those an earlier Vitrine
 * wrote out either way (RETIRED_RULES). Only where Vitrine's hooks are installed: a file the
 * install left alone (--no-hooks) stays as it is.
 */
export function ruleEdit(rules: readonly string[], on: boolean): (text: string) => string {
  return (text) => {
    if (installedHooks(text).length === 0) return text;
    const out = on ? addRules(text, formatOf(text), rules) : text;
    return removeRules(out, on ? RETIRED_RULES : [...RETIRED_RULES, ...rules]);
  };
}

/** The edit a switch of the vault setting makes in settings.json (ruleEdit with VAULT_RULES). */
export const vaultRuleEdit = (on: boolean): ((text: string) => string) => ruleEdit(VAULT_RULES, on);

/** settings.json text without Vitrine's hooks and rules; the same text when there were none. */
export function uninstallHooks(text: string): string {
  if (text.trim() === '') return text;
  const hooks = read(text).hooks;
  let out = text;
  for (const event of Object.keys(isObject(hooks) ? hooks : {})) out = removeEvent(out, event);
  const left = read(out).hooks;
  if (out !== text && isObject(left) && Object.keys(left).length === 0) {
    out = removeAt(out, ['hooks']);
  }
  return removeRules(out, [...ALLOW_RULES, ...RETIRED_RULES]);
}

/** Which of Vitrine's hooks the settings hold, by event (the heavy slot's included). */
export function installedHooks(text: string): string[] {
  if (text.trim() === '') return [];
  const root = read(text);
  return [...HOOKS, ...SLOT_HOOKS]
    .filter((spec) => ours(eventGroups(root, spec.event) ?? []).length > 0)
    .map((spec) => spec.event);
}

/** Those of them with every command of theirs: an update may have added a second one. */
export function wholeHooks(text: string): string[] {
  if (text.trim() === '') return [];
  const root = read(text);
  return [...HOOKS, ...SLOT_HOOKS]
    .filter((spec) => {
      const groups = eventGroups(root, spec.event) ?? [];
      const commands = ours(groups).map(([g, h]) => {
        const group = groups[g];
        const handler = isObject(group) && Array.isArray(group.hooks) ? group.hooks[h] : null;
        return isObject(handler) ? String(handler.command) : '';
      });
      return argsOf(spec).every((arg) => commands.some((c) => c.includes(` hook ${arg} `)));
    })
    .map((spec) => spec.event);
}

/** Whether the settings hold the commands that carry Vitrine's instructions into a session. */
export const instructionsHooked = (text: string): boolean => {
  const whole = wholeHooks(text);
  return ['SessionStart', 'SubagentStart'].every((event) => whole.includes(event));
};

/** Whether these settings turn every hook off (`disableAllHooks`). */
export const allHooksOff = (text: string): boolean =>
  text.trim() !== '' && read(text).disableAllHooks === true;

/** Which of Vitrine's allow rules (`among`: those an install writes) the settings hold. */
export function installedRules(text: string, among: readonly string[] = ALLOW_RULES): string[] {
  if (text.trim() === '') return [];
  const allow = allowList(read(text)) ?? [];
  return among.filter((rule) => allow.includes(rule));
}

export interface WriteResult {
  changed: boolean;
  /** The copy made before the first change, when this call made it. */
  backup: string | null;
}

/** The copy of a settings file kept before Vitrine's first change: beside the file a link points at. */
export const backupPath = (path: string): string =>
  `${existsSync(path) ? realpathSync(path) : path}.vitrine-backup`;

/**
 * Applies `edit` to the settings file. Writes only when the text changes,
 * through a temp file and a rename (a link is followed, so a settings file
 * kept in a dotfiles folder stays where it is), keeping the file's mode.
 */
export function editSettingsFile(
  path: string,
  edit: (text: string) => string,
  { dryRun = false } = {},
): WriteResult {
  const exists = existsSync(path);
  const target = exists ? realpathSync(path) : path;
  const before = exists ? readFileSync(target, 'utf8') : '';
  const after = edit(before);
  if (after === before || (!exists && after.trim() === '')) return { changed: false, backup: null };
  if (dryRun) return { changed: true, backup: null };
  mkdirSync(dirname(target), { recursive: true });
  let backup: string | null = null;
  const copy = backupPath(path);
  if (exists && !existsSync(copy)) {
    copyFileSync(target, copy);
    backup = copy;
  }
  replaceFile(path, after.endsWith('\n') ? after : `${after}\n`, 'utf8');
  return { changed: true, backup };
}

/** Whether the never-run list is looked at before a command: Vitrine's hook on Bash is in this file. */
export function neverRunHooked(path: string): boolean {
  try {
    return preToolSees(existsSync(path) ? readFileSync(path, 'utf8') : '', 'Bash');
  } catch {
    return false;
  }
}

/** What the heavy slot needs to know of a settings file: whether its hook is in it. */
export function slotHookStatus(path: string): { settings: string; installed: boolean } {
  try {
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    return { settings: path, installed: slotHooked(text) };
  } catch {
    return { settings: path, installed: false };
  }
}
