// The word for the computer Vitrine runs on (src/shared/computer-word.ts): sentences written for a
// Mac, said of any other computer. The word is given here, never read from the platform.
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the strings are source code
import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import {
  COMPUTER_WORD_FILES,
  computerWord,
  sayComputer,
  sayComputerInSource,
} from '../src/shared/computer-word.ts';

describe('which word applies', () => {
  test('Mac on macOS, computer elsewhere', () => {
    expect(computerWord({}, 'darwin')).toBe('Mac');
    expect(computerWord({}, 'linux')).toBe('computer');
  });

  test('VITRINE_COMPUTER_WORD decides when it is one of the two', () => {
    expect(computerWord({ VITRINE_COMPUTER_WORD: 'computer' }, 'darwin')).toBe('computer');
    expect(computerWord({ VITRINE_COMPUTER_WORD: 'Mac' }, 'linux')).toBe('Mac');
    expect(computerWord({ VITRINE_COMPUTER_WORD: 'mac' }, 'linux')).toBe('computer');
    expect(computerWord({ VITRINE_COMPUTER_WORD: '' }, 'darwin')).toBe('Mac');
  });
});

describe('a sentence', () => {
  const says: [string, string][] = [
    ['Only on the Mac.', 'Only on the computer.'],
    ['Keep this Mac awake', 'Keep this computer awake'],
    ['Pair this device with your Mac', 'Pair this device with your computer'],
    ['An idle Mac goes to sleep.', 'An idle computer goes to sleep.'],
    ['A Mac that sleeps answers nothing.', 'A computer that sleeps answers nothing.'],
    ["This Mac's remote name", "This computer's remote name"],
    ['Back to the Mac’s size', 'Back to the computer’s size'],
    ['Two Macs share it.', 'Two computers share it.'],
    ['The Macs’ names', 'The computers’ names'],
    ['The Mac is awake; the Mac answers.', 'The computer is awake; the computer answers.'],
    ['**Keep this Mac awake**: off', '**Keep this computer awake**: off'],
  ];
  for (const [mac, computer] of says) {
    test(mac, () => expect(sayComputer(mac)).toBe(computer));
  }

  test('begins with a capital when the word does', () => {
    expect(sayComputer('Mac asleep. Macs sleep.')).toBe('Computer asleep. Computers sleep.');
    expect(sayComputer('Done.\n\n- **Mac** asleep')).toBe('Done.\n\n- **Computer** asleep');
    expect(sayComputer('| Mac asleep | the Mac |')).toBe('| Computer asleep | the computer |');
  });

  test('Mac only, alone, with its own article and before a noun', () => {
    expect(sayComputer('Shown here, Mac only.')).toBe('Shown here, this computer only.');
    expect(sayComputer('Mac-only')).toBe('This computer only');
    expect(sayComputer('Notifications show on the Mac only.')).toBe(
      'Notifications show on the computer only.',
    );
    expect(sayComputer('Change the Mac-only settings')).toBe('Change the computer-only settings');
  });
});

test('the menu only a Mac has', () => {
  expect(sayComputer('A closed lid or Sleep in the Apple menu still puts the Mac to sleep.')).toBe(
    'A closed lid or Sleep in the system menu still puts the computer to sleep.',
  );
  expect(sayComputer('Sleep in the Apple menu')).toBe('Sleep in the system menu');
  expect(sayComputer('Not in `the Apple menu`.')).toBe('Not in `the Apple menu`.');
  expect(sayComputerInSource("a('This Mac: Sleep in the Apple menu')")).toBe(
    "a('This computer: Sleep in the system menu')",
  );
});

describe('left as written', () => {
  const same = [
    'Nothing here names it.',
    'macOS keeps a few keys for itself.',
    'A MacBook with its lid closed',
    'a Mac mini, a Mac Studio, a Mac Pro',
    'from the Mac App Store',
    'Macintosh; Intel Mac OS X',
    'Run `open -a Mac` first',
    '```\nthe Mac\n```',
    'See https://example.com/the/Mac?on=Mac now',
    'It is in /Users/me/Mac/notes.md and ~/Mac',
    'Type my-Mac.local or Mac.example.net',
    'It is for a Mac or a Linux machine that you alone use.',
    'The Mac sleeps by itself on macOS 26.',
    'HEIC photos can only be attached where Vitrine runs on a Mac.',
    'Hold Shift, or Option on a Mac, while dragging to select on the Mac.',
    'Ctrl+Enter off a Mac',
    '⌘← ⌘→ (Mac)',
  ];
  for (const text of same) test(text, () => expect(sayComputer(text)).toBe(text));

  test('only the sentence that names the other system', () => {
    expect(
      sayComputer('The Mac sleeps. On Linux the Mac has no part. "The Mac is awake." The Mac.'),
    ).toBe(
      'The computer sleeps. On Linux the Mac has no part. "The computer is awake." The computer.',
    );
    expect(sayComputer('the Mac\n\nLinux')).toBe('the computer\n\nLinux');
    expect(sayComputer('- the Mac\n- Linux')).toBe('- the computer\n- Linux');
    expect(sayComputer('for the Mac\nor Linux')).toBe('for the Mac\nor Linux');
  });

  test('inline code beside the word', () => {
    expect(sayComputer('`Mac` on the Mac')).toBe('`Mac` on the computer');
    expect(sayComputer('[the Mac](../remote/on-the-Mac.md) is')).toBe(
      '[the computer](../remote/on-the-Mac.md) is',
    );
  });

  test('a text said twice', () => {
    const once = sayComputer('Mac only. The Mac’s own sleep, on this Mac.');
    expect(sayComputer(once)).toBe(once);
  });
});

describe('source code', () => {
  test('strings and templates change; names, keys, comments and modules do not', () => {
    const code = `
// The Mac's own words
import { Mac } from './Mac';
/* on the Mac: 'the Mac' */
export const onMac = { Mac: 'the Mac', 'the Mac': "this Mac", b: Mac };
switch (word) { case 'Mac': break; }
`;
    expect(sayComputerInSource(code)).toBe(`
// The Mac's own words
import { Mac } from './Mac';
/* on the Mac: 'the Mac' */
export const onMac = { Mac: 'the computer', 'the Mac': "this computer", b: Mac };
switch (word) { case 'Mac': break; }
`);
  });

  test('both sides of a condition', () => {
    expect(sayComputerInSource("a ? 'the Mac' : 'no Mac'")).toBe(
      "a ? 'the computer' : 'no computer'",
    );
  });

  test('escaped quotes', () => {
    expect(sayComputerInSource(String.raw`const a = 'the \'Mac\'s\' name', b = "\"Mac\"";`)).toBe(
      String.raw`const a = 'the \'computer\'s\' name', b = "\"Computer\"";`,
    );
    expect(sayComputerInSource(String.raw`f('a\\', 'the Mac')`)).toBe(
      String.raw`f('a\\', 'the computer')`,
    );
  });

  test('an escaped line break ends a line, and is no letter of the word after it', () => {
    expect(sayComputerInSource(String.raw`'On Linux.\n\nMac\u2019s name'`)).toBe(
      String.raw`'On Linux.\n\nComputer\u2019s name'`,
    );
  });

  test('a template: its text, and the literals inside ${}', () => {
    const code = "`the Mac at ${at({ why: 'this Mac', a: `on the Mac` })}: Mac's ${Mac}`";
    expect(sayComputerInSource(code)).toBe(
      "`the computer at ${at({ why: 'this computer', a: `on the computer` })}: computer's ${Mac}`",
    );
  });

  test('a template is judged whole, and its inline code stays', () => {
    const linux = '`the Mac ${x} or Linux`';
    expect(sayComputerInSource(linux)).toBe(linux);
    expect(sayComputerInSource('`run \\`open Mac\\` on the Mac`')).toBe(
      '`run \\`open Mac\\` on the computer`',
    );
  });

  test('a regular expression is no literal, whatever quote it holds', () => {
    const code = "const re = /the Mac's [/'] (Mac)/; const a = 'the Mac'; const b = c / 2 / d;";
    expect(sayComputerInSource(code)).toBe(
      "const re = /the Mac's [/'] (Mac)/; const a = 'the computer'; const b = c / 2 / d;",
    );
    expect(sayComputerInSource("const f = () => /[`']/.test(x); f('the Mac')")).toBe(
      "const f = () => /[`']/.test(x); f('the computer')",
    );
    expect(sayComputerInSource("return /'/.test(x) ? 'the Mac' : ''")).toBe(
      "return /'/.test(x) ? 'the computer' : ''",
    );
  });

  test('a comment that holds a quote', () => {
    expect(sayComputerInSource("// don't\nconst a = 'the Mac'; /* ` */ f('this Mac')")).toBe(
      "// don't\nconst a = 'the computer'; /* ` */ f('this computer')",
    );
  });

  test('a page’s markup', () => {
    const code = "<p>Don't</p>{a ? 'No usage on the Mac.' : <b className=\"x\" />}</p>";
    expect(sayComputerInSource(code)).toBe(
      "<p>Don't</p>{a ? 'No usage on the computer.' : <b className=\"x\" />}</p>",
    );
  });

  test('a file without the word is the same text', () => {
    const code = "export const A = 'a machine';";
    expect(sayComputerInSource(code)).toBe(code);
  });
});

describe('the files a build says it in', () => {
  const web = resolve(import.meta.dir, '../web/src');
  const covered = (file: string) => COMPUTER_WORD_FILES.some((words) => words.test(file));

  test('the glossaries and the shared words, not this module or a test', () => {
    expect(covered('/v/web/src/lib/glossary.ts')).toBe(true);
    expect(covered('/v/web/src/lib/glossary-remote.ts')).toBe(true);
    expect(covered('/v/src/shared/settings-registry.ts')).toBe(true);
    expect(covered('/v/src/shared/computer-word.ts')).toBe(false);
    expect(covered('/v/web/src/lib/menus.test.ts')).toBe(false);
  });

  test('no other page file has a sentence that would stay wrong', async () => {
    const wrong: string[] = [];
    for await (const name of new Bun.Glob('**/*.{ts,tsx}').scan(web)) {
      const file = join(web, name);
      if (name.endsWith('.test.ts') || covered(file)) continue;
      const code = await Bun.file(file).text();
      if (sayComputerInSource(code) !== code) wrong.push(name);
    }
    expect(wrong).toEqual([]);
  });
});
