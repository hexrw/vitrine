// The owner's saved actions (docs/desktop.md, "Saved actions") as far as the server and the pages
// share them: the kinds and what an input can be, in words, and examples to start from. An example
// is plain data: it is on nobody's list until the owner adds it in Settings.
import type { SavedArgType, SavedDraft, SavedKind } from './types.ts';

export const SAVED_KINDS: Readonly<
  Record<SavedKind, { name: string; on: readonly ('mac' | 'linux')[]; text: string }>
> = {
  applescript: {
    name: 'AppleScript',
    on: ['mac'],
    text: 'The script. Its inputs come to “on run argv”, in their order, each as a text.',
  },
  jxa: {
    name: 'JavaScript for Automation',
    on: ['mac'],
    text: 'The script. Its inputs come to “function run(argv)”, in their order, each as a text.',
  },
  shortcut: {
    name: 'Shortcut',
    on: ['mac'],
    text: 'The name of a Shortcut in the Shortcuts app. One input is its input; with more it gets a dictionary.',
  },
  dbus: {
    name: 'D-Bus call',
    on: ['linux'],
    text: 'One word to a line: session or system, the name on the bus, the object’s path, the method, then each value as gdbus writes it. A line that is only {input} is that input, and [{input}] a list with it.',
  },
  command: {
    name: 'Command',
    on: ['mac', 'linux'],
    text: 'One word to a line: the program, then each argument as it is, with no quotes. No shell reads it. A line that is only {input} is that input.',
  },
};

/** Whether a script runs shell commands, which whoever reads or allows it is told. */
export const runsShell = (text: string): boolean =>
  /\bdo[\s¬]+shell[\s¬]+script\b|\bdoShellScript\b/i.test(text);

export const SAVED_ARG_TYPES: Readonly<Record<SavedArgType, string>> = {
  text: 'Text',
  number: 'Whole number',
  'yes-no': 'Yes or no',
  path: 'File or folder, by its path',
  'file-url': 'File or folder, as a file:// address',
};

/** What Test puts in for an input left empty. */
export const MADE_UP: Readonly<Record<SavedArgType, string>> = {
  text: 'Example "text", with quotes',
  number: '3',
  'yes-no': 'yes',
  path: '/tmp',
  'file-url': '/tmp',
};

type Starter = SavedDraft & { on: 'mac' | 'linux' };
const starter = (
  on: Starter['on'],
  draft: Pick<SavedDraft, 'name' | 'kind' | 'about' | 'text'> & { args?: SavedDraft['args'] },
): Starter => ({ on, args: [], sessions: false, whileAway: false, ...draft });

/** Examples the owner can read, change and add. */
export const SAVED_STARTERS: readonly Starter[] = [
  starter('mac', {
    name: 'Say the frontmost browser tab’s address',
    kind: 'applescript',
    about: 'Answers the address of Safari’s front tab. It reads, and changes nothing.',
    text: `on run argv
	if application "Safari" is not running then return "Safari is not open."
	tell application "Safari"
		if (count of documents) is 0 then return "Safari has no page open."
		return URL of front document
	end tell
end run`,
  }),
  starter('mac', {
    name: 'Set a Focus through a Shortcut',
    kind: 'shortcut',
    about:
      'Runs your Shortcut “Set a Focus”. Make it first, in the Shortcuts app, with the action Set Focus.',
    text: 'Set a Focus',
  }),
  starter('mac', {
    name: 'Show a folder in Finder',
    kind: 'applescript',
    about: 'Shows the folder where it is, and starts nothing in it.',
    args: [{ name: 'folder', type: 'path' }],
    text: `on run argv
	set theFolder to (POSIX file (item 1 of argv)) as alias
	tell application "Finder"
		reveal theFolder
		activate
	end tell
end run`,
  }),
  starter('linux', {
    name: 'Open a folder in the file manager through D-Bus',
    kind: 'dbus',
    about: 'Asks the desktop’s own file manager to show the folder.',
    args: [{ name: 'folder', type: 'file-url' }],
    text: `session
org.freedesktop.FileManager1
/org/freedesktop/FileManager1
org.freedesktop.FileManager1.ShowFolders
[{folder}]
''`,
  }),
  starter('linux', {
    name: 'Send a desktop notification',
    kind: 'dbus',
    about: 'A notification with a title and a line.',
    args: [
      { name: 'title', type: 'text' },
      { name: 'line', type: 'text' },
    ],
    text: `session
org.freedesktop.Notifications
/org/freedesktop/Notifications
org.freedesktop.Notifications.Notify
'Vitrine'
uint32 0
''
{title}
{line}
@as []
@a{sv} {}
int32 -1`,
  }),
];
