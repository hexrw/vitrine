// What two computers say to each other about a move (src/server/move/words.ts): read field by field,
// since another computer wrote it; and who may ask for it, at Look, Work and Host.
import { describe, expect, test } from 'bun:test';
import { COMPUTER_MAY, computerMay, relayReach } from '../src/server/computer-may.ts';
import { sameOrigin } from '../src/server/move/facts.ts';
import { isMovePath } from '../src/server/move/routes.ts';
import {
  readFactsAsk,
  readFactsSaid,
  readMoveSaid,
  readOpenAsk,
} from '../src/server/move/words.ts';
import { sessionAnswer } from '../src/server/owner-table.ts';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const HASH = 'a'.repeat(64);

describe('who may ask', () => {
  const routes = [
    ['POST', '/api/link/moves/facts'],
    ['POST', '/api/link/moves'],
    ['GET', `/api/link/moves/${ID}`],
    ['PUT', `/api/link/moves/${ID}/parts/work.bundle`],
    ['POST', `/api/link/moves/${ID}/unpack`],
    ['POST', `/api/link/moves/${ID}/start`],
    ['POST', `/api/link/moves/${ID}/arrived`],
    ['POST', `/api/link/moves/${ID}/cancel`],
  ] as const;

  test('the link’s routes: a computer at Host, and at no other level', () => {
    for (const [method, path] of routes) {
      const at = (['look', 'work', 'host'] as const).map((l) => computerMay(l, method, path));
      expect([path, ...at, computerMay(null, method, path)]).toEqual([
        path,
        false,
        false,
        true,
        false,
      ]);
    }
    expect(COMPUTER_MAY.filter(([, , path]) => path.includes('/moves')).length).toBe(routes.length);
  });

  test('no other spelling, method or route of them', () => {
    for (const [method, path] of [
      ['DELETE', `/api/link/moves/${ID}`],
      ['HEAD', `/api/link/moves/${ID}`],
      ['GET', '/api/link/moves'],
      ['POST', `/api/link/moves/${ID}/`],
      ['POST', `/api/link/moves/${ID}/unpack/x`],
      ['PUT', `/api/link/moves/${ID}/parts/a/b`],
      ['POST', `/api/link//moves/${ID}/start`],
    ] as const) {
      expect(`${method} ${path} ${computerMay('host', method, path)}`).toBe(
        `${method} ${path} false`,
      );
    }
  });

  test('the page’s: no linked computer at any level, and no session, for its plan either', () => {
    for (const [method, path] of [
      ['GET', '/api/sessions/:id/move'],
      ['POST', '/api/sessions/:id/move'],
      ['POST', '/api/sessions/:id/move/cancel'],
      ['POST', '/api/sessions/:id/move/keep'],
    ] as const) {
      expect([path, relayReach(method, path), sessionAnswer(method, path)?.who]).toEqual([
        path,
        'never',
        'owner',
      ]);
      expect(isMovePath(path)).toBe(true);
    }
    expect(isMovePath('/api/sessions/x/moves')).toBe(false);
  });
});

describe('what is read', () => {
  const open = {
    id: ID,
    session: 's1',
    count: 1,
    title: 'x',
    top: '/work/shop',
    origin: null,
    bytes: 10,
    list: { name: 'pack.json', size: 5, sha256: HASH },
  };

  test('a move that is opened: an id, a session and a whole path, or nothing', () => {
    expect(readOpenAsk(open)).toEqual(open);
    for (const wrong of [
      { id: '../../etc' },
      { session: '../x' },
      { session: '.hidden' },
      { top: 'work/shop' },
      { top: '/work\0/shop' },
      { count: 0 },
      { bytes: -1 },
      { bytes: Number.NaN },
      { list: { name: 'pack.json', size: 5, sha256: 'x' } },
    ]) {
      expect([wrong, readOpenAsk({ ...open, ...wrong })]).toEqual([wrong, null]);
    }
    expect(readOpenAsk(null)).toBeNull();
  });

  test('what is asked at step 0: a path in the home folder stays in it', () => {
    const ask = {
      session: 's1',
      folder: null,
      top: '/a/b',
      kind: 'git',
      origin: 'o',
      worktree: null,
    };
    expect(readFactsAsk({ ...ask, fromHome: 'a/b' })?.fromHome).toBe('a/b');
    expect(readFactsAsk({ ...ask, fromHome: '../b' })?.fromHome).toBeNull();
    expect(readFactsAsk({ ...ask, kind: 'disk' })?.kind).toBeNull();
    expect(readFactsAsk({ ...ask, session: 'a/b' })).toBeNull();
  });

  test('an answer’s words are one plain line, and its states are known ones', () => {
    expect(
      readMoveSaid({ state: 'undone', why: `no\u202e\n${'x'.repeat(900)}` })?.why?.length,
    ).toBe(400);
    expect(readMoveSaid({ state: 'elsewhere' })).toBeNull();
    expect(readMoveSaid({ state: 'receiving', parts: { a: 3, b: -1, c: 'x' } })?.parts).toEqual({
      a: 3,
    });
    const facts = {
      level: 'host',
      claude: '2.1.0',
      folder: { path: '/w', state: 'free' },
      conversation: 'none',
      record: 'none',
      repository: { state: 'there', path: 'relative' },
    };
    const said = readFactsSaid({ facts, copy: null }, 'Second');
    expect(said?.facts).toMatchObject({ name: 'Second', repository: null, signedIn: true });
    expect(readFactsSaid({ facts: { ...facts, level: 'all' } }, 'Second')).toBeNull();
  });
});

test('one repository, however its address is written', () => {
  const one = 'git@forge.test:shop/web.git';
  for (const same of [
    'https://forge.test/shop/web',
    'ssh://git@forge.test/shop/web.git',
    'ssh://git@forge.test:22/shop/web.git',
    'https://user:pass@forge.test/Shop/Web.git/',
  ]) {
    expect([same, sameOrigin(one, same)]).toEqual([same, true]);
  }
  expect(sameOrigin(one, 'https://forge.test/shop/api')).toBe(false);
  expect(sameOrigin('/srv/shop.git', '/srv/shop.git/')).toBe(true);
});
