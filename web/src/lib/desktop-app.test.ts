// The page's side of the desktop app's bridge (web/src/lib/desktop-app.ts).
import { describe, expect, test } from 'bun:test';
import {
  askNotices,
  canCapture,
  canOpen,
  captureWindow,
  chooseFolder,
  desktopBridge,
  hasNotices,
  noticesState,
  openFile,
  openFolder,
  programsHere,
} from './desktop-app';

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

describe('opening a session’s folder', () => {
  const says = (outcome: unknown, programs: unknown = { editors: [], terminals: [] }) => {
    const asked: unknown[][] = [];
    const answer =
      (name: string) =>
      (...given: unknown[]) => {
        asked.push([name, ...given]);
        return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
      };
    const bridge = {
      programs: async () => programs,
      openSessionFolder: answer('folder'),
      showSessionFile: answer('file'),
    };
    return { asked, page: { __VITRINE_DESKTOP_BRIDGE__: bridge } };
  };

  test('is not there in a browser, nor in an app that has only a part of it', async () => {
    const older = { __VITRINE_DESKTOP_BRIDGE__: { chooseFolder: async () => null } };
    const part = { __VITRINE_DESKTOP_BRIDGE__: { programs: async () => null } };
    for (const page of [{}, older, part]) {
      expect(canOpen(page)).toBe(false);
      expect(await programsHere(page)).toBeNull();
      expect(await openFolder(page, 's1', 'editor', 'No.')).toBe('No.');
    }
    expect(canOpen(says(null).page)).toBe(true);
  });

  test('the programs here, whatever else the app says', async () => {
    const zed = { id: 'zed', name: 'Zed' };
    const here = (said: unknown) => programsHere(says(null, said).page);
    expect(await here({ editors: [zed, { id: 7 }, null], terminals: 'none' })).toEqual({
      editors: [zed],
      terminals: [],
    });
    expect(await here(null)).toBeNull();
  });

  test('done, or why not in the app’s own words, or ours when it has none', async () => {
    const done = says({ ok: true });
    expect(await openFolder(done.page, 's1', 'terminal', 'No.')).toBeNull();
    expect(await openFile(done.page, 's1', 'src/a.ts', 'files', 'No.')).toBeNull();
    expect(done.asked).toEqual([
      ['folder', 's1', 'terminal'],
      ['file', 's1', 'src/a.ts', 'files'],
    ]);
    const why = says({ ok: false, say: 'Its folder is not there any more: /srv/shop' });
    expect(await openFolder(why.page, 's1', 'editor', 'No.')).toContain('/srv/shop');
    for (const said of [{ ok: false }, null, 'ok', new Error('not allowed')]) {
      expect(await openFolder(says(said).page, 's1', 'editor', 'No.')).toBe('No.');
    }
  });
});

describe('a picture of a window', () => {
  const app = (captureWindow: () => Promise<unknown>) => ({
    __VITRINE_DESKTOP_BRIDGE__: { captureWindow },
  });

  test('is a file to attach, however its bytes come, or nothing when none was picked', async () => {
    const at = new Date(2026, 0, 2, 9, 5, 7);
    const bytes = [137, 80, 78, 71];
    for (const said of [Uint8Array.from(bytes).buffer, bytes]) {
      const file = await captureWindow(
        app(async () => said),
        at,
      );
      expect([file?.name, file?.type]).toEqual(['window-090507.png', 'image/png']);
      expect([...new Uint8Array((await file?.arrayBuffer()) ?? [])]).toEqual(bytes);
    }
    for (const said of [new ArrayBuffer(0), [], null]) {
      expect(await captureWindow(app(async () => said))).toBeNull();
    }
  });

  test('says why there is none in the app’s own words, and a browser has none', async () => {
    const refused = app(() => Promise.reject('One at a time: the picker is open.'));
    await expect(captureWindow(refused)).rejects.toThrow('One at a time');
    expect(canCapture(refused)).toBe(true);
    expect(canCapture({})).toBe(false);
    expect(await captureWindow({})).toBeNull();
  });
});
