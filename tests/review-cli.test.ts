// A review reaches a running session (docs/reviews.md): `vitrine session review`, by the owner and
// by another session, and the page's Send. Heavy: a daemon, the fake claude and git.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { addComment, readReview } from '../src/core/reviews.ts';
import * as t from '../src/core/schema.ts';
import { sendsOf } from '../src/core/session-sends.ts';
import { ensureSession } from '../src/core/store.ts';
import { reviewSendRoute } from '../src/server/review-routes.ts';
import type { ReviewResponse } from '../src/shared/types.ts';
import { child } from './run-cli.ts';
import { type Daemon, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

setDefaultTimeout(30_000);

const box = sandbox('vitrine-review-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon | null = null;
type Who = { id: string; claudeSessionId: string };
let shop: Who;
let reviewer: Who;

const SHOP = join(box.work, 'shop');
const git = async (...args: string[]) => {
  const who = ['-c', 'user.name=T', '-c', 'user.email=t@example.org'];
  const r = await child(['git', ...who, ...args], { cwd: SHOP });
  if (r.code !== 0) throw new Error(r.err);
};
const as = (who: Who, ...args: string[]) =>
  vitrine(box, args, {
    env: { VITRINE_TERMINAL: who.id, CLAUDE_CODE_SESSION_ID: who.claudeSessionId },
  });
const screen = async (who: Who) =>
  (await vitrine(box, ['session', 'read', who.id])).out.replace(/\s+/g, ' ');

async function start(name: string): Promise<Who> {
  const cwd = join(box.work, name);
  mkdirSync(cwd, { recursive: true });
  const r = await vitrine(box, ['session', 'new', cwd, '-t', name]);
  const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
  return until(() => {
    const row = getHosted(db, id);
    return row?.claudeSessionId ? { id: row.id, claudeSessionId: row.claudeSessionId } : null;
  }, `${name} to be ready`);
}

beforeAll(async () => {
  mkdirSync(SHOP, { recursive: true });
  await git('init', '-q', '-b', 'main');
  writeFileSync(join(SHOP, 'total.ts'), 'one\ntwo\nthree\n');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'first');
  await git('checkout', '-q', '-b', 'fix/total');
  writeFileSync(join(SHOP, 'total.ts'), 'one\ntwo by the session\nthree\n');
  daemon = await startDaemon(box);
  shop = await start('shop');
  reviewer = await start('docs');
  ensureSession(db, shop.claudeSessionId, { cwd: SHOP });
  db.update(t.sessions)
    .set({ branch: 'fix/total' })
    .where(eq(t.sessions.id, shop.claudeSessionId))
    .run();
});
afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

describe('vitrine session review', () => {
  test('without a comment it says what the session changed', async () => {
    const r = await as(reviewer, 'session', 'review', shop.id);
    expect(r.out).toContain('(fix/total');
    expect(r.out).toContain('  total.ts  not committed');
  });

  test('a session reviews another in its own name, and nothing is kept as the owner’s', async () => {
    const on = ['session', 'review', shop.id, '-m', 'total.ts:2 Say which two.'];
    const dry = await as(reviewer, ...on, '--dry-run');
    expect(dry.out).toContain('from another Claude Code session, "docs", and not from the owner');
    expect(dry.out).toContain('total.ts, line 2\n```\ntwo by the session\n```\n> Say which two.');
    expect(sendsOf(db, shop.claudeSessionId)).toEqual([]);
    const r = await as(reviewer, ...on);
    expect({ err: r.err, code: r.code }).toEqual({ err: '', code: 0 });
    expect(await screen(shop)).toContain('Say which two.');
    expect(sendsOf(db, shop.claudeSessionId)[0]).toMatchObject({ via: 'prompt' });
    expect(db.select().from(t.reviews).all()).toEqual([]);
  });

  test('refused: its own work, a file it did not change, a line that is not there', async () => {
    const no = async (who: Who, comment: string) =>
      (await as(who, 'session', 'review', shop.id, '-m', comment)).err;
    expect(await no(shop, 'total.ts:2 Me.')).toContain('does not review itself');
    expect(await no(reviewer, 'secret.txt Show me.')).toContain('not a file this session changed');
    expect(await no(reviewer, 'total.ts:9 What?')).toContain('has 3 lines');
    expect(await no(reviewer, 'total.ts')).toContain('expected "PATH:FROM-TO words"');
  });
});

test('the page’s Send types the owner’s comments once; asked again, it types nothing', async () => {
  const id = shop.claudeSessionId;
  await addComment(db, id, {
    repository: null,
    path: 'total.ts',
    place: 'uncommitted',
    side: 'new',
    from: 2,
    to: 2,
    seen: 'two by the session',
    text: 'Keep the number.',
  });
  const draft = (await readReview(db, id)).draft?.id;
  const told: string[][] = [];
  const app = new Hono();
  const body = (req: Request) => req.json() as Promise<Record<string, unknown>>;
  const socket = join(box.data, 'terminals', 'daemon.sock');
  reviewSendRoute(app, db, body, { socket, notify: (ids) => told.push(ids) });
  const press = (review: unknown) =>
    app.request(`/api/hosted-sessions/${shop.id}/review/send`, {
      method: 'POST',
      body: JSON.stringify({ review }),
    });
  expect((await press(5)).status).toBe(400);
  expect((await press('none')).status).toBe(404);
  const [one, two] = await Promise.all([press(draft), press(draft)]);
  expect([one.status, two.status].sort()).toEqual([200, 409]);
  const sent = (await (await press(draft)).json()) as ReviewResponse;
  expect(sent).toMatchObject({ draft: null, last: { id: draft, state: 'sent' } });
  const shown = await until(async () => {
    const text = await screen(shop);
    return text.includes('reply: I read your changes') ? text : null;
  }, 'the comments on the screen, and the answer');
  // The fake's answer says the prompt again, so what was typed is counted by its own mark.
  expect(shown.split('> I read your changes').length - 1).toBe(1);
  expect(shown).toContain('Keep the number.');
  expect(told).toEqual([[id]]);
});
