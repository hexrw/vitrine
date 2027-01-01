// What `vitrine hooks install` (or `uninstall`) would change in Claude Code's settings.json, one
// line per part in plain words: `vitrine hooks install --plan` prints it, and install.sh shows it
// before it asks. Read from the very edit the command makes (the text before and after it) and
// worded from the lists that edit writes from (HOOKS, SLOT_HOOKS, CHAT_HOOKS, ALLOW_RULES), so it
// can never disagree with what is written. tests/install-plan.test.ts holds the README's list to
// the same lists.
import { parse } from 'jsonc-parser';
import { CHAT_HOOKS, installedChatHooks } from './chat-hooks.ts';
import {
  ALLOW_RULES,
  argsOf,
  hookSpecs,
  installedHooks,
  installedRules,
  RETIRED_RULES,
  SLOT_HOOKS,
} from './settings.ts';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The `hooks` object of a settings text; empty when there is none. */
function hooksOf(text: string): Record<string, unknown> {
  if (text.trim() === '') return {};
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  return isObject(root) && isObject(root.hooks) ? root.hooks : {};
}

/** "a", "a and b", "a, b and c". */
const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Every event Vitrine may write, worded for a person: the command hooks with what they run. */
function hookWords(
  bin: string,
  { slot, ask, never, guard }: { slot: boolean; ask: boolean; never: boolean; guard: boolean },
): Map<string, string> {
  const words = new Map<string, string>();
  for (const spec of [...hookSpecs({ slot, ask, never, guard }), ...SLOT_HOOKS]) {
    if (words.has(spec.event)) continue;
    const on = spec.matcher ? ` on ${spec.matcher}` : '';
    words.set(
      spec.event,
      `hook ${spec.event}${on}: runs ${bin} ${listed(argsOf(spec).map((arg) => `hook ${arg}`))}`,
    );
  }
  for (const spec of CHAT_HOOKS) {
    words.set(spec.event, `hook ${spec.event}: posts to this install's server, for the chat view`);
  }
  return words;
}

/**
 * The parts an edit of settings.json changes, from the text before and after it: `add`, `update`
 * or `remove`, then the hook (by event, with what it runs) or the allow rule. Empty when the edit
 * changes nothing. Both texts must be valid (the edit has already read them).
 */
export function settingsPlan(
  before: string,
  after: string,
  {
    bin,
    slot = false,
    ask = false,
    never = false,
    guard = false,
  }: { bin: string; slot?: boolean; ask?: boolean; never?: boolean; guard?: boolean },
): string[] {
  const lines: string[] = [];
  const was = hooksOf(before);
  const now = hooksOf(after);
  const oursBefore = new Set([...installedHooks(before), ...installedChatHooks(before)]);
  const oursAfter = new Set([...installedHooks(after), ...installedChatHooks(after)]);
  const words = hookWords(bin, { slot, ask, never, guard });
  for (const event of new Set([...words.keys(), ...oursBefore, ...oursAfter])) {
    if (JSON.stringify(was[event]) === JSON.stringify(now[event])) continue;
    if (!oursAfter.has(event)) lines.push(`remove hook ${event}`);
    else
      lines.push(
        `${oursBefore.has(event) ? 'update' : 'add'} ${words.get(event) ?? `hook ${event}`}`,
      );
  }
  const rules = [...ALLOW_RULES, ...RETIRED_RULES];
  const rulesBefore = new Set(installedRules(before, rules));
  const rulesAfter = new Set(installedRules(after, rules));
  for (const rule of rules) {
    if (rulesAfter.has(rule) && !rulesBefore.has(rule)) lines.push(`add allow rule ${rule}`);
    if (rulesBefore.has(rule) && !rulesAfter.has(rule)) lines.push(`remove allow rule ${rule}`);
  }
  return lines;
}

/** Every hook event an install can write and every allow rule: what the README must list. */
export function installParts(): { events: string[]; rules: string[] } {
  const events = new Set(
    [...hookSpecs({ slot: true, ask: true }), ...SLOT_HOOKS, ...CHAT_HOOKS].map((s) => s.event),
  );
  return { events: [...events], rules: [...ALLOW_RULES] };
}
