import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import { hostedTitle } from './hosted';
import { displayTitle, lastActive, resumeCommand, sessionName, shellQuote } from './names';

const base = { id: '584afb5b-1f49-44ac-8b58-92d177332603', name: null, cwd: null, ticket: null };

describe('sessionName', () => {
  test('uses the name when there is one', () => {
    expect(sessionName({ ...base, name: 'Board polish' })).toBe('Board polish');
  });

  test('falls back to the last folder of the working directory, then the short id', () => {
    expect(sessionName({ ...base, cwd: '/Users/me/Work/vitrine/' })).toBe('vitrine');
    expect(sessionName(base)).toBe('584afb5b');
  });

  test('drops the ticket from the start of the name', () => {
    const s = { ...base, ticket: 'PRJ-1090', name: 'PRJ-1090 [Sale] Cart Checkout QA Fixes' };
    expect(sessionName(s)).toBe('[Sale] Cart Checkout QA Fixes');
    expect(sessionName({ ...s, name: 'prj-1090: fix the footer' })).toBe('fix the footer');
    expect(sessionName({ ...s, name: 'PRJ-1090 – fix the footer' })).toBe('fix the footer');
  });

  test('keeps a name that only starts like the ticket', () => {
    const s = { ...base, ticket: 'PRJ-81', name: 'PRJ-813 mock run' };
    expect(sessionName(s)).toBe('PRJ-813 mock run');
  });

  test('keeps a name that is only the ticket', () => {
    expect(sessionName({ ...base, ticket: 'PRJ-813', name: 'PRJ-813' })).toBe('PRJ-813');
  });

  test('keeps a ticket that appears later in the name', () => {
    const s = { ...base, ticket: 'PRJ-5', name: 'Follow up on PRJ-5' };
    expect(sessionName(s)).toBe('Follow up on PRJ-5');
  });

  test('ends a title Claude Code cut at its length limit with an ellipsis', () => {
    const cut = 'PRJ-1436 [Sales] Customers tab: billing and shipping addresses, notes, st';
    expect(cut).toHaveLength(73);
    expect(sessionName({ ...base, name: cut })).toBe(`${cut}…`);
    expect(sessionName({ ...base, ticket: 'PRJ-1436', name: cut })).toBe(
      '[Sales] Customers tab: billing and shipping addresses, notes, st…',
    );
    // At the limit but ending a sentence, shorter, or longer (given by hand): as written.
    const whole = `${cut.slice(0, 72)}.`;
    expect(sessionName({ ...base, name: whole })).toBe(whole);
    expect(sessionName({ ...base, name: 'Board polish' })).toBe('Board polish');
    const long = "WEB-1517 feat(account): redesign the account app's layout, navigation and pages";
    expect(sessionName({ ...base, name: long })).toBe(long);
  });
});

describe('displayTitle', () => {
  test('pairs the ticket with the name', () => {
    const s = { ...base, ticket: 'PRJ-1090', name: 'PRJ-1090 Footer' };
    expect(displayTitle(s)).toEqual({ ticket: 'PRJ-1090', name: 'Footer' });
  });

  test('never shows the ticket twice', () => {
    expect(displayTitle({ ...base, ticket: 'PRJ-813', name: 'PRJ-813' })).toEqual({
      ticket: null,
      name: 'PRJ-813',
    });
  });

  test('has no ticket when the session has none', () => {
    expect(displayTitle({ ...base, name: 'work-9b' })).toEqual({ ticket: null, name: 'work-9b' });
  });
});

describe('lastActive', () => {
  test('takes the latest of update, last item and start', () => {
    expect(lastActive({ updatedAt: 10, startedAt: 5, lastItemAt: 30 })).toBe(30);
    expect(lastActive({ updatedAt: 40, startedAt: 5 })).toBe(40);
    expect(lastActive({ updatedAt: null, startedAt: 5 })).toBe(5);
    expect(lastActive({ updatedAt: null, startedAt: null })).toBe(0);
  });
});

describe('resumeCommand', () => {
  test('changes into the working directory first', () => {
    expect(resumeCommand({ id: 'abc', cwd: '/Users/me/Work/vitrine' })).toBe(
      'cd /Users/me/Work/vitrine && claude --resume abc',
    );
  });

  test('quotes a directory the shell would split', () => {
    expect(resumeCommand({ id: 'abc', cwd: "/tmp/Joe's work" })).toBe(
      "cd '/tmp/Joe'\\''s work' && claude --resume abc",
    );
  });

  test('resumes in place without a working directory', () => {
    expect(resumeCommand({ id: 'abc', cwd: null })).toBe('claude --resume abc');
  });
});

describe('shellQuote', () => {
  test('leaves safe words alone', () => {
    expect(shellQuote('/a/b-c_d.e')).toBe('/a/b-c_d.e');
  });

  test('quotes spaces, dollars and empty strings', () => {
    expect(shellQuote('a b')).toBe("'a b'");
    expect(shellQuote('$HOME')).toBe("'$HOME'");
    expect(shellQuote('')).toBe("''");
  });
});

describe('one title', () => {
  test('the board, To do, Usage and the Sessions list name the same session alike', () => {
    const hosted = {
      title: 'SHOP-7 Ship the parser',
      claudeTitle: 'Fix tokenizer bugs',
      cwd: '/srv/parser',
      origin: 'new',
    } satisfies Pick<HostedSession, 'title' | 'claudeTitle' | 'cwd' | 'origin'>;
    const board = {
      id: 'c0ffee00',
      name: 'Fix tokenizer bugs',
      givenTitle: 'SHOP-7 Ship the parser',
      cwd: '/srv/parser',
      ticket: 'SHOP-7',
    };
    const list = hostedTitle(hosted);
    expect(list).toBe('SHOP-7 Ship the parser');
    // The board's card, the sidebar, the palette, To do and Usage: the ticket shown on its own.
    expect(displayTitle(board)).toEqual({ ticket: 'SHOP-7', name: 'Ship the parser' });
    expect(`${displayTitle(board).ticket} ${displayTitle(board).name}`).toBe(list);
    // None given: Claude's title in both; its folder's name is no title.
    expect(hostedTitle({ ...hosted, title: 'parser' })).toBe('Fix tokenizer bugs');
    expect(sessionName({ ...board, givenTitle: null })).toBe('Fix tokenizer bugs');
  });
});
