import { describe, expect, test } from 'bun:test';
import { pieceText, plainText, replyPieces } from './reply-pieces';

// Replies as Claude writes them (from a Claude Code 2.1.337 transcript).
const LIGHTHOUSE =
  '> Lighthouses have guided sailors along dangerous coastlines for centuries. Each tower flashes its own pattern of light. Today most of them run automatically.\n\n```bash\ncurl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20\n```\n\nThat command prints the first twenty lines of the article.';
const DRAFT =
  'Here is the draft:\n\n> Hi Ana, the coupon fix is ready for review in PR #42.\n>\n> Could you look at it before Thursday? The **release** goes out that afternoon and I would like `main` to be green by then.\n\n| Check | Result | Notes |\n|---|---|---|\n| Unit tests | passed | 412 of 412 |\n| E2E | passed | one retry on the checkout flow |\n\n- First item of the list, long enough to wrap.\n- Second item with `code`\n  - A nested item\n\n灯台は日本語で「とうだい」と読みます 🗼 and the emoji is two cells wide.';

const kinds = (md: string) => replyPieces(md).map((p) => p.kind);

describe('the pieces of a reply', () => {
  test('a quote copies without its quote marks, a code block without its fence; the whole reply last', () => {
    const [quote, code, whole] = replyPieces(LIGHTHOUSE);
    expect(kinds(LIGHTHOUSE)).toEqual(['quote', 'code', 'reply']);
    expect(quote?.text).toBe(
      'Lighthouses have guided sailors along dangerous coastlines for centuries. Each tower flashes its own pattern of light. Today most of them run automatically.',
    );
    expect(quote?.markdown.startsWith('> Lighthouses')).toBe(true);
    expect(code).toMatchObject({
      text: 'curl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20',
      lang: 'bash',
      count: 1,
      markdown: '```bash\ncurl -s https://en.wikipedia.org/wiki/Lighthouse | head -n 20\n```',
    });
    expect(whole?.text).toBe(LIGHTHOUSE);
  });

  test('a quote of two paragraphs, a table and a list with a nested item, in their order', () => {
    const pieces = replyPieces(DRAFT);
    expect(pieces.map((p) => p.kind)).toEqual(['quote', 'table', 'list', 'reply']);
    expect(pieces[0]?.text).toBe(
      'Hi Ana, the coupon fix is ready for review in PR #42.\n\nCould you look at it before Thursday? The **release** goes out that afternoon and I would like `main` to be green by then.',
    );
    expect(pieces[1]).toMatchObject({ count: 2 });
    expect(pieces[1]?.text.split('\n')).toHaveLength(4);
    expect(pieces[2]).toMatchObject({
      count: 2,
      text: '- First item of the list, long enough to wrap.\n- Second item with `code`\n  - A nested item',
    });
  });

  test('code inside a list item or a quote is a piece of its own, after what holds it', () => {
    const md =
      '1. Install:\n\n   ```sh\n   bun install\n   ```\n2. Build.\n\n> Run:\n>\n> ```js\n> run()\n> ```';
    const pieces = replyPieces(md);
    expect(pieces.map((p) => p.kind)).toEqual(['list', 'code', 'quote', 'code', 'reply']);
    expect(pieces[1]).toMatchObject({ text: 'bun install', lang: 'sh' });
    expect(pieces[3]).toMatchObject({ text: 'run()', lang: 'js' });
    expect(pieces[2]?.text).toBe('Run:\n\n```js\nrun()\n```');
  });

  test('tildes, a fence that holds backticks, and one never closed', () => {
    const md = '~~~\nplain\n~~~\n\n````md\n```js\nx\n```\n````\n\n```py\nopen = True';
    const code = replyPieces(md).filter((p) => p.kind === 'code');
    expect(code.map((p) => p.text)).toEqual(['plain', '```js\nx\n```', 'open = True']);
    expect(code[1]?.markdown).toBe('````md\n```js\nx\n```\n````');
  });

  test('a reply of plain prose is only the whole reply; a rule is not a list', () => {
    expect(kinds('Just a sentence.\n\nAnd another.')).toEqual(['reply']);
    expect(kinds('Above\n\n---\n\nBelow')).toEqual(['reply']);
  });

  test('a list ends at a paragraph after a blank line; a lazy line carries on its item', () => {
    const pieces = replyPieces('- one\n- two\ncarried on\n\nAfter the list.');
    expect(pieces[0]?.text).toBe('- one\n- two\ncarried on');
  });
});

describe('plain text', () => {
  test('emphasis, code marks, headings, quotes and fences go; links keep their address', () => {
    expect(
      plainText(
        '## Steps\n\n> **Bold** and *italic* and `code` and ~~gone~~ and snake_case_name.\n\nSee [the guide](https://example.com/g) or <https://example.com>.\n\n```sh\nls **/*.ts\n```',
      ),
    ).toBe(
      'Steps\n\nBold and italic and code and gone and snake_case_name.\n\nSee the guide (https://example.com/g) or https://example.com.\n\nls **/*.ts',
    );
  });

  test('a table becomes its cells separated by tabs', () => {
    expect(plainText('| Check | Result |\n|---|---|\n| **Unit** | passed |')).toBe(
      'Check\tResult\nUnit\tpassed',
    );
  });

  test('what a piece copies in either format; code is the same in both', () => {
    const [quote, table, list] = replyPieces(DRAFT);
    if (!quote || !table || !list) throw new Error('pieces missing');
    expect(pieceText(quote, 'plain')).toBe(
      'Hi Ana, the coupon fix is ready for review in PR #42.\n\nCould you look at it before Thursday? The release goes out that afternoon and I would like main to be green by then.',
    );
    expect(pieceText(table, 'plain').split('\n')[1]).toBe('Unit tests\tpassed\t412 of 412');
    expect(pieceText(list, 'markdown')).toBe(list.text);
    const code = replyPieces('```\n**not bold**\n```').find((p) => p.kind === 'code');
    if (!code) throw new Error('no code');
    expect(pieceText(code, 'plain')).toBe('**not bold**');
  });
});
