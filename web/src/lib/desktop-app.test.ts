// The page's side of the desktop app's bridge (web/src/lib/desktop-app.ts).
import { describe, expect, test } from 'bun:test';
import { askNotices, chooseFolder, desktopBridge, hasNotices, noticesState } from './desktop-app';

const app = (chooseFolder: unknown) => ({ __VITRINE_DESKTOP_BRIDGE__: { chooseFolder } });

describe('the desktop app’s bridge', () => {
  test('is not there in a browser, nor in an app that cannot choose a folder', () => {
    expect(desktopBridge({})).toBeNull();
    expect(desktopBridge({ __VITRINE_DESKTOP__: '1.2.3' })).toBeNull();
    expect(desktopBridge(app(undefined))).toBeNull();
    expect(desktopBridge(app(async () => null))).not.toBeNull();
  });

  test('gives the folder chosen, and asks with no argument', async () => {
    const asked: unknown[][] = [];
    const page = app(async (...given: unknown[]) => {
      asked.push(given);
      return '/Users/me/projects/shop';
    });
    expect(await chooseFolder(page)).toBe('/Users/me/projects/shop');
    expect(asked).toEqual([[]]);
  });

  test('gives nothing for none chosen, a refusal, or an answer that is no path', async () => {
    const refuses = app(() => Promise.reject(new Error('not allowed')));
    const throws = app(() => {
      throw new Error('gone');
    });
    for (const page of [
      {},
      refuses,
      throws,
      app(async () => null),
      app(async () => 'shop'),
      app(async () => 7),
    ]) {
      expect(await chooseFolder(page)).toBeNull();
    }
  });
});

describe('the app’s notifications', () => {
  const says = (noticesState: unknown, askNotices: unknown = async () => 'allowed') => ({
    __VITRINE_DESKTOP_BRIDGE__: { chooseFolder: async () => null, noticesState, askNotices },
  });

  test('are not there in a browser, nor in an app that only chooses folders', async () => {
    for (const page of [{}, app(async () => null), says('allowed'), says(async () => 'none', 1)]) {
      expect(hasNotices(page)).toBe(false);
      expect(await noticesState(page)).toBeNull();
      expect(await askNotices(page)).toBeNull();
    }
  });

  test('how the system stands to them, and Turn on, each asked with no argument', async () => {
    const asked: unknown[][] = [];
    const answers = (state: string) => async (name: string, given: unknown[]) => {
      asked.push([name, ...given]);
      return state;
    };
    const page = says(
      (...given: unknown[]) => answers('not-asked')('state', given),
      (...given: unknown[]) => answers('denied')('ask', given),
    );
    expect(hasNotices(page)).toBe(true);
    expect(await noticesState(page)).toBe('not-asked');
    expect(await askNotices(page)).toBe('denied');
    expect(asked).toEqual([['state'], ['ask']]);
  });

  test('nothing for a refusal, an error or a word this page does not know', async () => {
    const throws = () => {
      throw new Error('gone');
    };
    for (const state of [
      async () => null,
      async () => 'maybe',
      () => Promise.reject(new Error('not allowed')),
      throws,
    ]) {
      expect(await noticesState(says(state))).toBeNull();
    }
  });
});
