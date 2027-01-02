import { describe, expect, test } from 'bun:test';
import { cardWords } from './blocker-words';
import { BLOCKER } from './glossary-blocked';

const command = 'gh pr merge 99 --squash';
const yes = `You may do this now, then go on: ${command}`;
const card = (over: Partial<Parameters<typeof cardWords>[0]> = {}) =>
  cardWords({
    what: 'Reading the log',
    by: 'auto',
    guard: null,
    refused: { text: command, whole: true },
    say: yes,
    ...over,
  });

describe('what a card says of a refusal before it offers the yes', () => {
  test('the refused command beside a title of the session’s own, and every word the button sends', () => {
    expect(card()).toEqual({
      refused: command,
      part: false,
      send: { label: 'Allow it', words: yes },
    });
  });

  test('no button without words, and for a command not shown whole it says why', () => {
    const cut = { text: 'gh pr merge 7 --body …', whole: false };
    const none = { refused: cut.text, part: true, send: null };
    expect(card({ refused: cut, say: null })).toEqual(none);
    expect(BLOCKER.part).toContain('in your own words');
    // Words kept beside a cut command by mistake are not offered either.
    expect(card({ refused: cut })).toEqual(none);
    // Nothing that Vitrine saw refused: no yes to give.
    expect(card({ refused: null })).toEqual({ refused: null, part: false, send: null });
  });

  test('a title that says the command whole is enough', () => {
    expect(card({ what: `running ${command}` }).refused).toBeNull();
  });

  test('the button is called by who refused', () => {
    expect(card({ by: 'vitrine', guard: 'owner-only' }).send?.label).toBe('I did it myself');
    expect(card({ by: 'vitrine', guard: 'away' }).send?.label).toBe('Try again');
    expect(card({ by: 'vitrine', guard: 'long' }).send?.label).toBe('Allow it');
    // It lets the session do nothing it was refused, so a cut command beside it is no matter.
    const cut = { text: 'gh pr create --body …', whole: false };
    const say = 'I have signed in to GitHub. Go on.';
    expect(card({ by: 'login', refused: cut, say })).toMatchObject({
      part: false,
      send: { label: 'I signed in', words: say },
    });
  });
});
