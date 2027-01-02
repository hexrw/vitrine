// What a linked computer may ask of this one, by its level (src/server/computer-may.ts), a test for
// each cell of the table in docs/computers.md, "What it may do". That each route the server registers
// has an answer, and that the gate asks for it, is tests/gate.test.ts's.
import { describe, expect, test } from 'bun:test';
import { LEVELS } from '../src/core/computers.ts';
import { computerMay, RELAY_MAY, relayMay, relayReach } from '../src/server/computer-may.ts';
import { atTarget, relayTarget } from '../src/server/link/paths.ts';
import { MAC_ONLY } from '../src/server/mac-only.ts';
import { COMPUTER_NEVER } from './gate-routes.ts';

const HOSTED = '/api/hosted-sessions';
const relayed = (path: string) => `/api/link/relay${path}`;

/** The rows of the table: which levels reach them, and the requests each stands for. */
const ROWS: readonly (readonly [what: string, levels: string, requests: readonly string[]])[] = [
  [
    'conversations, cards, files, usage',
    'work,host',
    [
      'GET /api/sessions/x',
      'GET /api/sessions/x/conversation',
      'GET /api/sessions/x/chat/events',
      'GET /api/sessions/x/diff/file',
      'GET /files/x/shot.png',
      'GET /api/usage/history',
      `GET ${HOSTED}`,
    ],
  ],
  [
    'answer, prompt, terminal, stop, wake, archive, To do, the Inbox, drafts',
    'work,host',
    [
      `POST ${HOSTED}/chat/requests/r1`,
      `POST ${HOSTED}/answers`,
      `POST ${HOSTED}/dialogs/x`,
      `POST ${HOSTED}/x/chat/prompt`,
      `POST ${HOSTED}/x/sdk/send`,
      `GET ${HOSTED}/x/terminal`,
      `POST ${HOSTED}/x/stop`,
      `POST ${HOSTED}/x/wake`,
      `POST ${HOSTED}/archive`,
      'GET /api/todo',
      'POST /api/todo/close',
      'POST /api/todo/later',
      'GET /api/inbox',
      'POST /api/inbox/read',
      `PUT ${HOSTED}/x/chat/kept-draft`,
    ],
  ],
  [
    'starting a session, and routines',
    'host',
    [
      `POST ${HOSTED}`,
      `POST ${HOSTED}/x/branch`,
      `GET ${HOSTED}/start-options`,
      `GET ${HOSTED}/folders`,
      `POST ${HOSTED}/worktrees`,
      `POST ${HOSTED}/clones`,
      'GET /api/routines',
      'POST /api/routines',
      'POST /api/routines/x/run',
      'POST /api/routines/x/skip-next',
    ],
  ],
  ['trying a routine’s check', '', ['POST /api/routines/try-check']],
  ['the vault', '', ['GET /api/vault', 'POST /api/vault/unlock', 'POST /api/vault/agent/get']],
  [
    'logins and tokens',
    '',
    [
      `GET ${HOSTED}/token`,
      'GET /api/connections',
      'PUT /api/connections/jira',
      'POST /api/mail/agent/read',
      'GET /api/access',
      'GET /api/usage/limits',
    ],
  ],
  ['Composio', '', ['GET /api/connections/composio/apps', 'POST /api/composio/agent/call']],
  ['the backup', '', ['GET /api/backup']],
  ['Data and SQL', '', ['GET /api/data/tables', 'POST /api/data/query', 'GET /api/storage']],
  ['remote access', '', ['GET /api/remote', 'POST /api/remote/on', 'POST /api/remote/off']],
  [
    'pairing',
    '',
    [
      'POST /api/remote/pair-code',
      'POST /api/remote/pair',
      'GET /api/remote/devices',
      'POST /api/remote/devices/x/revoke',
      'POST /api/computers/code',
      'POST /api/computers',
    ],
  ],
  ['levels', '', ['POST /api/computers/x/level', 'POST /api/computers/x/revoke']],
  [
    'hooks',
    '',
    ['POST /api/hooks/Stop', 'GET /api/chat/hooks', `POST ${HOSTED}/chat/hooks/install`],
  ],
  [
    'skills and plugins',
    '',
    ['GET /api/skills', 'POST /api/skills/x/off', 'POST /api/skills/plugins/install'],
  ],
  ['the accept switch', '', [`PUT ${HOSTED}/x/auto-accept`]],
  [
    'deleting for good',
    '',
    [
      `DELETE ${HOSTED}/x`,
      `POST ${HOSTED}/remove`,
      'DELETE /api/trash',
      'DELETE /api/trash/7',
      'DELETE /api/work-items/7',
      'DELETE /api/suggestions/7',
    ],
  ],
  ['the slot’s configuration', '', ['GET /api/slot/config', 'PATCH /api/slot/config']],
  ['settings', '', ['PATCH /api/settings', 'POST /api/settings/reset']],
  [
    'the notifications of this computer and of the phones paired with it',
    '',
    ['POST /api/notices/x/claim', 'GET /api/phone-notices/test', 'GET /api/phone-notices/x'],
  ],
  [
    'the desktop app: what it opens and runs, who may ask, the saved actions',
    '',
    [
      'GET /api/desktop/status',
      'POST /api/desktop/work/claim',
      'POST /api/system/agent/request',
      'GET /api/system/requests',
      'POST /api/system/requests/x/answer',
      'GET /api/system/rules',
      'DELETE /api/system/rules/x',
      'GET /api/system/actions',
      'POST /api/system/actions/x/run',
      'POST /api/system/actions/test',
      'GET /api/system/runs/x',
    ],
  ],
  [
    'going on to a third computer',
    '',
    [
      'GET /api/computers',
      'GET /api/at/x/api/sessions',
      'POST /api/at/x/api/hosted-sessions/x/chat/prompt',
      'GET /api/link/board',
      'POST /api/link/pair',
      'GET /api/link/relay/api/sessions',
    ],
  ],
];

describe('the table, cell by cell', () => {
  test('titles, states, what waits and change events: at every level', () => {
    for (const level of LEVELS) {
      for (const [method, path] of [
        ['GET', '/api/link/board'],
        ['GET', '/api/link/events'],
        ['POST', '/api/link/forget'],
      ] as const) {
        expect(`${level} ${path} ${computerMay(level, method, path)}`).toBe(
          `${level} ${path} true`,
        );
      }
    }
  });

  for (const [what, levels, requests] of ROWS) {
    test(`${what}: ${levels || 'never'}`, () => {
      for (const request of requests) {
        const [method = '', path = ''] = request.split(' ');
        const reached = LEVELS.filter((level) => computerMay(level, method, relayed(path)));
        expect(`${request}: ${reached}`).toBe(`${request}: ${levels}`);
      }
    });
  }

  test('each route named for what is never a computer’s is refused at every level', () => {
    for (const [what, routes] of COMPUTER_NEVER) {
      for (const route of routes) {
        const [method = '', path = ''] = route.split(' ');
        expect(`${what}: ${route} ${relayReach(method, path)}`).toBe(`${what}: ${route} never`);
      }
    }
  });

  test('all that is Mac-only is never a computer’s', () => {
    for (const [methods, path] of MAC_ONLY) {
      const method = methods === 'all' || methods === 'writes' ? 'POST' : methods;
      expect(`${method} ${path} ${relayReach(method, path)}`).toBe(`${method} ${path} never`);
    }
  });
});

describe('it refuses by default', () => {
  test('a route no row names, a level this build does not know', () => {
    for (const level of LEVELS) {
      expect(relayMay(level, 'GET', '/api/no-such')).toBe(false);
      expect(relayMay(level, 'POST', '/api/sessions/x/no-such')).toBe(false);
      expect(relayMay(level, 'GET', '/')).toBe(false);
    }
    expect(computerMay(null, 'GET', '/api/link/board')).toBe(false);
    expect(computerMay(null, 'GET', relayed('/api/sessions/x'))).toBe(false);
  });

  test('a method that is not the row’s', () => {
    expect(relayMay('host', 'DELETE', '/api/sessions/x')).toBe(false);
    expect(relayMay('host', 'POST', '/api/sessions/x/conversation')).toBe(false);
  });

  test('no spelling of a route it may not use passes for one it may', () => {
    for (const path of [
      `${HOSTED}/%74oken`,
      `${HOSTED}//token`,
      `${HOSTED}/token/`,
      '/api/%76ault',
      '/API/VAULT',
      '/api/sessions/..%2Fvault',
      '/api/sessions/x%2F..%2F..%2Fbackup',
      '//api/backup',
      '/api/%6cink/board',
    ]) {
      expect(`${path} ${relayMay('host', 'GET', path)}`).toBe(`${path} false`);
    }
  });

  test('where two rows name a route, the stricter one holds', () => {
    // POST /api/hosted-sessions/:id/stop and its like, beside POST /api/hosted-sessions/slot/*.
    expect(relayReach('POST', `${HOSTED}/slot/stop`)).toBe('never');
    expect(relayReach('POST', `${HOSTED}/x/stop`)).toBe('work');
  });

  test('only `never` names an area; a level names each route by itself', () => {
    const areas = RELAY_MAY.filter(({ may }) => may !== 'never').flatMap(({ rules }) =>
      rules.filter(([how, path]) => how === 'all' || how === 'writes' || path.endsWith('/*')),
    );
    expect(areas).toEqual([['GET', '/files/*']]);
  });
});

describe('the paths of a link', () => {
  test('one spelling each: any other names no route', () => {
    expect(relayTarget('/api/link/relay/api/sessions/x')).toBe('/api/sessions/x');
    expect(relayTarget('/api/link/relay')).toBeNull();
    expect(relayTarget('/api/link//relay/api/sessions')).toBeNull();
    expect(atTarget('/api/at/c1/api/sessions/x')).toEqual({
      computer: 'c1',
      path: '/api/sessions/x',
    });
    expect(atTarget('/api/at/c1/files/a/b.png')).toEqual({
      computer: 'c1',
      path: '/files/a/b.png',
    });
    for (const path of [
      '/api/at',
      '/api/at/',
      '/api/at/c1',
      '/api/at//api/sessions',
      '/api/att/x/y',
    ]) {
      expect(`${path} ${atTarget(path)}`).toBe(`${path} null`);
    }
  });
});
