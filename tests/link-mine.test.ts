// What waits for the person, over a link (docs/computers.md, "What waits for you, everywhere"): what
// a computer answers at each level (src/server/link/mine.ts), and what the one that asked believes
// (src/server/link/heard-mine.ts).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { blockText } from '../src/core/computer.ts';
import { type Db, open } from '../src/core/db.ts';
import { markRead, raiseNotification } from '../src/core/inbox.ts';
import { closeRecord, createRecord } from '../src/core/records.ts';
import * as t from '../src/core/schema.ts';
import {
  readDialog,
  readMine,
  readNotification,
  readTodoItem,
} from '../src/server/link/heard-mine.ts';
import { LinkMine } from '../src/server/link/mine.ts';
import type { LinkMine as Answer, ComputerLevel } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-link-mine-'));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
const ID = '11111111-1111-4111-8111-111111111111';
const SECRET = 'words of the session';
let db: Db;
let app: Hono;

beforeAll(() => {
  process.env.VITRINE_HOME = HOME;
  process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
  db = open();
  db.insert(t.sessions)
    .values({ id: 'c1', cwd: '/Users/me/shop', name: SECRET, status: 'idle', updatedAt: 1 })
    .run();
  const self = {
    computer: async () => ({
      id: ID,
      name: 'First',
      kind: 'own' as const,
      url: null,
      vitrine: '1',
      link: 1 as const,
    }),
  };
  const mine = new LinkMine({ db, self, list: async () => [] });
  app = new Hono();
  app.get('/:level', (c) => mine.respond(c, c.req.param('level') as ComputerLevel));
});

afterAll(() => {
  db.sqlite.close();
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

const ask = async (level: ComputerLevel) =>
  (await (await app.request(`/${level}`)).json()) as Answer;

describe('what is answered', () => {
  test('the numbers at Look, the entries from Work on; what is read or answered is gone', async () => {
    const question = createRecord(db, 'c1', { kind: 'question', text: `${SECRET}?` }, 'agent');
    createRecord(db, 'c1', { kind: 'action', text: `${SECRET}!` }, 'agent');
    const raised = raiseNotification(db, { kind: 'note', title: `${SECRET}.` });
    const counts = { needs: 2, asking: 0, questions: 1, actions: 1, reminders: 0, unread: 1 };

    const looks = await app.request('/look');
    const text = await looks.text();
    expect(JSON.parse(text)).toEqual({
      computer: { id: ID, name: 'First' },
      now: expect.any(Number),
      counts,
      todo: null,
      inbox: null,
    });
    expect(text).not.toContain(SECRET);
    const etag = String(looks.headers.get('etag'));
    const again = await app.request('/look', { headers: { 'If-None-Match': etag } });
    expect(again.status).toBe(304);

    for (const level of ['work', 'host'] as const) {
      const said = await ask(level);
      expect(said.counts).toEqual(counts);
      expect(said.todo?.items.map((item) => item.record.text).sort()).toEqual([
        `${SECRET}!`,
        `${SECRET}?`,
      ]);
      expect(said.inbox?.map((n) => n.title)).toEqual([`${SECRET}.`]);
      // What is asked of the other computer is read back as it was said.
      const read = readMine(said);
      expect(read?.todo?.items[0]).toMatchObject({
        record: { id: said.todo?.items[0]?.record.id },
        session: { id: 'c1', name: SECRET },
      });
      expect(read?.inbox?.[0]).toMatchObject({ title: `${SECRET}.`, readAt: null });
    }

    closeRecord(db, String(question?.id), { state: 'answered', answer: 'Yes' }, 'owner');
    markRead(db, [String(raised.id)], true);
    const after = await ask('work');
    expect(after.counts).toMatchObject({ questions: 0, actions: 1, unread: 0 });
    expect(after.inbox).toEqual([]);
  });
});

describe('what is believed', () => {
  const session = { id: 'c1', name: 'Shop', status: 'waiting' };
  const record = { id: 'r1', sessionId: 'c1', kind: 'question', text: 'Which one?', state: 'open' };

  test('an entry of another shape is left out, and does not take the rest with it', () => {
    const said = readMine({
      computer: { id: ID, name: 'Second\u0007\nhere' },
      now: 5,
      counts: { needs: 3, asking: -1, questions: 'x', unread: 2.5 },
      todo: {
        items: [
          null,
          7,
          { record, session: null },
          { record: { ...record, kind: 'goal' }, session },
          { record: { ...record, id: '../x' }, session },
          { record, session },
        ],
        dialogs: 'none',
      },
      inbox: [{ id: 'n1' }, { id: 'n2', title: 'Heard' }],
    });
    expect(said).toMatchObject({
      computer: { id: ID, name: 'Second here' },
      counts: { needs: 3, asking: 0, questions: 0, actions: 0, reminders: 0, unread: 2 },
      todo: { waiting: [], dialogs: [], reminders: [] },
    });
    expect(said?.todo?.items.map((item) => item.record.id)).toEqual(['r1']);
    expect(said?.inbox?.map((n) => n.id)).toEqual(['n2']);
    expect(readMine({ computer: { id: 'x' }, counts: {} })).toBeNull();
    expect(readMine({ computer: { id: ID } })).toBeNull();
    expect(readMine('board')).toBeNull();
  });

  test('its words: no control or format characters, lines kept where there are some, clipped', () => {
    expect(blockText('one\r\ntwo\u0000\u001b[31m\u202e')).toBe('one\ntwo[31m');
    expect(blockText('x'.repeat(50_000))).toHaveLength(20_000);
    expect(blockText('\u200b \n')).toBeNull();
    const read = readTodoItem({ record: { ...record, text: 'a\nb' }, session, later: 1 });
    expect(read?.record.text).toBe('a\nb');
    expect(read).not.toHaveProperty('later');
  });

  test('a path opens in this app alone, a link on the web, a file by its key', () => {
    const about = (path: unknown) =>
      readNotification({
        id: 'n1',
        title: 'x',
        about: { type: 'page', id: 'todo', label: 'To do', path },
      })?.about?.path;
    expect(about('/s/c1?tab=work')).toBe('/s/c1?tab=work');
    for (const path of ['//elsewhere.example', '/\\elsewhere.example', 'javascript:alert(1)', 7]) {
      expect(about(path)).toBeNull();
    }
    const item = { id: 1, kind: 'image', sessionId: 'c1', objectKey: 'ab/cd.png' };
    const attached = (more: object) => {
      const attachments = [{ kind: 'item', itemId: 1, title: null, item: { ...item, ...more } }];
      const read = readTodoItem({ record: { ...record, attachments }, session })?.record;
      const [first] = read?.kind === 'question' ? (read.attachments ?? []) : [];
      return first?.kind === 'item' ? first.item : null;
    };
    expect(attached({})).toMatchObject({ objectKey: 'ab/cd.png', url: null });
    expect(attached({ objectKey: '../../etc/passwd', url: 'javascript:alert(1)' })).toMatchObject({
      objectKey: null,
      url: null,
    });
    expect(attached({ url: 'https://example.com/a' })?.url).toBe('https://example.com/a');
  });

  test('a dialog is a question only with its questions', () => {
    const asked = { question: 'Which?', options: [{ label: 'A' }, { label: 7 }], multiSelect: 1 };
    const dialog = { session, kind: 'question', asking: { callId: 'toolu_1', questions: [asked] } };
    expect(readDialog(dialog)).toMatchObject({
      kind: 'question',
      asking: {
        callId: 'toolu_1',
        questions: [{ options: [{ label: 'A', description: null }], multiSelect: false }],
      },
    });
    expect(readDialog({ ...dialog, asking: null })?.kind).toBe('other');
    expect(readDialog({ ...dialog, kind: 'permission', asking: null })?.kind).toBe('permission');
  });
});
