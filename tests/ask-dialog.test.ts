// Claude Code's question dialog read from a screen (src/core/ask-dialog.ts) and the check made
// before anything is pressed (src/daemon/ask.ts): invented screens laid out as Claude Code 2.1.341
// draws them, at full width and wrapped on a narrow terminal, typing into the free-text option,
// several questions, several answers, and no dialog at all.
import { describe, expect, test } from 'bun:test';
import {
  askKey,
  asksThis,
  lostDialogPrompt,
  readAskDialog,
  screenQuestion,
} from '../src/core/ask-dialog.ts';
import { refusal, typedText } from '../src/daemon/ask.ts';
import type { AskedQuestion } from '../src/shared/types.ts';

const RULE = '─'.repeat(60);
const screen = (...lines: string[]) =>
  ['❯ Ask me which colour for the sign.', '⏺ Asking now.', '', RULE, ...lines].join('\n');

const WIDE = screen(
  '  Ask · Sign colour',
  '',
  '  Which colour for the sign?',
  '  ❯ 1. Teal',
  '       Matches the logo',
  '    2. Amber',
  '       Warmer, seen from far',
  '    3. Type something else',
  '',
  '  ↑/↓ to navigate · enter to select · esc to cancel',
);

const asked: AskedQuestion = {
  question: 'Which colour for the sign?',
  header: 'Sign colour',
  multiSelect: false,
  options: [
    { label: 'Teal', description: 'Matches the logo' },
    { label: 'Amber', description: 'Warmer, seen from far' },
  ],
  answer: null,
  notes: null,
};

describe('reading the dialog', () => {
  test('one question: its header, question, options with the pointer, the free-text option', () => {
    expect(readAskDialog(WIDE)).toEqual({
      header: 'Sign colour',
      several: false,
      question: 'Which colour for the sign?',
      options: [
        { n: 1, text: 'Teal Matches the logo', label: 'Teal', chosen: true },
        { n: 2, text: 'Amber Warmer, seen from far', label: 'Amber', chosen: false },
        { n: 3, text: 'Type something else', label: 'Type something else', chosen: false },
      ],
      multi: false,
      typing: false,
    });
    expect(screenQuestion(readAskDialog(WIDE) ?? ({} as never))).toEqual(asked);
  });

  test('wrapped on a narrow terminal, the key line too, while typing', () => {
    const narrow = screen(
      '  Ask · Sign colour',
      '',
      '  Which colour for the sign?',
      '    1. Teal',
      '       Matches the',
      '       logo',
      '    2. Amber',
      '       Warmer, seen',
      '       from far',
      '  ❯ 3. Late spring, ple',
      '    ',
      '  enter to submit · ctrl+g to edit in ',
      '  an editor · esc to cancel',
    );
    const read = readAskDialog(narrow);
    expect(read?.typing).toBe(true);
    expect(read?.options.map((o) => [o.n, o.text, o.chosen])).toEqual([
      [1, 'Teal Matches the logo', false],
      [2, 'Amber Warmer, seen from far', false],
      [3, 'Late spring, ple', true],
    ]);
  });

  test('several questions show tabs; several answers show boxes', () => {
    const several = readAskDialog(
      screen(
        '  Ask  Toppings   Crust   Submit',
        '',
        '  Which toppings?',
        '  ❯ 1. [ ] Cheese',
        '    2. [ ] Olives',
        '    3. [ ] Type something else',
        '       Next',
        '',
        '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel',
      ),
    );
    expect(several).toMatchObject({ header: null, several: true, multi: true });
  });

  test('no dialog: a reply, a prompt, a permission prompt, numbers in a reply', () => {
    expect(readAskDialog(screen('❯ ', RULE, '  ? for shortcuts'))).toBeNull();
    expect(
      readAskDialog(
        screen(
          '⏺ Two ways:',
          '  1. Rebase',
          '  2. Merge',
          '',
          ' Bash command',
          '   rm -rf build',
          ' Do you want to proceed?',
          ' ❯ 1. Yes',
          '   2. No',
          '',
          ' Esc to cancel · Tab to amend',
        ),
      ),
    ).toBeNull();
  });
});

describe('the check before pressing anything', () => {
  test('the right dialog may be answered', () => {
    expect(refusal(readAskDialog(WIDE), asked)).toBeNull();
    expect(asksThis(readAskDialog(WIDE) ?? ({} as never), asked)).toBe(true);
  });

  test('a changed dialog, no dialog, typing, several questions or answers: refused, with why', () => {
    const other = WIDE.replace('Which colour for the sign?', 'Which colour for the door?');
    expect(refusal(readAskDialog(other), asked)).toBe(
      'the dialog on the screen asks something else',
    );
    const relabelled = WIDE.replace('2. Amber', '2. Amberline');
    expect(refusal(readAskDialog(relabelled), asked)).toBe(
      'the dialog on the screen asks something else',
    );
    const more = WIDE.replace(
      '    3. Type something else',
      '    3. Plum\n    4. Type something else',
    );
    expect(refusal(readAskDialog(more), asked)).toBe(
      'the dialog on the screen asks something else',
    );
    expect(refusal(null, asked)).toBe('the session shows no question dialog now');
    const typing = WIDE.replace('enter to select', 'enter to submit');
    expect(refusal(readAskDialog(typing), asked)).toBe('someone is typing an answer in the dialog');
    expect(refusal(readAskDialog(WIDE), { ...asked, multiSelect: true })).toBe(
      'the question takes several answers',
    );
  });

  test('typed words are one line of text: no line breaks, no control characters', () => {
    expect(typedText('Late spring,\nplease\x1b[A\x07 now\u009b2J')).toBe(
      'Late spring, please[A now2J',
    );
  });

  test('a dialog read from the screen keeps its key while it asks the same', () => {
    const q = screenQuestion(readAskDialog(WIDE) ?? ({} as never));
    expect(askKey(q)).toBe(askKey(asked));
    expect(askKey({ ...q, question: 'Which colour for the door?' })).not.toBe(askKey(asked));
  });

  test('a dialog lost with its process is answered as a prompt that quotes it', () => {
    expect(lostDialogPrompt(asked, 'Teal')).toBe(
      'Vitrine: the owner answers the question your question dialog asked before this session ' +
        'stopped, "Which colour for the sign?" (options: Teal, Amber). Their answer: Teal',
    );
  });
});
