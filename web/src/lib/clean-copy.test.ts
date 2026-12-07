import { describe, expect, test } from 'bun:test';
import {
  charWidth,
  cleanByRules,
  cleanSelection,
  type ScreenRow,
  shownText,
  sourceSpan,
  textWidth,
} from './clean-copy';

// Claude Code 2.1.337's classic renderer at 120 columns, read off a real session's screen: the
// reply marker (⏺), a block quote with a bar on each line and the lines Claude Code wrapped at the
// terminal's width, a code block, a table drawn with boxes, a list with hanging indentation.
const COLS = 120;
const SCREEN = [
  '❯ Reply with a markdown block quote of exactly three sentences about lighthouses, then a fenced code block with one',
  '  shell command, then one plain sentence.',
  '',
  '⏺ ▎ Lighthouses have guided sailors along dangerous coastlines for centuries, warning them away from rocks, shoals and',
  '  ▎ hidden reefs. Each tower flashes its own pattern of light, so a navigator can tell exactly which one they are',
  '  ▎ looking at in the dark. Today most of them run automatically, but many still stand as beloved landmarks and small',
  '  ▎ museums.',
  '',
  '  curl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20',
  '',
  '  That command prints the first twenty lines of the Wikipedia article on lighthouses.',
  '',
  '⏺ Here is the draft:',
  '',
  '  ▎ Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with',
  '  ▎ several discounts no longer lose a cent.',
  '  ▎',
  '  ▎ Could you look at it before Thursday? The release goes out that afternoon and I would like main to be green by then.',
  '',
  '  ┌────────────┬────────┬────────────────────────────────┐',
  '  │   Check    │ Result │             Notes              │',
  '  ├────────────┼────────┼────────────────────────────────┤',
  '  │ Unit tests │ passed │ 412 of 412                     │',
  '  ├────────────┼────────┼────────────────────────────────┤',
  '  │ E2E        │ passed │ one retry on the checkout flow │',
  '  └────────────┴────────┴────────────────────────────────┘',
  '',
  '  - First item of the list, long enough that it has to wrap onto a second line in a terminal that is about one hundred',
  '    and twenty columns wide.',
  '  - Second item with code',
  '    - A nested item',
];
const Q = 3; // the quote's first row
const DRAFT = 14;
const TABLE = 19;
const LIST = 27;

// The replies' Markdown, from the same session's transcript.
const LIGHTHOUSE =
  '> Lighthouses have guided sailors along dangerous coastlines for centuries, warning them away from rocks, shoals and hidden reefs. Each tower flashes its own pattern of light, so a navigator can tell exactly which one they are looking at in the dark. Today most of them run automatically, but many still stand as beloved landmarks and small museums.\n\n```bash\ncurl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20\n```\n\nThat command prints the first twenty lines of the Wikipedia article on lighthouses.';
const DRAFT_REPLY =
  'Here is the draft:\n\n> Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.\n>\n> Could you look at it before Thursday? The **release** goes out that afternoon and I would like `main` to be green by then.\n\n| Check | Result | Notes |\n|---|---|---|\n| Unit tests | passed | 412 of 412 |\n| E2E | passed | one retry on the checkout flow |\n\n- First item of the list, long enough that it has to wrap onto a second line in a terminal that is about one hundred and twenty columns wide.\n- Second item with `code`\n  - A nested item\n\n灯台は日本語で「とうだい」と読みます 🗼 and the emoji is two cells wide.';
const QUOTE_TEXT = LIGHTHOUSE.split('\n')[0]?.slice(2) ?? '';

/** Rows `from`..`to` of a screen as the terminal holds them (padded to its width), selected from
 * `start` in the first row to `end` in the last (string offsets; default: whole rows). */
function select(
  screen: readonly string[],
  from: number,
  to: number,
  start = 0,
  end?: number,
  cols = COLS,
  wrapped: readonly number[] = [],
): ScreenRow[] {
  return screen.slice(from, to + 1).map((text, i) => {
    const line = text.padEnd(Math.max(text.length, cols - (textWidth(text) - text.length)));
    return {
      line,
      start: i === 0 ? start : 0,
      end: i === to - from && end !== undefined ? end : line.length,
      wrapped: wrapped.includes(from + i),
    };
  });
}

describe('widths', () => {
  test('wide East Asian characters and emoji take two columns, combining marks none', () => {
    expect(charWidth('a'.codePointAt(0) ?? 0)).toBe(1);
    expect(charWidth('灯'.codePointAt(0) ?? 0)).toBe(2);
    expect(charWidth('「'.codePointAt(0) ?? 0)).toBe(2);
    expect(charWidth('🗼'.codePointAt(0) ?? 0)).toBe(2);
    expect(charWidth(0x0301)).toBe(0);
    expect(charWidth('▎'.codePointAt(0) ?? 0)).toBe(1);
    expect(charWidth('⏺'.codePointAt(0) ?? 0)).toBe(1);
    expect(textWidth('灯台は 🗼 ok')).toBe(6 + 1 + 2 + 3);
  });
});

describe('copied as shown', () => {
  test('the screen text, line breaks where the screen has them', () => {
    const rows = select(SCREEN, Q, Q + 3);
    expect(shownText(rows).split('\n')).toEqual(SCREEN.slice(Q, Q + 4));
  });

  test('a row the terminal wrapped carries on its line, the space at the edge kept', () => {
    const rows: ScreenRow[] = [
      { line: 'one two three four ', start: 0, end: 19, wrapped: false },
      { line: 'five six           ', start: 0, end: 19, wrapped: true },
    ];
    expect(shownText(rows)).toBe('one two three four five six');
    expect(cleanByRules(rows, 19)).toBe('one two three four five six');
  });
});

describe('cleaned by the rules (no reply matches)', () => {
  test('a quote: no marker, no bars, one paragraph again', () => {
    expect(cleanByRules(select(SCREEN, Q, Q + 3), COLS)).toBe(QUOTE_TEXT);
  });

  test('a quote selected from the middle of a line to the middle of another', () => {
    const start = (SCREEN[Q] ?? '').indexOf('guided');
    const end = (SCREEN[Q + 1] ?? '').indexOf(' they are');
    expect(cleanByRules(select(SCREEN, Q, Q + 1, start, end), COLS)).toBe(
      'guided sailors along dangerous coastlines for centuries, warning them away from rocks, shoals and hidden reefs. Each tower flashes its own pattern of light, so a navigator can tell exactly which one',
    );
  });

  test('a quote of two paragraphs keeps its paragraph break', () => {
    expect(cleanByRules(select(SCREEN, DRAFT, DRAFT + 3), COLS)).toBe(
      'Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.\n\nCould you look at it before Thursday? The release goes out that afternoon and I would like main to be green by then.',
    );
  });

  test('out of a quote into the text around it, the quote stays a quote in Markdown', () => {
    expect(cleanByRules(select(SCREEN, DRAFT - 2, DRAFT + 3), COLS)).toBe(
      'Here is the draft:\n\n> Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.\n>\n> Could you look at it before Thursday? The release goes out that afternoon and I would like main to be green by then.',
    );
  });

  test('a code line: its indentation gone, nothing joined to it', () => {
    expect(cleanByRules(select(SCREEN, Q + 5, Q + 7), COLS)).toBe(
      'curl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20\n\nThat command prints the first twenty lines of the Wikipedia article on lighthouses.',
    );
  });

  test('a table drawn with boxes becomes a Markdown table', () => {
    expect(cleanByRules(select(SCREEN, TABLE, TABLE + 6), COLS)).toBe(
      '| Check | Result | Notes |\n| --- | --- | --- |\n| Unit tests | passed | 412 of 412 |\n| E2E | passed | one retry on the checkout flow |',
    );
  });

  test('a list: each item one line again, nested items kept under theirs', () => {
    expect(cleanByRules(select(SCREEN, LIST, LIST + 3), COLS)).toBe(
      '- First item of the list, long enough that it has to wrap onto a second line in a terminal that is about one hundred and twenty columns wide.\n- Second item with code\n  - A nested item',
    );
  });

  test('a prompt: its marker and the padding after it gone', () => {
    const rows = select(
      SCREEN.map((l, i) => (i < 2 ? l.padEnd(COLS) : l)),
      0,
      1,
    );
    expect(cleanByRules(rows, COLS)).toBe(
      'Reply with a markdown block quote of exactly three sentences about lighthouses, then a fenced code block with one shell command, then one plain sentence.',
    );
  });

  test('short lines are never joined, and lines only some of which carry a bar keep it as ">"', () => {
    const screen = ['⏺ Two lines:', '  ▎ one', '  ▎ two', '  done'];
    expect(cleanByRules(select(screen, 0, 3), COLS)).toBe('Two lines:\n> one\n> two\ndone');
  });

  test("the fullscreen renderer's space at the end of a wrapped line changes nothing", () => {
    const screen = [
      '⏺ ▎ Lighthouses have guided sailors along dangerous coastlines for centuries, warning them away from rocks, shoals and ',
      '  ▎ hidden reefs.',
    ];
    expect(cleanByRules(select(screen, 0, 1), COLS)).toBe(
      'Lighthouses have guided sailors along dangerous coastlines for centuries, warning them away from rocks, shoals and hidden reefs.',
    );
  });

  test('wide characters: a line wrapped inside a run of them is joined without a space', () => {
    // 24 columns: the marker and bar take 4, ten wide characters the other 20.
    const screen = ['⏺ ▎ 灯台は日本語で「とう', '  ▎ だい」と読みます 🗼 ok'];
    expect(cleanByRules(select(screen, 0, 1, 0, undefined, 24), 24)).toBe(
      '灯台は日本語で「とうだい」と読みます 🗼 ok',
    );
  });

  test('a panel drawn with a box loses its box', () => {
    const screen = [
      '╭──────────────────────╮',
      '│ Edit file            │',
      '│   src/cart.ts        │',
      '╰──────────────────────╯',
    ];
    expect(cleanByRules(select(screen, 0, 3), COLS)).toBe('Edit file\n  src/cart.ts');
  });
});

describe('matched to the reply it shows', () => {
  test('a quote: the span of the reply, without its quote marks', () => {
    const rows = select(SCREEN, Q, Q + 3);
    expect(sourceSpan(shownText(rows), [DRAFT_REPLY, LIGHTHOUSE])).toBe(QUOTE_TEXT);
    expect(cleanSelection(rows, COLS, [DRAFT_REPLY, LIGHTHOUSE])).toEqual({
      text: QUOTE_TEXT,
      how: 'source',
    });
  });

  test('the Markdown Claude wrote comes back: emphasis and code marks, paragraphs', () => {
    const rows = select(SCREEN, DRAFT, DRAFT + 3);
    expect(cleanSelection(rows, COLS, [LIGHTHOUSE, DRAFT_REPLY]).text).toBe(
      'Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.\n\nCould you look at it before Thursday? The **release** goes out that afternoon and I would like `main` to be green by then.',
    );
    expect(cleanSelection(rows, COLS, [DRAFT_REPLY], 'plain').text).toBe(
      'Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.\n\nCould you look at it before Thursday? The release goes out that afternoon and I would like main to be green by then.',
    );
  });

  test('from the middle of a line to the middle of another, punctuation at the edges kept', () => {
    const start = (SCREEN[Q + 1] ?? '').indexOf('Each');
    const end = (SCREEN[Q + 3] ?? '').length;
    expect(cleanSelection(select(SCREEN, Q + 1, Q + 3, start, end), COLS, [LIGHTHOUSE]).text).toBe(
      'Each tower flashes its own pattern of light, so a navigator can tell exactly which one they are looking at in the dark. Today most of them run automatically, but many still stand as beloved landmarks and small museums.',
    );
  });

  test('out of a quote and into the text before it, the quote keeps its marks', () => {
    expect(cleanSelection(select(SCREEN, DRAFT - 2, DRAFT + 1), COLS, [DRAFT_REPLY]).text).toBe(
      'Here is the draft:\n\n> Hi Ana, the coupon fix is ready for review in PR #42. It changes how the cart total is rounded, so orders with several discounts no longer lose a cent.',
    );
  });

  test('a list item comes back with its marker and its code marks', () => {
    expect(cleanSelection(select(SCREEN, LIST, LIST + 2), COLS, [DRAFT_REPLY]).text).toBe(
      '- First item of the list, long enough that it has to wrap onto a second line in a terminal that is about one hundred and twenty columns wide.\n- Second item with `code`',
    );
  });

  test('a fence is kept only whole: a selection running into a code block drops it', () => {
    const reply = 'Run this first:\n\n```sh\nmake build\n```\n\nThen deploy.';
    const screen = ['⏺ Run this first:', '', '  make build'];
    expect(cleanSelection(select(screen, 0, 2), COLS, [reply]).text).toBe(
      'Run this first:\n\nmake build',
    );
    const whole = ['⏺ Run this first:', '', '  make build', '', '  Then deploy.'];
    expect(cleanSelection(select(whole, 0, 4), COLS, [reply]).text).toBe(reply);
  });

  test('code inside a list item comes back without the list indentation', () => {
    const reply = '1. Install:\n\n   ```sh\n   bun install\n   bun run build\n   ```\n2. Done.';
    const screen = ['  1. Install:', '', '     bun install', '     bun run build'];
    expect(cleanSelection(select(screen, 2, 3), COLS, [reply]).text).toBe(
      'bun install\nbun run build',
    );
  });

  test('a link the terminal shows by its text alone is found, its address kept', () => {
    const reply = 'See [the deploy guide](https://example.com/deploy) before you ship anything.';
    const screen = ['⏺ See the deploy guide before you ship anything.'];
    expect(cleanSelection(select(screen, 0, 0), COLS, [reply]).text).toBe(reply);
  });

  test('no match: the rules instead', () => {
    const rows = select(SCREEN, Q, Q + 3);
    expect(sourceSpan(shownText(rows), [DRAFT_REPLY])).toBeNull();
    expect(cleanSelection(rows, COLS, [DRAFT_REPLY])).toEqual({ text: QUOTE_TEXT, how: 'rules' });
  });

  test('ambiguous: the same words written two ways in two replies, so the rules decide', () => {
    const a = 'The **coupon fix** is ready to merge today.';
    const b = 'The coupon fix is ready to merge today, said nobody.';
    const screen = ['⏺ The coupon fix is ready to merge today'];
    expect(sourceSpan(shownText(select(screen, 0, 0)), [a, b])).toBeNull();
    expect(cleanSelection(select(screen, 0, 0), COLS, [a, b])).toEqual({
      text: 'The coupon fix is ready to merge today',
      how: 'rules',
    });
    // The same words written the same way twice are no doubt.
    expect(sourceSpan('coupon fix is ready', [a, `Again: ${a}`])).toBe('**coupon fix** is ready');
  });

  test('a few letters are too few to match', () => {
    expect(sourceSpan('Hi Ana', [DRAFT_REPLY])).toBeNull();
  });
});
