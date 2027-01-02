// vitrine system (src/cli/system.ts) against the routes themselves, in a server of this process
// whose finder says which session asks: it asks and waits, ends with a status for each way it can
// end, and outside a session says what it is for. An app that is a stand-in does the work.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { inputsOf, offeredLine, SYSTEM, systemHelp, valuesOf } from '../src/cli/system.ts';
import { open } from '../src/core/db.ts';
import { NOTHING_READ } from '../src/core/machine.ts';
import { MachineReader } from '../src/core/machine-reads.ts';
import { addSaved, listSaved } from '../src/core/saved-actions.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import {
  answerRequest,
  claimWork,
  endWork,
  latestRequests,
  waitingRequests,
} from '../src/core/system-requests.ts';
import { SavedRuns } from '../src/server/saved-runs.ts';
import { systemRoutes } from '../src/server/system-routes.ts';
import { forRuns, makeCli } from './run-cli.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-system-cli-')));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
const shop = join(ROOT, 'shop');
mkdirSync(shop);
writeFileSync(join(shop, 'report.pdf'), '');

const db = open(join(ROOT, 'vitrine.db'));
let session: string | null = 'sess-shop';
const runs = new SavedRuns();
const app = new Hono();
systemRoutes(app, db, {
  findSession: async () => (session ? { sessionId: session, cwd: shop, pid: 42 } : null),
  machine: new MachineReader(async () => ({ ...NOTHING_READ, battery: true, idleSeconds: 0 })),
  app: { open: () => true, installed: () => true },
  own: () => ({ port: 4747, names: [] }),
  runs,
});
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
const cli = makeCli('vitrine-system-cli-home-', 'sess-shop');
const env = { VITRINE_URL: `http://127.0.0.1:${server.port}` };
const run = (...args: string[]) => cli.run(['system', ...args], { env, cwd: shop });
afterAll(async () => {
  await server.stop(true);
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  session = 'sess-shop';
  db.sqlite.exec(
    'DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM system_actions',
  );
  ensureSession(db, 'sess-shop', { cwd: shop });
  db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, 'sess-shop')).run();
});

/** The person and their app, as soon as something waits. */
async function person(
  allow: boolean,
  outcome: 'done' | 'failed' = 'done',
  output: string | null = null,
) {
  for (let i = 0; i < 200; i++) {
    const [first] = waitingRequests(db);
    if (first) {
      answerRequest(db, first.id, { allow });
      const work = claimWork(db, 'here', { editor: 'auto', terminal: 'auto' });
      if (work) {
        runs.keep(work.id, output);
        endWork(db, work.id, { outcome, say: 'Zed did not open.', output });
      }
      return;
    }
    await Bun.sleep(50);
  }
}
const PAGE = ['open-url', 'http://localhost:5173/cart', '--why', 'the new cart'];

describe('vitrine system', () => {
  test(
    'run asks for a saved action by its name, and prints what it answered and nothing else',
    async () => {
      addSaved(db, {
        name: 'Say hello',
        kind: 'command',
        about: '',
        text: '/bin/echo\n{to}',
        args: [{ name: 'to', type: 'text' }],
        sessions: true,
        whileAway: false,
      });
      const list = await run('list');
      expect(list.out).toContain('"Say hello" --arg to=<text>');
      expect(list.out).not.toContain('echo');
      const asks = ['run', 'say hello', '--arg', 'to=a=b', '--why', 'x'];
      const [done] = await Promise.all([run(...asks), person(true, 'done', 'hello\na=b')]);
      expect(done).toMatchObject({ code: 0, out: 'hello\na=b\n' });
      const other = await run('run', 'Nothing', '--why', 'x');
      expect(other.code).toBe(1);
      expect(other.err).toContain('vitrine system list');
    },
    forRuns(4),
  );

  test(
    'propose hands over a file, asks and returns, and says when it was saved',
    async () => {
      const file = join(shop, 'hello.txt');
      writeFileSync(file, '/bin/echo\n{to}\n');
      const what = ['propose', 'Say hello', '--kind', 'command', '--input', 'to:text'];
      const asked = await run(...what, '--file', file, '--why', 'x');
      expect(asked.code).toBe(0);
      expect(asked.err).toContain('It waits for the person');
      expect(waitingRequests(db)).toHaveLength(1);
      // Out of the way: the person would answer this one before the next command has asked.
      db.sqlite.exec('DELETE FROM system_requests');
      const [saved] = await Promise.all([
        run(...what, '--file', file, '--why', 'x', '--wait', '1'),
        person(true),
      ]);
      expect(saved).toMatchObject({ code: 0 });
      expect(saved.out).toContain('Saved as “Say hello”. Only the person runs it');
      expect(listSaved(db)).toMatchObject([{ text: '/bin/echo\n{to}', sessions: false }]);
      expect((await run(...what, '--file', join(shop, 'none'), '--why', 'x')).code).toBe(2);
      // A file of another folder is not handed over, nor through a link to it.
      const other = join(ROOT, 'other.txt');
      writeFileSync(other, 'words of another folder');
      symlinkSync(other, join(shop, 'link.txt'));
      for (const given of [other, 'link.txt']) {
        const refused = await run(...what, '--file', given, '--why', 'x');
        expect(refused.code).toBe(2);
        expect(refused.err).toContain('in the working folder');
      }
      expect(JSON.stringify(waitingRequests(db))).not.toContain('another folder');
    },
    forRuns(5),
  );

  test('propose takes its inputs as name:type, a text when no type is said', () => {
    expect(inputsOf(['folder:path', 'to'])).toEqual([
      { name: 'folder', type: 'path' },
      { name: 'to', type: 'text' },
    ]);
    for (const bad of ['', ':text', 'a:date', 'a:text:b'])
      expect(() => inputsOf([bad])).toThrow('--input');
  });

  test('run takes its inputs as name=value, each once', () => {
    expect(valuesOf(['a=1=2', 'b='])).toEqual({ a: '1=2', b: '' });
    for (const bad of [['a'], ['=1'], ['a=1', 'a=2']]) expect(() => valuesOf(bad)).toThrow('--arg');
    expect(offeredLine({ name: 'A "b"', args: [] })).toBe('"A \\"b\\""');
  });

  test(
    'asks, waits for the person and says how it ended',
    async () => {
      const [done] = await Promise.all([run(...PAGE), person(true)]);
      expect(done).toMatchObject({
        code: 0,
        out: 'Done. Open an address: http://localhost:5173/cart\n',
      });
      expect(done.err).toContain('It waits for the person');
      const [denied] = await Promise.all([run(...PAGE), person(false)]);
      expect(denied.code).toBe(1);
      expect(denied.err).toContain('did not allow it');
      const [failed] = await Promise.all([
        run('open-folder', '--why', 'x'),
        person(true, 'failed'),
      ]);
      expect(failed.code).toBe(1);
      expect(failed.err).toContain('Zed did not open.');
    },
    forRuns(6),
  );

  test(
    'with no time left it says where to read on, and list, log and cancel do',
    async () => {
      const left = await run(...PAGE, '--wait', '0');
      expect(left.code).toBe(4);
      const [row] = latestRequests(db, { limit: 1 });
      expect(left.err).toContain(`vitrine system log ${row?.id}`);
      expect((await run('list')).out).toContain('Waits for the person  Open an address');
      expect((await run('log', row?.id ?? '')).out).toContain(row?.id ?? 'none');
      expect((await run('cancel', row?.id ?? '')).out).toBe('Taken back.\n');
      const again = await run('cancel', row?.id ?? '');
      expect(again.code).toBe(1);
    },
    forRuns(5),
  );

  test(
    'what is refused is said in one sentence, and never waits',
    async () => {
      const own = await run('open-url', 'http://localhost:4747/', '--why', 'x');
      expect(own.code).toBe(1);
      expect(own.err.trim().split('\n')).toHaveLength(1);
      expect(own.err).toContain('own address');
      expect((await run('show-file', join(ROOT, 'data'), '--why', 'x')).code).toBe(1);
      expect((await run('open-folder', 'finder', '--why', 'x')).code).toBe(2);
      expect((await run('open-url', 'http://localhost:5173/')).code).toBe(2);
      expect(waitingRequests(db)).toEqual([]);
    },
    forRuns(4),
  );

  test(
    'a file is found from the folder it runs in',
    async () => {
      await cli.run(['system', 'show-file', 'report.pdf', '--why', 'x', '--wait', '0'], {
        env,
        cwd: shop,
      });
      expect(waitingRequests(db)).toMatchObject([{ target: 'report.pdf', place: 'files' }]);
    },
    forRuns(1),
  );

  test(
    'outside a session it says what it is for',
    async () => {
      session = null;
      const none = await run(...PAGE);
      expect(none.code).toBe(1);
      expect(none.err).toContain('No Claude Code session asked for this.');
      const alone = await run();
      expect(alone).toMatchObject({ code: 0, out: `${systemHelp()}\n` });
      const gone = await cli.run(['system', 'list'], {
        env: { VITRINE_URL: 'http://127.0.0.1:9' },
      });
      expect(gone.code).toBe(3);
    },
    forRuns(3),
  );

  test('offers the named actions and nothing that allows', () => {
    expect(SYSTEM.map((c) => c.name.slice('system '.length))).toEqual([
      'open-url',
      'open-folder',
      'show-file',
      'run',
      'propose',
      'list',
      'log',
      'cancel',
    ]);
  });
});
