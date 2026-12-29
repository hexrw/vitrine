// What the desktop app runs in the page before its own scripts (desktop/src-tauri/src/start.js), on
// a stand-in for the page: which click asks for a new window, the only way a link to another site
// reaches the browser, and that no click asks twice; in the panel's window also which click leaves
// for the main window, and what the page's word on Escape calls; and in the main window the three
// things the page may ask of the app.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SCRIPT = readFileSync(resolve(import.meta.dir, '../desktop/src-tauri/src/start.js'), 'utf8');

interface Click {
  type?: 'click' | 'auxclick';
  button?: number;
  ctrlKey?: boolean;
  /** What a handler of the page does with it. */
  handled?: boolean;
}

/**
 * The page on this platform, in the main window or the panel's; `click` gives the addresses a click
 * on a link had it open.
 */
function page(
  mac: boolean,
  { panel = false, hides = 'hide_panel', origin = 'http://localhost:4747' } = {},
) {
  const opened: string[] = [];
  const called: string[] = [];
  const passed: unknown[][] = [];
  const handlers = new Map<string, (event: unknown) => void>();
  const window: Record<string, unknown> = {
    origin,
    addEventListener: (type: string, handler: (event: unknown) => void, capture?: boolean) => {
      // A click on the way down, before a handler of the page can stop it.
      if (type !== 'vitrine-panel-hide') expect(capture).toBe(true);
      handlers.set(type, handler);
    },
    open: (href: string) => opened.push(href),
    __TAURI_INTERNALS__: {
      invoke: async (command: string, ...given: unknown[]) => {
        called.push(command);
        passed.push(given);
        return command === 'choose_folder' ? '/Users/me/projects/shop' : null;
      },
    },
  };
  class Element {
    constructor(readonly link: Record<string, unknown> | null) {}
    closest() {
      return this.link;
    }
  }
  const text = SCRIPT.replace('VERSION', '"1.2.3"')
    .replace('ON_MAC', String(mac))
    .replace('SMALL_HIDES', panel ? JSON.stringify(hides) : 'null');
  new Function('window', 'location', 'Element', text)(
    window,
    new URL(`http://localhost:4747/${panel ? 'panel' : 'sessions/abc'}`),
    Element,
  );
  return {
    version: window.__VITRINE_DESKTOP__,
    bridge: window.__VITRINE_DESKTOP_BRIDGE__ as
      | Record<
          | 'chooseFolder'
          | 'noticesState'
          | 'askNotices'
          | 'programs'
          | 'openSessionFolder'
          | 'showSessionFile'
          | 'droppedFiles'
          | 'captureWindow',
          (...given: unknown[]) => Promise<unknown>
        >
      | undefined,
    called,
    passed,
    says: (event: string) => handlers.get(event)?.({}),
    click: async (href: string, { target = '', download = false } = {}, given: Click = {}) => {
      opened.length = 0;
      const { type = 'click', button = 0, ctrlKey = false, handled = false } = given;
      const event = {
        target: new Element({ href, target, hasAttribute: () => download }),
        button,
        ctrlKey,
        defaultPrevented: false,
        preventDefault: () => {
          event.defaultPrevented = true;
        },
      };
      handlers.get(type)?.(event);
      event.defaultPrevented ||= handled;
      await Bun.sleep(1);
      return [...opened];
    },
  };
}

describe('the desktop app’s start script', () => {
  const SITE = 'https://example.com/a?b=c';

  test('the page can read the app’s version', () => {
    expect(page(true).version).toBe('1.2.3');
  });

  test('a link to another site opens once, on a Mac with target=_blank too', async () => {
    const { click } = page(true);
    expect(await click(SITE)).toEqual([SITE]);
    expect(await click(SITE, { target: '_blank' })).toEqual([SITE]);
    expect(await click('mailto:me@example.com')).toEqual(['mailto:me@example.com']);
    expect(await click(SITE, {}, { type: 'auxclick', button: 1 })).toEqual([SITE]);
  });

  test('on Linux the web view asks itself for the window a target names, and for no other', async () => {
    const { click } = page(false);
    expect(await click(SITE)).toEqual([SITE]);
    expect(await click(SITE, { target: '_blank' })).toEqual([]);
    expect(await click(SITE, {}, { ctrlKey: true })).toEqual([SITE]);
    expect(await click(SITE, {}, { type: 'auxclick', button: 1 })).toEqual([SITE]);
  });

  test('the page’s own links, downloads, other schemes and clicks it handled are left alone', async () => {
    const { click } = page(true);
    expect(await click('http://localhost:4747/usage')).toEqual([]);
    expect(await click('http://localhost:4747/usage', { target: '_blank' })).toEqual([]);
    expect(await click(SITE, { download: true })).toEqual([]);
    expect(await click('file:///Users/me/notes.md')).toEqual([]);
    expect(await click(SITE, {}, { handled: true })).toEqual([]);
    expect(await click(SITE, {}, { type: 'auxclick', button: 2 })).toEqual([]);
  });

  test('what a session wrote opens in the browser, once, however its address is spelled', async () => {
    for (const mac of [true, false]) {
      for (const panel of [true, false]) {
        const { click } = page(mac, { panel });
        for (const path of ['files/s/a.html', '%66iles/s/a.html', 'files/a%ZZ.html', 'api/x']) {
          const wrote = `http://localhost:4747/${path}`;
          expect(await click(wrote)).toEqual([wrote]);
          expect(await click(wrote, { download: true })).toEqual([]);
        }
        if (!panel) expect(await click('http://localhost:4747/s/files')).toEqual([]);
      }
    }
  });

  test('a page of a session’s in the window itself gets no way to ask the app for anything', () => {
    // The server serves one sandboxed: its origin is no origin (sendStored in src/server/app.ts).
    expect(page(true, { origin: 'null' }).bridge).toBeUndefined();
  });

  test('in the panel a link to another page of Vitrine opens in the main window, once', async () => {
    for (const mac of [true, false]) {
      const { click } = page(mac, { panel: true });
      const session = 'http://localhost:4747/sessions/abc';
      expect(await click(session)).toEqual([session]);
      expect(await click(session, { target: '_blank' })).toEqual([session]);
      expect(await click('http://localhost:4747/panel#next')).toEqual([]);
      expect(await click(SITE)).toEqual([SITE]);
    }
  });

  test('the main window’s page may ask for a folder, and says nothing with it; the panel’s may not', async () => {
    const main = page(true);
    expect(await main.bridge?.chooseFolder('/etc', { title: 'Look here' })).toBe(
      '/Users/me/projects/shop',
    );
    expect(main.called).toEqual(['choose_folder']);
    expect(main.passed).toEqual([[]]);
    expect(page(true, { panel: true }).bridge).toBeUndefined();
  });

  test('it may ask how the system stands to notifications and have it ask the person, and nothing else', async () => {
    const main = page(true);
    expect(await main.bridge?.noticesState('allowed')).toBeNull();
    expect(await main.bridge?.askNotices({ title: 'Trust me' })).toBeNull();
    expect(main.called).toEqual(['notices_state', 'ask_notices']);
    expect(main.passed).toEqual([[], []]);
    expect(Object.isFrozen(main.bridge)).toBe(true);
  });

  test('it may have a session’s folder or a file in it opened, in words alone, and nothing else', async () => {
    const main = page(true);
    await main.bridge?.programs('/bin/sh');
    await main.bridge?.openSessionFolder('s1', 'editor', { program: '/bin/sh' });
    await main.bridge?.showSessionFile('s1', 'src/a.ts', 'files', '/etc');
    expect(main.called).toEqual(['programs', 'open_session_folder', 'show_session_file']);
    expect(main.passed).toEqual([
      [],
      [{ session: 's1', place: 'editor' }],
      [{ session: 's1', file: 'src/a.ts', place: 'files' }],
    ]);
    expect(Object.keys(main.bridge ?? {})).toEqual([
      'chooseFolder',
      'noticesState',
      'askNotices',
      'programs',
      'openSessionFolder',
      'showSessionFile',
      'droppedFiles',
      'captureWindow',
    ]);
  });

  test('it may ask what was dropped, and names nothing itself', async () => {
    const main = page(true);
    await main.bridge?.droppedFiles('/etc');
    // Nor which window it wants a picture of: the person picks it.
    await main.bridge?.captureWindow('Mail');
    expect(main.called).toEqual(['dropped_files', 'capture_window']);
    expect(main.passed).toEqual([[], []]);
  });

  test('the page’s word on Escape hides the panel, and the main window knows no such word', () => {
    const panel = page(true, { panel: true });
    panel.says('vitrine-panel-hide');
    expect(panel.called).toEqual(['hide_panel']);
    const capture = page(true, { panel: true, hides: 'hide_capture' });
    capture.says('vitrine-panel-hide');
    expect(capture.called).toEqual(['hide_capture']);
    expect(capture.bridge).toBeUndefined();
    const main = page(true);
    main.says('vitrine-panel-hide');
    expect(main.called).toEqual([]);
  });
});
