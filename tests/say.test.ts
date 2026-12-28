// Vitrine's own sentences in the word for the computer it runs on (src/core/say.ts): what the
// command prints, the guide's pages, the server's refusals and the agents' prompts. The word is
// given in every case, never read from the platform.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { guideIndex, readGuide } from '../src/core/guide.ts';
import { computerRule, sayHere, sayOutput } from '../src/core/say.ts';
import { sayRegistry } from '../src/core/settings.ts';
import { errorsSaid } from '../src/server/errors.ts';
import { sayComputerInSource } from '../src/shared/computer-word.ts';
import type { SettingDefinition, SettingGroup } from '../src/shared/types.ts';
import { forRuns, makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-say-', '3f6c1f0a-1111-4222-8333-444455556666');
const guide = mkdtempSync(join(tmpdir(), 'vitrine-say-guide-'));
afterAll(() => {
  rmSync(cli.home, { recursive: true, force: true });
  rmSync(guide, { recursive: true, force: true });
});

test('a sentence, on a Mac and elsewhere', () => {
  expect(sayHere('Only on the Mac.', 'Mac')).toBe('Only on the Mac.');
  expect(sayHere('Only on the Mac.', 'computer')).toBe('Only on the computer.');
  // A carry-on's marker, which the chat reads with either word (web/src/lib/after-sleep.ts).
  expect(sayHere('the Mac slept mid-response at', 'computer')).toBe(
    'the computer slept mid-response at',
  );
});

test('the prompts gain one sentence off a Mac, none on one', () => {
  expect(computerRule('Mac')).toEqual([]);
  expect(computerRule('computer')).toHaveLength(1);
});

test('what a command prints: its text, and nothing that is not text', () => {
  const printed: unknown[][] = [];
  const console = () => ({
    log: (...args: unknown[]) => void printed.push(['log', ...args]),
    error: (...args: unknown[]) => void printed.push(['error', ...args]),
  });
  const mac = console();
  sayOutput('Mac', mac);
  mac.log('on this Mac');
  const other = console();
  sayOutput('computer', other);
  other.log('on this Mac', 4);
  other.error('the Mac slept');
  expect(printed).toEqual([
    ['log', 'on this Mac'],
    ['log', 'on this computer', 4],
    ['error', 'the computer slept'],
  ]);
});

test('a setting has the name its page has, so a link that searches for it finds it', async () => {
  const group = (): SettingGroup => ({
    id: 'vault',
    label: 'Vault',
    description: 'Kept on this Mac.',
  });
  const awake = (): SettingDefinition => ({
    key: 'keepAwakeOnBattery',
    group: 'sessions',
    section: 'The Mac’s own sleep',
    label: 'Keep this Mac awake on battery too',
    description: 'Off: this Mac may sleep.',
    type: 'boolean',
    default: false,
  });
  const [onMac, other] = [awake(), awake()];
  sayRegistry('Mac', [], [onMac]);
  expect(onMac).toEqual(awake());
  const groups = [group()];
  sayRegistry('computer', groups, [other]);
  expect(groups[0]).toEqual({ ...group(), description: 'Kept on this computer.' });
  expect(other).toEqual({
    ...awake(),
    section: 'The computer’s own sleep',
    label: 'Keep this computer awake on battery too',
    description: 'Off: this computer may sleep.',
  });
  // The build's words, from the registry's source (web/vite.config.ts).
  const file = join(import.meta.dir, '../src/shared/settings-registry.ts');
  const built = sayComputerInSource(await Bun.file(file).text());
  expect(built).toContain(`label: '${other.label}'`);
});

describe('the guide', () => {
  mkdirSync(join(guide, 'remote'));
  const page = (title: string, body: string) =>
    `---\ntitle: ${title}\nsummary: What the Mac does.\nsection: Remote\norder: 1\nkeywords: [Mac asleep, mac]\n---\n\n${body}\n`;
  writeFileSync(
    join(guide, 'remote', 'keep-this-mac-awake.md'),
    page(
      'Keep this Mac awake',
      'See [it](other.md#cannot-reach-your-mac) on the Mac, at `https://mac.example.ts.net`.\n\n## On the Mac\n\nOpen it.\n\n## Then\n\nOn Linux, not on this Mac.',
    ),
  );

  test('a page says computer; its id and keywords stay, its links reach the headings', () => {
    const index = guideIndex(guide, 'computer');
    expect(index.problems).toEqual([]);
    const found = index.byId.get('remote/keep-this-mac-awake');
    expect(found).toMatchObject({
      title: 'Keep this computer awake',
      summary: 'What the computer does.',
      keywords: ['Mac asleep', 'mac'],
    });
    expect(found?.headings.map((h) => h.text)).toEqual(['On the computer', 'Then']);
    expect(found?.body).toContain(
      '[it](other.md#cannot-reach-your-computer) on the computer, at `https://computer.example.ts.net`.',
    );
    expect(found?.body).toContain('On Linux, not on this Mac.');
    const part = readGuide(index, 'remote/keep-this-mac-awake', 'On the computer').text;
    expect(part).toContain('Open it.');
    expect(part).not.toContain('On Linux');
  });

  // The words with "Mac" in the app's own sources, each where a page of the real guide quotes it.
  test('what the iPhone app says is quoted as the app says it', () => {
    const top = resolve(import.meta.dir, '..');
    const words = readFileSync(join(top, 'ios/VitrineKit/Sources/VitrineKit/Words.swift'), 'utf8');
    const settings = readFileSync(join(top, 'ios/App/Settings.bundle/Root.plist'), 'utf8');
    const says = [
      ...[...words.matchAll(/"([^"\n]*\bMac\b[^"\n]*)"/g)].map((m) => m[1] ?? ''),
      ...[...settings.matchAll(/<string>([^<]*\bMac\b[^<]*)<\/string>/g)].map((m) => m[1] ?? ''),
    ];
    const written = guideIndex(join(top, 'guide'), 'Mac');
    const said = guideIndex(join(top, 'guide'), 'computer');
    const quotes = [...written.byId].flatMap(([id, page]) =>
      says
        .flatMap((text) => [`**${text}**`, `"${text}"`])
        .filter((quote) => page.body.includes(quote))
        .map((quote) => ({ id, quote })),
    );
    expect(quotes.length).toBeGreaterThan(6);
    expect(quotes.filter(({ id, quote }) => !said.byId.get(id)?.body.includes(quote))).toEqual([]);
    // Everything else on the page is said for this computer.
    expect(said.byId.get('iphone/the-iphone-app')?.body).toContain(
      "**Your Mac's address**, the address shown on the computer",
    );
  });

  test('on a Mac the same folder reads as it is written', () => {
    const found = guideIndex(guide, 'Mac').byId.get('remote/keep-this-mac-awake');
    expect(found?.title).toBe('Keep this Mac awake');
    expect(found?.body).toContain(
      '(other.md#cannot-reach-your-mac) on the Mac, at `https://mac.example.ts.net`.',
    );
  });
});

describe('a route’s refusal', () => {
  const refusal = () =>
    Response.json(
      { error: 'Only on the Mac.', name: 'the Mac' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );

  test('its sentence changes; its status, headers and other fields do not', async () => {
    const res = await errorsSaid(refusal(), 'computer');
    expect(res?.status).toBe(403);
    expect(res?.headers.get('Cache-Control')).toBe('no-store');
    expect(await res?.json()).toEqual({ error: 'Only on the computer.', name: 'the Mac' });
  });

  test('on a Mac the answer is the same object', () => {
    const res = refusal();
    expect(errorsSaid(res, 'Mac')).toBe(res);
  });

  test('an answer that is no refusal, no JSON or none at all is handed on', async () => {
    const fine = Response.json({ error: 'the Mac' });
    expect(await errorsSaid(Promise.resolve(fine), 'computer')).toBe(fine);
    const text = new Response('the Mac', { status: 403 });
    expect(await errorsSaid(text, 'computer')).toBe(text);
    const broken = new Response('{', {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
    expect(await errorsSaid(broken, 'computer')).toBe(broken);
    expect(errorsSaid(undefined, 'computer')).toBeUndefined();
  });
});

test(
  'the command: help and the guide say the word that is set',
  async () => {
    const say = (word: string, args: string[]) =>
      cli.run(args, { env: { VITRINE_COMPUTER_WORD: word } });
    const page = ['guide', '--read', 'remote/keep-this-mac-awake'];
    expect((await say('computer', page)).out).toContain('Keep this computer awake');
    expect((await say('Mac', page)).out).toContain('Keep this Mac awake');
    expect((await say('computer', ['routine', '--help'])).out).toContain(
      'while the computer slept',
    );
    expect((await say('Mac', ['routine', '--help'])).out).toContain('while the Mac slept');
  },
  forRuns(4),
);
