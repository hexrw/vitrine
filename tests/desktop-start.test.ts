// What the desktop app runs in the page before its own scripts (desktop/src-tauri/src/start.js), on
// a stand-in for the page: which click asks for a new window, the only way a link to another site
// reaches the browser, and that no click asks twice.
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

/** The page on this platform; `click` gives the addresses a click on a link had it open. */
function page(mac: boolean) {
  const opened: string[] = [];
  const handlers = new Map<string, (event: unknown) => void>();
  const window: Record<string, unknown> = {
    addEventListener: (type: string, handler: (event: unknown) => void, capture: boolean) => {
      // On the way down, before a handler of the page can stop it.
      expect(capture).toBe(true);
      handlers.set(type, handler);
    },
    open: (href: string) => opened.push(href),
  };
  class Element {
    constructor(readonly link: Record<string, unknown> | null) {}
    closest() {
      return this.link;
    }
  }
  const text = SCRIPT.replace('VERSION', '"1.2.3"').replace('ON_MAC', String(mac));
  new Function('window', 'location', 'Element', text)(
    window,
    new URL('http://localhost:4747/sessions/abc'),
    Element,
  );
  return {
    version: window.__VITRINE_DESKTOP__,
    click: async (href: string, { target = '', download = false } = {}, given: Click = {}) => {
      opened.length = 0;
      const { type = 'click', button = 0, ctrlKey = false, handled = false } = given;
      const event = {
        target: new Element({ href, target, hasAttribute: () => download }),
        button,
        ctrlKey,
        defaultPrevented: false,
      };
      handlers.get(type)?.(event);
      event.defaultPrevented = handled;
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

  test('on Linux the web view asks for a new window itself, so only a plain link is opened here', async () => {
    const { click } = page(false);
    expect(await click(SITE)).toEqual([SITE]);
    expect(await click(SITE, { target: '_blank' })).toEqual([]);
    expect(await click(SITE, {}, { ctrlKey: true })).toEqual([]);
    expect(await click(SITE, {}, { type: 'auxclick', button: 1 })).toEqual([]);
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
});
