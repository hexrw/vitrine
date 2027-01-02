import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SystemNotice } from '@shared/types';
import {
  fromShell,
  isOwnPath,
  phoneOffer,
  SHELL_EVENT,
  SHELL_HANDLER,
  SHELL_LIMITS,
  ShellNotices,
  shellNotice,
  shellNotifies,
  type ToShell,
  tellShell,
  wayHere,
} from './phone-shell';

const notice: SystemNotice = {
  id: 'ask:a:1',
  kind: 'permission',
  title: 'Fix the checkout',
  subtitle: 'Asks for permission · shop',
  body: 'Bash: bun test',
  picture: '/api/sessions/a/icon.png?size=256',
  group: 'session:a',
  replaces: 'session:a:permission',
  urgent: true,
  sound: false,
  to: '/sessions/h-a',
  actions: [{ id: 'allow', label: 'Allow once' }],
  at: 1,
};

/** A page in the app: what the app puts there, and what it was told. */
function inApp(can: unknown = ['notify']) {
  const told: unknown[] = [];
  const handler = { postMessage: (message: unknown) => void told.push(message) };
  return {
    told,
    page: {
      __VITRINE_NATIVE__: { version: 1, can },
      webkit: { messageHandlers: { [SHELL_HANDLER]: handler } },
    },
  };
}

describe('what the page says to the app', () => {
  test('a notification, whole and in the app’s words, with no button', () => {
    const { page, told } = inApp();
    tellShell(page, shellNotice(notice, true));
    expect(told).toEqual([
      {
        kind: 'notify',
        id: 'ask:a:1',
        title: 'Fix the checkout',
        subtitle: 'Asks for permission · shop',
        body: 'Bash: bun test',
        thread: 'session:a',
        replaces: 'session:a:permission',
        urgent: true,
        sound: false,
        picture: '/api/sessions/a/icon.png?size=256',
        where: '/sessions/h-a',
        onScreen: true,
      },
    ]);
  });

  test('a picture or a page that is not this Vitrine’s is left out', () => {
    const strange = { ...notice, picture: 'https://example.com/a.png', to: '//example.com/s/a' };
    expect(shellNotice(strange, false)).toMatchObject({ picture: null, where: '/' });
    expect(shellNotice({ ...notice, picture: null }, false)).toMatchObject({ picture: null });
  });

  test('nothing in a browser, in an app from before, or in one that cannot notify', () => {
    const { page, told } = inApp(['something']);
    const [browser, older] = [{}, { webkit: { messageHandlers: {} } }];
    for (const one of [page, browser, older, { __VITRINE_NATIVE__: { can: ['notify'] } }]) {
      expect(shellNotifies(one)).toBe(false);
      tellShell(one, { kind: 'permission', ask: true });
    }
    expect(told).toEqual([]);
    expect(shellNotifies(inApp().page)).toBe(true);
  });
});

describe('what the app says to the page', () => {
  test('how the phone stands to them, and where a tap goes', () => {
    for (const state of ['allowed', 'denied', 'not-asked'] as const) {
      expect(fromShell({ kind: 'permission', state })).toEqual({ kind: 'permission', state });
    }
    expect(fromShell({ kind: 'opened', where: '/sessions/h-a' })).toEqual({
      kind: 'opened',
      where: '/sessions/h-a',
    });
  });

  test('nothing else is heard: another kind, another state, a page of another site', () => {
    for (const detail of [
      null,
      'opened',
      {},
      { kind: 'run', where: '/' },
      { kind: 'permission', state: 'yes' },
      { kind: 'opened' },
      { kind: 'opened', where: 'https://example.com/' },
      { kind: 'opened', where: '//example.com/' },
      { kind: 'opened', where: 'javascript:alert(1)' },
    ]) {
      expect(fromShell(detail)).toBeNull();
    }
  });
});

test('a path of this Vitrine alone', () => {
  for (const path of ['/', '/s/a', '/inbox?open=3#top', '/sessions/%C4%8D']) {
    expect(isOwnPath(path)).toBe(true);
  }
  for (const path of [
    '',
    's/a',
    '//example.com',
    '/\\example.com',
    '/s\\a',
    '/a b',
    '/a\n',
    `/${'x'.repeat(SHELL_LIMITS.path)}`,
    7,
    null,
  ]) {
    expect(isOwnPath(path)).toBe(false);
  }
});

describe('by which way this page shows one', () => {
  const browser = { on: true, shell: undefined, device: false, browser: 'granted' };
  const phone = { on: true, shell: 'allowed', device: true, browser: null } as const;

  test('the app around it, the browser here, never a browser on a paired device', () => {
    expect(wayHere(phone)).toBe('shell');
    expect(wayHere(browser)).toBe('browser');
    expect(wayHere({ ...browser, device: true })).toBeNull();
  });

  test('none while it is off here, or not allowed', () => {
    expect(wayHere({ ...phone, on: false })).toBeNull();
    for (const shell of ['denied', 'not-asked', null] as const) {
      // The app is the way there, whatever its web view says of a browser's.
      expect(wayHere({ ...phone, shell, browser: 'granted', device: false })).toBeNull();
    }
    expect(wayHere({ ...browser, on: false })).toBeNull();
    expect(wayHere({ ...browser, browser: 'denied' })).toBeNull();
    expect(wayHere({ ...browser, browser: null })).toBeNull();
  });
});

test('the event that tells of one, and that it is over', () => {
  expect(phoneOffer('{"id":"ask:a:1"}')).toEqual({ id: 'ask:a:1', over: false });
  expect(phoneOffer('{"id":"ask:a:1","over":true}')).toEqual({ id: 'ask:a:1', over: true });
  for (const data of ['', 'null', '{}', '{"id":3}', '{"id":""}']) {
    expect(phoneOffer(data)).toBeNull();
  }
});

// No CI compiles the app, so its side of the contract is read here.
test('the app’s side names the same limits, handler, event, kinds, fields and states', () => {
  const file = '../../../ios/VitrineKit/Sources/VitrineKit/NativeMessage.swift';
  const rules = readFileSync(join(import.meta.dir, file), 'utf8');
  for (const [name, most] of Object.entries(SHELL_LIMITS)) {
    expect(rules).toContain(`static let ${name} = ${most}\n`);
  }
  for (const kind of ['notify', 'permission', 'clear']) expect(rules).toContain(`case "${kind}":`);
  const fields = Object.keys(shellNotice(notice, false));
  const words = [SHELL_HANDLER, SHELL_EVENT, 'allowed', 'denied', 'not-asked', 'opened'];
  for (const word of [...fields, ...words]) expect(rules).toContain(`"${word}"`);
});

describe('the notifications of a page in the app', () => {
  const answers = new Map<string, SystemNotice | 'over' | null>();
  function held() {
    const told: ToShell[] = [];
    const asked: string[] = [];
    let path = '/inbox';
    const shown = new ShellNotices({
      read: async (id) => {
        asked.push(id);
        return answers.get(id) ?? null;
      },
      tell: (message) => void told.push(message),
      path: () => path,
    });
    const kinds = () => told.map((m) => `${m.kind} ${'id' in m ? m.id : ''}`);
    const go = (to: string) => {
      path = to;
    };
    return { shown, told, asked, kinds, go };
  }
  beforeEach(() => {
    answers.clear();
    answers.set(notice.id, notice);
  });

  test('one it is told of is read and shown, and says whether its session is on the screen', async () => {
    const { shown, told, go } = held();
    await shown.hear({ id: notice.id, over: false });
    go('/sessions/h-a');
    await shown.hear({ id: notice.id, over: false });
    expect(told).toEqual([shellNotice(notice, false), shellNotice(notice, true)]);
  });

  test('one that is over, or that the Mac does not answer for, is not shown', async () => {
    const { shown, told } = held();
    answers.set('b', 'over');
    for (const id of ['b', 'c']) await shown.hear({ id, over: false });
    expect(told).toEqual([]);
  });

  test('answered: taken back, also when that is heard while it is still read', async () => {
    const { shown, kinds } = held();
    await shown.hear({ id: notice.id, over: false });
    await shown.hear({ id: notice.id, over: true });
    const reading = shown.hear({ id: notice.id, over: false });
    await shown.hear({ id: notice.id, over: true });
    await reading;
    expect(kinds()).toEqual(['notify ask:a:1', 'clear ask:a:1', 'clear ask:a:1']);
  });

  test('back on the screen, what was answered meanwhile goes, and only that', async () => {
    const { shown, kinds, asked } = held();
    answers.set('b', { ...notice, id: 'b' });
    answers.set('done', { ...notice, id: 'done', kind: 'finished', urgent: false });
    for (const id of [notice.id, 'b', 'done']) await shown.hear({ id, over: false });
    answers.set(notice.id, 'over');
    // No answer is no word that it is over.
    answers.delete('b');
    asked.length = 0;
    await shown.look();
    expect(asked).toEqual([notice.id, 'b']);
    expect(kinds().slice(3)).toEqual(['clear ask:a:1']);
  });
});
