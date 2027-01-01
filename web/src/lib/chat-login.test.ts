import { describe, expect, test } from 'bun:test';
import { loginRefusedAt, loginStart, loginTerminal, startsAnew } from './chat-login';
import { LOGIN } from './glossary-chat';

const chat = { backing: 'chat', archivedAt: null } as const;
const refused = { turn: false, login: { at: 5 } };

describe('a session without a terminal that is not logged in', () => {
  test('is offered the login while its last turn was refused for it', () => {
    expect(loginRefusedAt(chat, refused)).toBe(5);
    // It tries again now, it answered since, or the server is older than the word for it.
    expect(loginRefusedAt(chat, { ...refused, turn: true })).toBeNull();
    expect(loginRefusedAt(chat, { turn: false })).toBeNull();
    expect(loginRefusedAt(chat, null)).toBeNull();
  });

  test('is not where the terminal has /login itself, nor once archived', () => {
    expect(loginRefusedAt({ ...chat, backing: 'terminal' }, refused)).toBeNull();
    expect(loginRefusedAt({ ...chat, archivedAt: 9 }, refused)).toBeNull();
    expect(loginRefusedAt(null, refused)).toBeNull();
  });

  test('logs in in a terminal of its own, in its folder', () => {
    expect(loginStart({ cwd: '/Users/me/Work/shop' })).toEqual({
      cwd: '/Users/me/Work/shop',
      title: LOGIN.title,
      prompt: '/login',
      backing: 'terminal',
      long: false,
    });
  });

  test('is led back to that terminal while it runs', () => {
    const login = { title: LOGIN.title, backing: 'terminal', state: 'running' } as const;
    const others = [
      { ...login, title: 'Fix the cart' },
      { ...login, state: 'sleeping' } as const,
      { ...login, backing: 'chat' } as const,
    ];
    expect(loginTerminal(others)).toBeNull();
    expect(loginTerminal([...others, login])).toBe(login);
  });

  test('starts anew to try again, but not over work in the background', () => {
    expect(startsAnew({ state: 'running', sdk: { turn: false, pending: 0 } })).toBe(true);
    expect(startsAnew({ state: 'running', sdk: { turn: false, pending: 0, background: 2 } })).toBe(
      false,
    );
    expect(startsAnew({ state: 'sleeping' })).toBe(false);
  });
});
