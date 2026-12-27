// The page's side of the desktop app's bridge (web/src/lib/desktop-app.ts).
import { describe, expect, test } from 'bun:test';
import { chooseFolder, desktopBridge } from './desktop-app';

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
