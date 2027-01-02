import { describe, expect, test } from 'bun:test';
import type { SystemNotice } from '@shared/types';
import { browserNotice, CLAIM_AFTER_MS, claimAfter, isInFront, offeredId } from './system-notice';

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

describe('a system notification in a browser', () => {
  test('has the picture, the kind above the text, and the word that replaces the older one', () => {
    expect(browserNotice(notice)).toEqual({
      title: 'Fix the checkout',
      options: {
        body: 'Asks for permission · shop\nBash: bun test',
        icon: '/api/sessions/a/icon.png?size=256',
        badge: '/icon-192.png',
        tag: 'vitrine-session:a:permission',
        renotify: true,
        silent: true,
        data: { to: '/sessions/h-a' },
      },
    });
  });

  test('a quiet one takes the older one’s place without calling again; none without a picture', () => {
    const { options } = browserNotice({ ...notice, urgent: false, picture: null, body: '' });
    expect(options).toMatchObject({
      renotify: false,
      icon: '/icon-192.png',
      body: 'Asks for permission · shop',
    });
    expect(browserNotice({ ...notice, sound: true }).options.silent).toBe(false);
  });

  test('is not shown over the page it leads to, by either of the session’s addresses', () => {
    expect(isInFront(notice, '/sessions/h-a')).toBe(true);
    expect(isInFront(notice, '/s/a')).toBe(true);
    expect(isInFront(notice, '/sessions/h-b')).toBe(false);
    expect(isInFront(notice, '/s/ab')).toBe(false);
    expect(isInFront({ ...notice, group: 'vitrine', to: '/inbox' }, '/inbox')).toBe(true);
    // A test with no session yet, sent from Settings (src/server/notice-routes.ts), is shown there.
    const test = { group: 'vitrine', to: '/settings?group=notifications' };
    expect(isInFront(test, '/settings')).toBe(false);
  });

  test('the page in front asks for it first, the others a moment later', () => {
    expect(claimAfter(true)).toBe(0);
    expect(claimAfter(false)).toBe(CLAIM_AFTER_MS);
  });

  test('the stream’s word names one, and anything else none', () => {
    expect(offeredId('{"id":"ask:a:1"}')).toBe('ask:a:1');
    for (const data of ['', 'x', 'null', '{}', '{"id":3}']) expect(offeredId(data)).toBeNull();
  });
});
