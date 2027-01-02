// What the setting "Accept by themselves" is called and what it may accept. In a file of its own:
// the Sessions list says these words on every page, and comes without every other setting's.
import type { SettingOption } from './types.ts';

export const AUTO_ACCEPT_LABEL = 'Accept by themselves';

export const AUTO_ACCEPT_KINDS: SettingOption[] = [
  { value: 'nothing', label: 'Nothing: ask me every time' },
  { value: 'edits', label: 'File edits and new files' },
  { value: 'edits-commands', label: 'File edits, new files and commands' },
  { value: 'everything', label: 'Everything Claude Code asks' },
];
