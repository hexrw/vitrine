// The command by which the server shows a notification itself (src/server/notice-sender.ts), on a
// Mac with terminal-notifier and without, and on Linux. Nothing is run, in any test.
import { expect, test } from 'bun:test';
import { command } from '../src/daemon/notify.ts';
import { commandFor, type Sends } from '../src/server/notice-sender.ts';
import type { SystemNotice } from '../src/shared/types.ts';

const notice: SystemNotice = {
  id: 'n1',
  kind: 'permission',
  title: 'Fix the checkout',
  subtitle: 'Asks for permission · shop',
  body: 'Bash: bun test',
  picture: '/api/sessions/claude-1/icon.png?size=256',
  group: 'session:claude-1',
  replaces: 'session:claude-1:permission',
  urgent: true,
  sound: false,
  to: '/sessions/hosted-1',
  actions: [{ id: 'allow', label: 'Allow once' }],
  at: 1,
};
const has =
  (...tools: string[]) =>
  (tool: string) =>
    tools.includes(tool) ? `/bin/${tool}` : null;
const mac: Sends = {
  platform: 'darwin',
  which: has('terminal-notifier'),
  picture: '/data/icons/drawn/a.png',
  address: 'http://localhost:4747',
};
const after = (argv: string[] | null, name: string) => argv?.[argv.indexOf(name) + 1];

test('terminal-notifier: the picture, the page a click opens, and the group that replaces', () => {
  expect(commandFor(notice, mac)).toEqual([
    '/bin/terminal-notifier',
    '-title',
    'Fix the checkout',
    '-subtitle',
    'Asks for permission · shop',
    '-message',
    'Bash: bun test',
    '-group',
    'vitrine-session:claude-1:permission',
    '-open',
    'http://localhost:4747/sessions/hosted-1',
    '-contentImage',
    '/data/icons/drawn/a.png',
  ]);
  expect(after(commandFor({ ...notice, sound: true }, mac), '-sound')).toBe('default');
});

test('a text is never read as an option or as a property list', () => {
  const argv = commandFor({ ...notice, title: '--remove ALL', body: '[1] (two) "x"' }, mac);
  expect(after(argv, '-title')).toBe('remove ALL');
  expect(after(argv, '-message')).toBe('\\[1] (two) "x"');
});

test('with what was said hidden the kind is its text', () => {
  const argv = commandFor({ ...notice, subtitle: 'Asks for permission', body: '' }, mac);
  expect(after(argv, '-message')).toBe('Asks for permission');
  expect(argv).not.toContain('-subtitle');
});

test('osascript without it: the texts as arguments, never in the script', () => {
  const sly = { ...notice, title: '" & (do shell script "ls") & "' };
  const argv = commandFor(sly, { ...mac, which: has() }) ?? [];
  expect(argv[0]).toBe('osascript');
  expect(argv.slice(-3)).toEqual([sly.title, notice.subtitle, notice.body]);
  expect(argv.filter((_, i) => argv[i - 1] === '-e').join('\n')).not.toContain('ls');
});

test('notify-send on Linux, and nothing where it is not', () => {
  expect(commandFor(notice, { ...mac, platform: 'linux', which: has('notify-send') })).toEqual([
    '/bin/notify-send',
    '--app-name=Vitrine',
    '--icon=/data/icons/drawn/a.png',
    '--',
    'Fix the checkout',
    'Asks for permission · shop\nBash: bun test',
  ]);
  expect(commandFor(notice, { ...mac, platform: 'linux', which: has() })).toBeNull();
});

test('notify-send: a desktop that reads markup shows the words as they are', () => {
  const marked = { ...notice, body: 'Ready & <a href="https://shop.example">open</a>' };
  const argv = commandFor(marked, { ...mac, platform: 'linux', which: has('notify-send') });
  expect(argv?.at(-1)).toBe(
    'Asks for permission · shop\nReady &amp; &lt;a href="https://shop.example"&gt;open&lt;/a&gt;',
  );
});

test('notify-send from the session daemon: the same, and no text is an option', () => {
  const said = { session: 'h1', title: '--expire-time=0', body: '<b>done</b>' };
  expect(command(said, 'linux', has('notify-send'))).toEqual([
    '/bin/notify-send',
    '--app-name=Vitrine',
    '--',
    '--expire-time=0',
    '&lt;b&gt;done&lt;/b&gt;',
  ]);
});

test('no test shows one on the screen of whoever runs it: each goes into a log', () => {
  // Looked at, never tried: without it a server that a test starts would show a real one.
  expect(process.env.VITRINE_NOTIFY_LOG).toBeTruthy();
});
