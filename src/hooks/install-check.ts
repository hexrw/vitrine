// What `vitrine hooks install` writes, as `vitrine doctor` checks it: the command hooks
// (settings.ts; the heavy slot's aside, since they follow its setting and the doctor tells them on
// a line of their own), the chat view's http hooks (chat-hooks.ts) while the server listens on
// this machine, and the allow rules. Built from the same lists the install writes, so a part added
// to the install is expected at once; tests/hook-settings.test.ts fails when the install writes
// something this does not check. A module of its own because chat-hooks.ts imports settings.ts.
import { SHELL_TOOLS } from '../shared/shell-line.ts';
import { CHAT_HOOKS, installedChatHooks } from './chat-hooks.ts';
import {
  allowRules,
  askHooked,
  HOOKS,
  installedRules,
  preToolSees,
  wholeHooks,
} from './settings.ts';

export interface InstallCheck {
  /** Every part the install writes, by name: an event, or `allow <rule>`. */
  expected: string[];
  /** The parts the settings lack. */
  missing: string[];
}

/**
 * The parts of an install and which of them `text` (settings.json) lacks. `chat`: whether the
 * install writes the chat view's hooks, which it does only for a server on this machine
 * (chatHooksEdit); `ask`: whether it writes the question tool's PreToolUse on AskUserQuestion
 * (questionTool); `never`: whether it writes PreToolUse on the shell tools for the never-run list (one
 * with a line on it); `vault`: whether it writes the vault's allow rules (the vault setting); `mail`:
 * the mailboxes' (the mailboxes setting); `composio`: the relayed reading tools' (composio).
 */
export function installCheck(
  text: string,
  {
    chat = true,
    ask = true,
    never = false,
    vault = false,
    mail = false,
    composio = false,
  }: {
    chat?: boolean;
    ask?: boolean;
    never?: boolean;
    vault?: boolean;
    mail?: boolean;
    composio?: boolean;
  } = {},
): InstallCheck {
  const hooks = new Set(wholeHooks(text));
  const chatHooks = new Set(installedChatHooks(text));
  const rules = new Set(installedRules(text));
  const parts: [string, boolean][] = [
    ...HOOKS.map((spec): [string, boolean] => [spec.event, hooks.has(spec.event)]),
    ...(chat ? CHAT_HOOKS : []).map((spec): [string, boolean] => [
      spec.event,
      chatHooks.has(spec.event),
    ]),
    ...allowRules({ vault, mail, composio }).map((rule): [string, boolean] => [
      `allow ${rule}`,
      rules.has(rule),
    ]),
    // The question tool's PreToolUse on AskUserQuestion, while its setting is on.
    ...(ask ? [['PreToolUse (AskUserQuestion)', askHooked(text)] as [string, boolean]] : []),
    // The never-run list's, on each tool that runs a command, while a line is on it.
    ...(never ? [...SHELL_TOOLS] : []).map((tool): [string, boolean] => [
      `PreToolUse (${tool})`,
      preToolSees(text, tool),
    ]),
  ];
  return {
    expected: parts.map(([name]) => name),
    missing: parts.filter(([, has]) => !has).map(([name]) => name),
  };
}
