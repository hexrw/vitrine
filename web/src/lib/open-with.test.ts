// The desktop app's Open in … (web/src/lib/open-with.ts): the programs it names, its entries in a
// session's menus, the files it can open and the programs Settings offers.
import { describe, expect, test } from 'bun:test';
import { atRoot, openEntries, openWith, optionsHere } from './open-with';
import { pageMenu } from './session-menu';

const VSCODE = { id: 'vscode', name: 'Visual Studio Code' };
const ZED = { id: 'zed', name: 'Zed' };
const TERMINAL = { id: 'terminal', name: 'Terminal' };
const here = { editors: [VSCODE, ZED], terminals: [TERMINAL] };

describe('what it opens a folder in', () => {
  test('the program chosen when it is here, else the first that is', () => {
    const named = (editorProgram?: string) => openWith(here, { editorProgram }, true)?.editor;
    expect(named('zed')).toBe('Zed');
    expect(named('auto')).toBe('Visual Studio Code');
    expect(named('cursor')).toBe('Visual Studio Code');
    expect(openWith(here, undefined, true)?.terminal).toBe('Terminal');
  });

  test('three entries, by the system’s own word for its file manager; none outside the app', () => {
    const labels = (mac: boolean, programs = here) =>
      openEntries(openWith(programs, {}, mac)).map((e) => e.label);
    expect(labels(true)).toEqual([
      'Open in Visual Studio Code',
      'Open in terminal',
      'Show in Finder',
    ]);
    expect(labels(false, { editors: [], terminals: [] })).toEqual(['Show in Files']);
    expect(openEntries(openWith(null, {}, true))).toEqual([]);
    expect(openEntries(undefined)).toEqual([]);
  });

  test('a session’s page has them after its pull request, and nothing new in a browser', () => {
    const page = { archived: false, prUrl: 'https://example.com/pr/1' };
    const ids = (programs: Parameters<typeof openEntries>[0]) =>
      pageMenu(page, { rename: false, resume: false, openWith: programs }).map((e) => e.id);
    expect(ids(openWith(here, {}, true)).slice(1, 5)).toEqual([
      'openPr',
      'openEditor',
      'openTerminal',
      'openFiles',
    ]);
    expect(ids(null).some((id) => id.startsWith('openE') || id === 'openFiles')).toBe(false);
  });
});

describe('a changed file', () => {
  test('is one of the session’s folder only when that is the repository’s', () => {
    expect(atRoot('/Users/me/shop', '~/shop')).toBe(true);
    expect(atRoot('/home/me/shop/', '~/shop')).toBe(true);
    expect(atRoot('/srv/shop', '/srv/shop')).toBe(true);
    for (const [cwd, repository] of [
      ['/Users/me/shop/web', '~/shop'],
      ['/Users/me/other/shop', '~/shop'],
      ['/srv/shop', '~/shop'],
      ['/srv/shop', null],
      [null, '~/shop'],
    ] as const) {
      expect(atRoot(cwd, repository)).toBe(false);
    }
  });
});

describe('the programs Settings offers', () => {
  const options = [
    { value: 'auto', label: 'The first found' },
    { value: 'vscode', label: 'Visual Studio Code' },
    { value: 'cursor', label: 'Cursor' },
    { value: 'zed', label: 'Zed' },
  ];
  const offered = (value: string, found?: typeof here.editors) =>
    optionsHere(options, found, value).map((o) => o.value);

  test('in the app those here, and the one chosen though it is gone; in a browser all', () => {
    expect(offered('auto', [ZED])).toEqual(['auto', 'zed']);
    expect(offered('cursor', [ZED])).toEqual(['auto', 'cursor', 'zed']);
    expect(offered('auto')).toEqual(['auto', 'vscode', 'cursor', 'zed']);
  });
});
