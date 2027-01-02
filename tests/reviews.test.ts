// The owner's comments on a session's changes (docs/reviews.md): the draft, what was looked at and
// what changed since, on real repositories made for the test. Heavy: it runs git.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { sessionFiles } from '../src/core/removal.ts';
import {
  CUT_OFF,
  claimReview,
  diffSince,
  reviewNotSent,
  reviewSent,
  settleReviews,
} from '../src/core/reviews.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { relayReach } from '../src/server/computer-may.ts';
import { NO_SESSION_REVIEWS, sessionRefusal } from '../src/server/owner-table.ts';
import type {
  DiffResponse,
  FileDiffResponse,
  ReviewCommentRequest,
  ReviewResponse,
} from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';
import { child } from './run-cli.ts';

const HOME = mkdtempSync(join(realpathSync(tmpdir()), 'vitrine-reviews-'));
process.env.VITRINE_HOME = join(HOME, 'vitrine');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const REPO = join(HOME, 'shop');
const BRANCH = 'aaaaaaaa-7777-4000-8000-000000000001';
const ON_MAIN = 'aaaaaaaa-7777-4000-8000-000000000002';
const MAIN = join(HOME, 'docs');
const ODD_ONES = 'aaaaaaaa-7777-4000-8000-000000000003';
const ODD = join(HOME, 'odd');

const git = async (cwd: string, ...args: string[]): Promise<string> => {
  const who = { NAME: 'T', EMAIL: 't@example.org' };
  const env: Record<string, string | undefined> = { ...process.env };
  for (const role of ['AUTHOR', 'COMMITTER'])
    for (const [k, v] of Object.entries(who)) env[`GIT_${role}_${k}`] = v;
  const r = await child(['git', ...args], { cwd, env });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.err}`);
  return r.out.trim();
};
const put = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);
const file = (lines: string[]) => `${lines.join('\n')}\n`;

/** Everything in the repository's own folder, by name, size and time; and what git says of it. */
async function standing(dir: string): Promise<string> {
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((e) => {
      const path = join(at, e.name);
      if (e.isDirectory()) return [path, ...walk(path)];
      const st = statSync(path);
      return [`${path} ${st.size} ${st.mtimeMs}`];
    });
  const before = walk(join(dir, '.git')).sort();
  return [...before, await git(dir, '--no-optional-locks', 'status', '--porcelain')].join('\n');
}

let db: Db;
let app: ReturnType<typeof createApp>;

const call = async <T>(method: string, path: string, body?: unknown, status = 200): Promise<T> => {
  const init = {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  const r = await app.request(path, init, LOOPBACK);
  const json = (await r.json()) as T;
  expect({ status: r.status, json }).toEqual({ status, json: expect.anything() });
  return json;
};
const review = (id = BRANCH) => call<ReviewResponse>('GET', `/api/sessions/${id}/review`);
const say = (fields: Partial<ReviewCommentRequest> = {}, id = BRANCH, status = 200) =>
  call<ReviewResponse>(
    'POST',
    `/api/sessions/${id}/review/comments`,
    {
      repository: null,
      path: 'src/total.ts',
      place: 'committed',
      side: 'new',
      from: 5,
      to: 6,
      seen: 'line 5 by the session\nline 6',
      text: 'Round after the subtraction.',
      ...fields,
    },
    status,
  );
/** Sends the draft as the route does once the session has it. */
const send = (id = BRANCH): string => {
  const draft = db
    .select()
    .from(t.reviews)
    .all()
    .find((r) => r.sessionId === id && r.state === 'draft');
  const text = claimReview(db, id, draft?.id ?? '');
  reviewSent(db, draft?.id ?? '');
  return text ?? '';
};
const since = (id: string, reviewId: string, file?: string) =>
  file
    ? call<FileDiffResponse>('GET', `/api/sessions/${id}/diff/file?since=${reviewId}&path=${file}`)
    : call<DiffResponse>('GET', `/api/sessions/${id}/diff?since=${reviewId}`);

beforeAll(async () => {
  for (const dir of [REPO, MAIN, ODD]) {
    mkdirSync(dir, { recursive: true });
    await git(dir, 'init', '-q', '-b', 'main');
  }
  put(REPO, 'src/total.ts', file(numbered(1, 40)));
  put(REPO, 'src/other.ts', file(numbered(1, 5)));
  put(REPO, 'README.md', '# Shop\n');
  await git(REPO, 'add', '-A');
  await git(REPO, 'commit', '-q', '-m', 'first');
  await git(REPO, 'checkout', '-q', '-b', 'fix/total');
  const lines = numbered(1, 40);
  lines[4] = 'line 5 by the session';
  lines.splice(9, 1); // line 10 goes
  put(REPO, 'src/total.ts', file(lines));
  await git(REPO, 'commit', '-q', '-am', 'total');
  put(REPO, 'src/new.ts', 'export const fresh = 1;\n');
  // Nobody's: what somebody else changed on the base meanwhile.
  put(MAIN, 'guide.md', file(numbered(1, 10)));
  await git(MAIN, 'add', '-A');
  await git(MAIN, 'commit', '-q', '-m', 'guide');
  put(MAIN, 'guide.md', file(['line 1 changed', ...numbered(2, 10)]));
  await git(MAIN, 'commit', '-q', '-am', 'guide, by the session');
  const sha = await git(MAIN, 'rev-parse', 'HEAD');

  put(ODD, 'kept/a.txt', 'a\n');
  put(ODD, 'mixed.txt', 'one\ntwo\n');
  put(ODD, 'returns.txt', 'one\ntwo\n');
  put(ODD, 'away.txt', 'away\n');
  await git(ODD, 'add', '-A');
  await git(ODD, 'commit', '-q', '-m', 'first');
  await git(ODD, 'checkout', '-q', '-b', 'fix/odd');

  db = open(join(HOME, 'vitrine', 'vitrine.db'));
  for (const [id, cwd, branch] of [
    [BRANCH, REPO, 'fix/total'],
    [ON_MAIN, MAIN, 'main'],
    [ODD_ONES, ODD, 'fix/odd'],
  ] as const) {
    store.ensureSession(db, id, { cwd });
    db.update(t.sessions).set({ branch }).where(eq(t.sessions.id, id)).run();
  }
  db.insert(t.activityEvents)
    .values({
      sessionId: ON_MAIN,
      at: 1,
      kind: 'commit',
      text: 'c',
      ref: sha,
      detail: JSON.stringify({ dir: MAIN }),
    })
    .run();
  app = createApp({ db, hub: new ChangeHub(5), webRoot: join(HOME, 'no-web') });
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('a session on a branch', () => {
  test('nothing was said yet', async () => {
    expect(await review()).toMatchObject({ draft: null, last: null, earlier: 0, hostedId: null });
  });

  test('comments collect in one draft, and the repository is as it was', async () => {
    const before = await standing(REPO);
    await say();
    await say({ side: 'old', from: 10, to: 10, seen: 'line 10', text: 'Why is this gone?' });
    const r = await say({
      place: 'uncommitted',
      path: 'src/new.ts',
      from: 1,
      to: 1,
      seen: 'export const fresh = 1;',
      text: 'Name it.',
    });
    expect(r.last).toBeNull();
    expect(r.draft).toMatchObject({ state: 'draft', compares: true });
    expect(
      r.draft?.comments.map((c) => [c.path, c.side, c.from, c.lines, c.since, c.lineNow]),
    ).toEqual([
      ['src/total.ts', 'new', 5, 'line 5 by the session\nline 6', 'same', 5],
      ['src/total.ts', 'old', 10, 'line 10', 'same', null],
      ['src/new.ts', 'new', 1, 'export const fresh = 1;', 'same', 1],
    ]);
    expect(await standing(REPO)).toBe(before);
    // A read leaves nothing behind in the data folder either.
    expect(readdirSync(join(HOME, 'vitrine', 'reviews'))).toEqual([BRANCH]);
    expect(readdirSync(join(HOME, 'vitrine', 'reviews', BRANCH, 'objects')).join()).not.toContain(
      'index',
    );
  });

  test('words are changed, a comment is taken back, and its limits are said', async () => {
    const [first, second, third] = (await review()).draft?.comments ?? [];
    const at = `/api/sessions/${BRANCH}/review/comments`;
    const edited = await call<ReviewResponse>('PATCH', `${at}/${first?.id}`, {
      text: ' Round last. ',
    });
    expect(edited.draft?.comments[0]?.text).toBe('Round last.');
    await call('PATCH', `${at}/${first?.id}`, { text: '  ' }, 400);
    await call('PATCH', `${at}/none`, { text: 'x' }, 404);
    await call('DELETE', `/api/sessions/${ON_MAIN}/review/comments/${second?.id}`, undefined, 404);
    const less = await call<ReviewResponse>('DELETE', `${at}/${third?.id}`);
    expect(less.draft?.comments).toHaveLength(2);
    await say({ text: '' }, BRANCH, 400);
    await say({ from: 6, to: 5 }, BRANCH, 400);
    await say({ path: '../outside' }, BRANCH, 400);
    // A file of the repository that the session did not change cannot be read through a comment.
    await say({ path: 'README.md', from: 1, to: 1, seen: undefined }, BRANCH, 409);
    await say({ repository: '/etc' }, BRANCH, 409);
    await say({}, 'no-such-session', 404);
  });

  test('sent once, as one prompt; a comment that was sent stays as it is', async () => {
    const draft = (await review()).draft;
    const text = send();
    expect(text).toContain(
      '1. src/total.ts, lines 5 to 6\n```\nline 5 by the session\nline 6\n```\nRound last.',
    );
    expect(text).toContain('2. src/total.ts, line 10 as it was before your change\n```\nline 10');
    expect(claimReview(db, BRANCH, draft?.id ?? '')).toBeNull();
    const r = await review();
    expect(r).toMatchObject({ draft: null, last: { id: draft?.id, state: 'sent' } });
    const sent = `/api/sessions/${BRANCH}/review/comments/${r.last?.comments[0]?.id}`;
    await call('PATCH', sent, { text: 'x' }, 409);
    await call('DELETE', sent, undefined, 409);
    expect(((await since(BRANCH, r.last?.id ?? '')) as DiffResponse).files).toEqual([]);
  });

  test('since then: only what changed, committed or not, and what became of each comment', async () => {
    const lines = ['above 1', 'above 2', ...numbered(1, 40)];
    lines[6] = 'line 5 rounded last'; // the comment's line, which moved by two
    lines[11] = 'line 10'; // the removed line is back
    put(REPO, 'src/total.ts', file(lines));
    await git(REPO, 'commit', '-q', '-am', 'rounded');
    put(REPO, 'src/new.ts', 'export const fresh = 2;\n');
    put(REPO, 'src/later.ts', 'export {};\n');
    const before = await standing(REPO);
    const id = (await review()).last?.id ?? '';
    const d = (await since(BRANCH, id)) as DiffResponse;
    expect(d.files.map((f) => [f.path, f.status])).toEqual([
      ['src/later.ts', 'added'],
      ['src/new.ts', 'modified'],
      ['src/total.ts', 'modified'],
    ]);
    expect(d).toMatchObject({ uncommitted: [], since: { leftOut: 0 } });
    expect(d.since?.tree).toMatch(/^[0-9a-f]{40,64}$/);
    const f = (await since(BRANCH, id, 'src/total.ts')) as FileDiffResponse;
    expect(f.diff).toContain('-line 5 by the session\n');
    expect(f.diff).toContain('+line 5 rounded last\n');
    // The base's version is not in it: what was compared is what was looked at.
    expect(f.diff).not.toContain('-line 5\n');
    expect(await since(BRANCH, id, 'README.md')).toMatchObject({ reason: 'not-in-diff' });
    expect((await review()).last?.comments.map((c) => c.since)).toEqual(['changed', 'changed']);
    expect(await standing(REPO)).toBe(before);
  });

  test('asked twice at once, the files are looked at once; asked later, again', async () => {
    const id = (await review()).last?.id ?? '';
    const [one, two] = await Promise.all([diffSince(db, BRANCH, id), diffSince(db, BRANCH, id)]);
    expect(one.files.length).toBeGreaterThan(0);
    expect(two).toBe(one);
    expect(await diffSince(db, BRANCH, id)).not.toBe(one);
    const said = await Promise.all([review(), review()]);
    expect(said[1].last).toEqual(said[0].last);
  });

  test('a second round is written on what changed since the first', async () => {
    const id = (await review()).last?.id ?? '';
    const r = await say({
      place: 'since',
      since: id,
      from: 7,
      to: 7,
      seen: 'line 5 rounded last',
      text: 'Better.',
    });
    expect(r.draft?.comments[0]).toMatchObject({
      place: 'since',
      from: 7,
      since: 'same',
      lineNow: 7,
    });
    await say({ place: 'since', since: 'none', from: 7, to: 7 }, BRANCH, 404);
  });

  test('lines that moved while they were read are found again; those that went keep their words', async () => {
    const moved = await say({
      place: 'committed',
      from: 20,
      to: 20,
      seen: 'line 30',
      text: 'Moved.',
    });
    expect(moved.draft?.comments[1]).toMatchObject({
      from: 32,
      to: 32,
      lines: 'line 30',
      since: 'same',
    });
    const gone = await say({
      place: 'committed',
      from: 20,
      to: 20,
      seen: 'not there',
      text: 'Gone.',
    });
    expect(gone.draft?.comments[2]).toMatchObject({
      from: 20,
      lines: 'not there',
      since: 'changed',
    });
  });

  test('a try that failed is a draft again with the reason, and what was begun meanwhile joins it', async () => {
    const first = (await review()).draft?.id ?? '';
    claimReview(db, BRANCH, first);
    expect((await review()).draft).toMatchObject({ id: first, state: 'sending' });
    expect(() => claimReview(db, BRANCH, first)).toThrow('being sent now');
    await say({ place: 'committed', from: 1, to: 1, seen: 'above 1', text: 'Meanwhile.' });
    reviewNotSent(db, first, 'It shows a question.');
    const r = await review();
    expect(r.draft).toMatchObject({ id: first, state: 'draft', why: 'It shows a question.' });
    expect(r.draft?.comments.map((c) => c.text)).toEqual([
      'Better.',
      'Moved.',
      'Gone.',
      'Meanwhile.',
    ]);
    claimReview(db, BRANCH, first);
    settleReviews(db); // the server started again
    expect((await review()).draft).toMatchObject({ state: 'draft', why: CUT_OFF });
  });
});

describe('a session on the main branch, in the commits it made', () => {
  test('a comment on a commit of its own; another commit is refused', async () => {
    const sha = await git(MAIN, 'rev-parse', 'HEAD');
    const first = await git(MAIN, 'rev-parse', 'HEAD^');
    const at = { path: 'guide.md', place: 'commit', from: 1, to: 1 } as const;
    const r = await say({ ...at, sha, seen: 'line 1 changed' }, ON_MAIN);
    expect(r.draft?.comments[0]).toMatchObject({ sha, lines: 'line 1 changed', since: 'same' });
    await say({ ...at, sha, side: 'old', seen: 'line 1' }, ON_MAIN);
    await say({ ...at, sha: first, seen: 'line 1' }, ON_MAIN, 409);
  });

  test('removed for good, its comments and what they looked at go', async () => {
    const folder = join(HOME, 'vitrine', 'reviews', ON_MAIN);
    expect(existsSync(folder)).toBe(true);
    expect(sessionFiles([ON_MAIN], [])).toContain(folder);
  });
});

describe('a working tree git is particular about', () => {
  const at = { place: 'uncommitted', from: null, to: null, seen: undefined } as const;
  const onOdd = async (path: string) => {
    const r = await review(ODD_ONES);
    return [...(r.draft?.comments ?? []), ...(r.last?.comments ?? [])].find((c) => c.path === path);
  };

  test('a link in a folder’s place and mixed line ends do not keep the rest from being looked at', async () => {
    await git(ODD, 'config', 'core.autocrlf', 'input');
    await git(ODD, 'config', 'core.safecrlf', 'true');
    rmSync(join(ODD, 'kept'), { recursive: true });
    symlinkSync('elsewhere', join(ODD, 'kept'));
    put(ODD, 'mixed.txt', 'one\r\ntwo\nthree\n');
    const r = await say({ ...at, path: 'mixed.txt', from: 3, to: 3, seen: 'three' }, ODD_ONES);
    expect(r.draft).toMatchObject({ compares: true, comments: [{ from: 3, since: 'same' }] });
  });

  test('a return inside a line ends none', async () => {
    put(ODD, 'returns.txt', 'one\rand a half\ntwo\nthree\n');
    const lines = { from: 1, to: 2, seen: 'one\rand a half\ntwo' };
    await say({ ...at, path: 'returns.txt', ...lines }, ODD_ONES);
    expect(await onOdd('returns.txt')).toMatchObject({
      from: 1,
      to: 2,
      lines: 'one and a half\ntwo',
      since: 'same',
    });
  });

  test('a comment on a deleted file: nothing changed until the file is back', async () => {
    rmSync(join(ODD, 'away.txt'));
    await say({ ...at, path: 'away.txt', text: 'Keep it.' }, ODD_ONES);
    expect(await onOdd('away.txt')).toMatchObject({ since: 'same' });
    put(ODD, 'away.txt', 'away\n');
    expect(await onOdd('away.txt')).toMatchObject({ since: 'changed' });
  });

  test('a comment written while the others are sent begins a review with a look of its own', async () => {
    const late = say({ ...at, path: 'mixed.txt', text: 'Late.' }, ODD_ONES);
    // It has read that there is a draft, and waits for git.
    await Bun.sleep(0);
    send(ODD_ONES);
    const r = await late;
    expect(r.last?.comments).toHaveLength(3);
    expect(r.draft?.comments.map((c) => c.text)).toEqual(['Late.']);
    expect(r.draft?.compares).toBe(true);
  });

  test('new files past the ones that are listed are left out, and are not called deleted', async () => {
    put(ODD, 'z-last.txt', 'z\n');
    send(ODD_ONES);
    await say({ ...at, path: 'z-last.txt', text: 'Seen.' }, ODD_ONES);
    send(ODD_ONES);
    const last = (await review(ODD_ONES)).last?.id ?? '';
    for (let i = 0; i < 201; i++) put(ODD, `many/${i}.txt`, '');
    const d = (await since(ODD_ONES, last)) as DiffResponse;
    expect(d.files.find((f) => f.path === 'z-last.txt')).toBeUndefined();
    expect(d.repositories?.[0]?.since?.leftOut).toBeGreaterThan(0);
    expect(await onOdd('z-last.txt')).toMatchObject({ since: 'unknown' });
    rmSync(join(ODD, 'many'), { recursive: true });
  });

  test('restored without what it looked at, a review offers no comparison, and a read makes no folder', async () => {
    const folder = join(HOME, 'vitrine', 'reviews', ODD_ONES);
    rmSync(folder, { recursive: true });
    expect((await review(ODD_ONES)).last).toMatchObject({ compares: false });
    expect(existsSync(folder)).toBe(false);
    // The next review makes the folder again, and the one before it has nothing in there.
    await say({ ...at, path: 'mixed.txt', text: 'After.' }, ODD_ONES);
    const r = await review(ODD_ONES);
    expect([r.draft?.compares, r.last?.compares]).toEqual([true, false]);
  });

  test('a file git no longer follows is gone, though it lies there ignored', async () => {
    send(ODD_ONES);
    const last = (await review(ODD_ONES)).last?.id ?? '';
    await git(ODD, 'rm', '-q', '--cached', 'away.txt');
    put(ODD, '.git/info/exclude', 'away.txt\n');
    const d = (await since(ODD_ONES, last)) as DiffResponse;
    expect(d.files.find((f) => f.path === 'away.txt')?.status).toBe('deleted');
  });

  test('lines that end on an empty one are found as they are', async () => {
    put(ODD, 'mixed.txt', 'one\n\nthree\n');
    await say({ ...at, path: 'mixed.txt', from: 1, to: 2, seen: 'one\n' }, ODD_ONES);
    const r = await review(ODD_ONES);
    expect(r.draft?.comments[0]).toMatchObject({ from: 1, to: 2, lines: 'one\n', since: 'same' });
  });
});

describe('who is refused', () => {
  // As they are registered.
  const id = '/api/sessions/:id/review';
  const routes: [string, string][] = [
    ['GET', id],
    ['POST', `${id}/comments`],
    ['PATCH', `${id}/comments/:comment`],
    ['DELETE', `${id}/comments/:comment`],
    ['POST', '/api/hosted-sessions/:id/review/send'],
  ];

  test.each(routes)('a Claude Code session: %s %s', (method, path) => {
    expect(sessionRefusal(method, path)).toContain(NO_SESSION_REVIEWS);
  });

  test.each(routes)('a linked computer, at every level: %s %s', (method, path) => {
    expect(relayReach(method, path)).toBe('never');
  });

  test('a caller from outside without the board access token: what is not sent is not shown', async () => {
    const path = `/api/sessions/${BRANCH}/review`;
    const headers = { 'X-Forwarded-For': '192.0.2.7' };
    const away = await app.request(path, { headers }, LOOPBACK);
    expect([away.status, await away.json()]).toEqual([403, { error: expect.any(String) }]);
    expect((await app.request(path, {}, LOOPBACK)).status).toBe(200);
  });
});
