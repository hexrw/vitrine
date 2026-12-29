// The record commands, run as a child process: goal, criterion, decision,
// verify, untracked, question, human, mark, type, card, and --for on the
// publishing commands.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inferTarget } from '../src/cli/records.ts';
import { type Db, open } from '../src/core/db.ts';
import { listRecords, updateRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import type { WorkRecord } from '../src/shared/types.ts';
import { BASE, makeCli, type Run } from './run-cli.ts';

// Several child processes per test: more than the default 5 s on a slow machine.
setDefaultTimeout(20_000);

const SID = 'records-cli';
const cli = makeCli('vitrine-records-cli-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;

let db: Db | null = null;
const store$ = () => {
  db ??= open();
  return db;
};
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const run = (args: string[], opts?: Parameters<typeof cli.run>[1]) => cli.run(args, opts);
const records = (sid = SID) => listRecords(store$(), sid);
const KINDS = {
  g: 'goal',
  c: 'criterion',
  d: 'decision',
  v: 'verification',
  u: 'untracked',
  q: 'question',
  h: 'human',
} as const;
type Letter = keyof typeof KINDS;
type RecordOf<L extends Letter> = Extract<WorkRecord, { kind: (typeof KINDS)[L] }>;

/** The record a short name such as u1 names, typed by its kind. */
function byRef<L extends Letter>(ref: `${L}${number}`, sid = SID): RecordOf<L> | undefined {
  const kind = Object.entries(KINDS).find(([letter]) => ref.startsWith(letter))?.[1];
  const position = Number(ref.slice(1));
  return records(sid).find((r): r is RecordOf<L> => r.kind === kind && r.position === position);
}

/** The ids of the `added #N` lines, which must be `count` of them. */
function addedIds(out: string, count: number): number[] {
  const ids = added(out);
  expect(ids).toHaveLength(count);
  return ids;
}
const file = (name: string, content = 'x') => {
  const path = join(cli.home, name);
  writeFileSync(path, content);
  return path;
};
const added = (out: string) => [...out.matchAll(/^added #(\d+) /gm)].map((m) => Number(m[1]));
const last = (r: Run) => r.out.trimEnd().split('\n').at(-1);

describe('help', () => {
  test('every record command explains itself, with examples', async () => {
    for (const name of [
      'goal',
      'criterion',
      'decision',
      'verify',
      'untracked',
      'question',
      'human',
      'mark',
      'type',
      'card',
    ]) {
      const r = await run([name, '--help']);
      expect(r.code).toBe(0);
      expect(r.out).toStartWith(`usage: vitrine ${name}`);
    }
    const verify = (await run(['verify', '--help'])).out.replace(/\s+/g, ' ');
    expect(verify).toContain('one of: test, command, browser, screen, code, other');
    expect(verify).toContain('one of: passed, failed, partial, blocked');
    expect((await run(['human', '--help'])).out).toContain('--approved');
    expect((await run(['--help'])).out).toContain("keep this session's card");
  });
});

describe('a bugfix keeps its card', () => {
  test('type, goal and criteria', async () => {
    const type = await run(['type', 'bugfix']);
    expect(type.code).toBe(0);
    expect(type.out).toContain('type      bugfix (set by this session;');
    expect(type.out).toContain('keep: goal, a failing check');
    expect(store.getSession(store$(), SID)).toMatchObject({
      taskType: 'bugfix',
      taskTypeBy: 'agent',
    });
    expect((await run(['goal', 'Removing a coupon updates the total'])).out).toBe(
      'recorded g1 goal "Removing a coupon updates the total"\n',
    );
    expect((await run(['goal', 'Removing a coupon updates the cart total'])).out).toBe(
      'updated g1 goal "Removing a coupon updates the cart total"\n',
    );
    const criteria = await run([
      'criterion',
      'The total drops',
      'The checkout shows the new total',
    ]);
    expect(criteria.out).toBe(
      'recorded c1 criterion "The total drops"\n' +
        'recorded c2 criterion "The checkout shows the new total"\n',
    );
  });

  test('ls names what the type still expects', async () => {
    expect(last(await run(['ls']))).toBe(
      'missing: items, summary, PR link, open criteria c1 c2, reproduction (a failing check ' +
        'before the fix), passing check (vitrine summary, vitrine set --pr URL, vitrine mark ' +
        'REF met -e ID, vitrine verify)',
    );
  });

  test('a failing check, then a passing one that meets a criterion', async () => {
    const [log] = added(
      (await run(['add', file('fail.log'), '-t', 'Cart test before the fix', '-c', 'Line 3.'])).out,
    );
    const failed = await run([
      'verify',
      'Cart test reproduces it',
      '--how',
      'test',
      '--result',
      'failed',
      '-e',
      `#${log}`,
    ]);
    expect(failed.out).toBe(
      `recorded v1 verification "Cart test reproduces it" failed (evidence #${log})\n`,
    );
    const [shot] = added(
      (await run(['add', file('after.png'), '-t', 'Cart after', '-c', 'Total row.'])).out,
    );
    const passed = await run([
      'verify',
      'Removed a coupon in Chrome',
      '--how',
      'browser',
      '--result',
      'passed',
      '-e',
      String(shot),
      '--meets',
      'c1',
    ]);
    expect(passed.code).toBe(0);
    expect(passed.out).toContain(`marked c1 criterion "The total drops" met (evidence #${shot})`);
    expect(byRef('c1')).toMatchObject({ state: 'met', evidence: [shot] });
    expect(byRef('v2')).toMatchObject({ method: 'browser', state: 'passed', evidence: [shot] });
  });

  test('--meets only with a pass, and only a criterion', async () => {
    const fail = await run(['verify', 'x', '--how', 'test', '--result', 'failed', '--meets', 'c2']);
    expect(fail.code).toBe(2);
    expect(fail.err).toContain('only a passed check meets criteria');
    const wrong = await run([
      'verify',
      'x',
      '--how',
      'test',
      '--result',
      'passed',
      '--meets',
      'g1',
    ]);
    expect(wrong.err).toContain('g1 is a goal, not a criterion');
    expect((await run(['verify', 'x', '--how', 'vibes', '--result', 'passed'])).err).toContain(
      '--how must be one of',
    );
    expect((await run(['verify', 'x', '--result', 'passed'])).err).toContain(
      'say how it was checked with --how',
    );
  });

  test('mark ticks a criterion with more evidence and checks states and fields', async () => {
    const [shot] = added(
      (await run(['add', file('checkout.png'), '-t', 'Checkout', '-c', 'Total.'])).out,
    );
    const marked = await run(['mark', 'c2', 'met', '-e', String(shot)]);
    expect(marked.out).toBe(
      `marked c2 criterion "The checkout shows the new total" met (evidence #${shot})\n`,
    );
    expect(byRef('c2')).toMatchObject({ state: 'met', evidence: [shot] });
    expect((await run(['mark', 'c2', 'answered'])).err).toContain(
      'a criterion is one of open, met, failed, dropped',
    );
    expect((await run(['mark', 'c2', '--undo', 'x'])).err).toContain(
      '--undo does not apply to a criterion',
    );
    expect((await run(['mark', 'c9', 'met'])).err).toContain('no record c9 in this session');
    expect((await run(['mark', 'c2'])).err).toContain('give a state, -e ID or a field');
    expect((await run(['mark', 'c2', '-e', 'twelve'])).err).toContain("not an item id: 'twelve'");
  });

  test('the card lists the records by kind, with evidence', async () => {
    const card = await run(['card']);
    expect(card.code).toBe(0);
    const lines = card.out.trimEnd().split('\n');
    expect(lines[0]).toBe('type      bugfix (set by this session; vitrine type TYPE changes it)');
    expect(lines[1]).toBe('goal      g1  open      Removing a coupon updates the cart total');
    // Each met criterion names the check that met it, or says there was none.
    expect(lines[2]).toMatch(/^criteria {2}c1 {2}met {7}The total drops {2}\(met by v2\) {2}#\d+$/);
    expect(lines[3]).toMatch(
      /^ {10}c2 {2}met {7}The checkout shows the new total {2}\(met, without a check\) {2}#\d+$/,
    );
    expect(lines[4]).toMatch(
      /^checks {4}v1 {2}failed {4}Cart test reproduces it {2}\(test\) {2}#\d+$/,
    );
    expect(lines.at(-2)).toBe(`view: ${BASE}/s/${SID}`);
    expect(lines.at(-1)).toBe('missing: summary, PR link (vitrine summary, vitrine set --pr URL)');
  });
});

describe('decisions, changes, questions and the human', () => {
  test('a decision with why and rejected options', async () => {
    const r = await run([
      'decision',
      'Recompute on the server',
      '--why',
      'one source of truth',
      '--rejected',
      'In the browser: drifts',
      '--rejected',
      'Cache it',
    ]);
    expect(r.out).toBe('recorded d1 decision "Recompute on the server"\n');
    expect(byRef('d1')).toMatchObject({
      why: 'one source of truth',
      rejected: [
        { option: 'In the browser', why: 'drifts' },
        { option: 'Cache it', why: null },
      ],
      finding: false,
      outOfScope: false,
    });
  });

  test('--finding: a fact checked, listed on the card before the decisions', async () => {
    const text = 'The ticket says every coupon fails; only percentage coupons do';
    const r = await run(['decision', text, '--finding', '--why', 'read in total.ts']);
    expect(r.out).toBe(`recorded d2 decision "${text}"\n`);
    expect(byRef('d2')).toMatchObject({ finding: true, why: 'read in total.ts' });
    const lines = (await run(['card'])).out.split('\n');
    const at = lines.indexOf(`findings  d2  made      ${text}  (why: read in total.ts)`);
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toStartWith('decisions d1  made      Recompute on the server');
    expect((await run(['mark', 'g1', '--finding'])).err).toContain(
      '--finding does not apply to a goal',
    );
  });

  test('--out-of-scope: left out on the card, and at the end of verified', async () => {
    await run(['decision', 'The receipt rounds too', '--out-of-scope', '--why', 'another ticket']);
    expect(byRef('d3')).toMatchObject({ outOfScope: true, finding: false });
    expect((await run(['card'])).out).toContain(
      '\nleft out  d3  made      The receipt rounds too  (why: another ticket)\n',
    );
    const ending = `\nLeft out:\n- The receipt rounds too: another ticket\nview: ${BASE}/s/${SID}\n`;
    expect((await run(['verified'])).out).toEndWith(ending);
    // Fixed after all: no longer left out.
    await run(['mark', 'd3', 'reversed']);
    expect((await run(['verified'])).out).not.toContain('Left out');
  });

  test('an untracked change: target inferred, undo asked for', async () => {
    const r = await run([
      'untracked',
      'Raised the PHP memory limit',
      '--where',
      'web-1:/etc/php/8.3/fpm/php.ini',
    ]);
    expect(r.out).toBe('recorded u1 untracked "Raised the PHP memory limit"\n');
    expect(r.err).toContain('no --undo: add how to undo it with vitrine mark u1 --undo');
    expect(byRef('u1')).toMatchObject({ target: 'server', undo: null, state: 'open' });
    expect(last(await run(['ls']))).toContain('undo for u1');
    await run(['mark', 'u1', '--undo', 'set memory_limit back to 256M']);
    expect(byRef('u1')?.undo).toBe('set memory_limit back to 256M');
    expect(
      (await run(['untracked', 'Deactivated coupon 4', '--where', 'shop-prod'])).err,
    ).toContain('say what --where is with --target');
    const db = await run([
      'untracked',
      'Deactivated coupon 4',
      '--where',
      'shop-prod',
      '--target',
      'database',
      '--undo',
      'UPDATE coupons SET active = true WHERE id = 4',
    ]);
    expect(db.err).toBe('');
    expect(byRef('u2')).toMatchObject({ target: 'database' });
    expect((await run(['untracked', 'x'])).err).toContain('give what changed and --where');
    const api = await run([
      'untracked',
      'Refunded charge 1',
      '--where',
      'https://api.stripe.com/v1/refunds',
    ]);
    expect(api.out).toBe('recorded u3 untracked "Refunded charge 1"\n');
    expect(byRef('u3')).toMatchObject({
      target: 'service',
      where: 'https://api.stripe.com/v1/refunds',
    });
  });

  test('--target is inferred only when --where makes it plain', () => {
    const cases: [string, string | null][] = [
      ['/etc/hosts', 'file'],
      ['~/.zshrc', 'file'],
      ['./config/app.ini', 'file'],
      ['web-1:/etc/php/8.3/fpm/php.ini', 'server'],
      ['deploy@web-1', 'server'],
      ['ssh://web-1:2222', 'server'],
      ['postgres://db.prod.example.com/shop', 'database'],
      ['redis://cache:6379', 'database'],
      ['https://api.stripe.com/v1/refunds', 'service'],
      ['s3://shop-exports/2026', 'service'],
      ['/etc/nginx, /etc/php', 'file'],
      ['/etc/nginx, web-1:/etc/nginx', null],
      ['web-1', null],
      ['shop-prod.coupons', null],
      ['aws s3://shop-exports (profile prod)', null],
    ];
    for (const [where, target] of cases)
      expect([where, inferTarget(where)]).toEqual([where, target]);
  });

  test('a question, answered by what the human said', async () => {
    expect(
      (await run(['question', 'Keep the old coupon endpoint?', '--default', 'keep it one release']))
        .out,
    ).toBe('recorded q1 question "Keep the old coupon endpoint?"\n');
    const human = await run([
      'human',
      'Said to drop the old endpoint now',
      '--instructed',
      '--asked',
      '--re',
      'q1',
    ]);
    expect(human.out).toBe(
      'recorded h1 human "Said to drop the old endpoint now" (re q1)\n' +
        'marked q1 question "Keep the old coupon endpoint?" answered\n',
    );
    const h1 = byRef('h1');
    expect(h1).toMatchObject({
      kind: 'human',
      category: 'instructed',
      asked: true,
      relatesTo: byRef('q1')?.id,
      createdBy: 'agent',
      state: 'done',
    });
    expect(byRef('q1')).toMatchObject({
      state: 'answered',
      answer: 'Said to drop the old endpoint now',
      settledBy: 'chat',
    });
  });

  test('settled in the chat or dropped with why: the record says how', async () => {
    const sid = 'records-cli-settle';
    store.ensureSession(store$(), sid);
    const s = ['--session', sid];
    await run(['question', 'Ship the beta on Friday?', ...s]);
    await run(['question', 'Keep the dark theme?', ...s]);
    await run(['action', 'Post the release note', ...s]);
    // --re on a question or an action item: no category flag needed.
    const answered = await run(['human', 'Friday is fine', '--asked', '--re', 'q1', ...s]);
    expect(answered.err).toBe('');
    expect(byRef('h1', sid)).toMatchObject({ category: 'supplied', asked: true });
    expect(byRef('q1', sid)).toMatchObject({ state: 'answered', settledBy: 'chat' });
    const done = await run(['human', 'Posted it', '--asked', '--re', 'a1', ...s]);
    expect(done.err).toBe('');
    const a1 = records(sid).find((r) => r.kind === 'action');
    expect(a1).toMatchObject({ state: 'done', settledBy: 'chat' });
    expect(byRef('h2', sid)).toMatchObject({ category: 'manual' });
    // Without --re the flag is still needed.
    expect((await run(['human', 'x', '--asked', ...s])).err).toContain('give exactly one of');
    // Dropped by the session, with why; reopening forgets it.
    const dropped = await run(['mark', 'q2', 'dropped', '--why', 'the theme was cut', ...s]);
    expect(dropped.err).toBe('');
    expect(byRef('q2', sid)).toMatchObject({
      state: 'dropped',
      settledBy: 'session',
      closedWhy: 'the theme was cut',
    });
    await run(['action', 'q2', 'open', ...s]);
    expect(byRef('q2', sid)).toMatchObject({ state: 'open', settledBy: null, closedWhy: null });
    const again = await run(['action', 'q2', 'dropped', '--why', 'asked elsewhere', ...s]);
    expect(again.err).toBe('');
    expect(byRef('q2', sid)).toMatchObject({ closedWhy: 'asked elsewhere', settledBy: 'session' });
  });

  test('a human action needs one category and who started it', async () => {
    expect((await run(['human', 'x', '--asked'])).err).toContain('give exactly one of --approved');
    expect((await run(['human', 'x', '--approved', '--checked', '--asked'])).err).toContain(
      'exactly one',
    );
    expect((await run(['human', 'x', '--approved'])).err).toContain('give --asked');
    expect((await run(['human', 'x', '--approved', '--asked', '--own'])).err).toContain(
      'give --asked',
    );
    const own = await run([
      'human',
      'Checked the cart on their phone',
      '--checked',
      '--own',
      '--re',
      'c1',
    ]);
    expect(own.code).toBe(0);
    expect(byRef('h2')).toMatchObject({ category: 'checked', asked: false });
    const card = (await run(['card'])).out;
    expect(card).toContain(
      'human     h1  instructed Said to drop the old endpoint now  (asked; re q1)',
    );
    expect(card).toContain(
      '          h2  checked   Checked the cart on their phone  (own initiative; re c1; ' +
        'your report, not confirmed by the owner)',
    );
  });

  test('a check the human did counts for the type once they confirm the report of it', async () => {
    const sid = ['--session', 'human-check'];
    await run(['type', 'refactor', ...sid]);
    await run(['goal', 'Split the cart service', ...sid]);
    expect(last(await run(['ls', ...sid]))).toContain('passing check');
    await run([
      'human',
      'Clicked through checkout on staging: works',
      '--checked',
      '--asked',
      ...sid,
    ]);
    expect(last(await run(['ls', ...sid]))).toContain('passing check');
    const report = byRef('h1', 'human-check');
    updateRecord(store$(), report?.id ?? '', { ownerWord: 'confirmed' }, 'owner');
    expect(last(await run(['ls', ...sid]))).not.toContain('passing check');
  });
});

describe('the task type', () => {
  test('lists the types, refuses unknown ones, and none means left alone', async () => {
    const sid = ['--session', 'typed'];
    const list = (await run(['type', ...sid])).out;
    expect(list).toContain('type      not set yet');
    for (const name of [
      'feature',
      'bugfix',
      'investigation',
      'review',
      'ops',
      'docs',
      'refactor',
      'chore',
      'none',
    ]) {
      expect(list).toMatch(new RegExp(`^  ${name} `, 'm'));
    }
    expect((await run(['type', 'bugifx', ...sid])).err).toContain('type: one of feature, bugfix');
    await run(['type', 'none', ...sid]);
    expect(store.getSession(store$(), 'typed')).toMatchObject({
      taskType: null,
      taskTypeBy: 'agent',
    });
    expect((await run(['card', ...sid])).out).toStartWith(
      'type      none: left alone (set by this session)',
    );
  });

  test("the owner's type is kept", async () => {
    store.ensureSession(store$(), 'owned');
    store.setTaskType(store$(), 'owned', 'review', 'owner');
    expect((await run(['type', 'feature', '--session', 'owned'])).out).toBe(
      "kept: the owner set this session's type (review)\n",
    );
  });

  test('ops expects untracked changes, or the statement that there were none', async () => {
    const sid = ['--session', 'ops'];
    await run(['type', 'ops', ...sid]);
    expect(last(await run(['ls', ...sid]))).toContain('untracked changes, or --none');
    expect((await run(['untracked', '--none', ...sid])).out).toBe(
      'recorded d1 decision "Changed nothing outside version control"\n',
    );
    expect(last(await run(['ls', ...sid]))).not.toContain('untracked changes');
  });
});

describe('--for on the publishing commands', () => {
  const sid = ['--session', 'evidence'];

  test('add, note and link attach what they publish to a record', async () => {
    await run(['type', 'feature', ...sid]);
    await run(['criterion', 'Coupons can be removed', ...sid]);
    const r = await run([
      'add',
      file('a.png'),
      file('b.png'),
      '-t',
      'A',
      '-t',
      'B',
      '-c',
      'C.',
      '--for',
      'c1',
      ...sid,
    ]);
    const ids = addedIds(r.out, 2);
    expect(r.out).toContain(`evidence: #${ids[0]} #${ids[1]} -> c1\nview:`);
    const note = await run(['note', 'Checked by hand', '--for', 'c1', ...sid]);
    const noted = addedIds(note.out, 1);
    expect(byRef('c1', 'evidence')?.evidence).toEqual([...ids, ...noted]);
  });

  test('an unknown record fails before anything is published', async () => {
    const before = store.sessionItems(store$(), 'evidence').length;
    const r = await run(['add', file('c.png'), '-t', 'C', '--for', 'v7', ...sid]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('no record v7 in this session');
    expect(store.sessionItems(store$(), 'evidence')).toHaveLength(before);
  });

  test('batch takes "for" per item and for all', async () => {
    await run(['verify', 'Removed a coupon', '--how', 'browser', '--result', 'passed', ...sid]);
    const manifest = JSON.stringify({
      for: 'v1',
      items: [
        { note: 'one', title: 'One', for: 'c1' },
        { note: 'two', title: 'Two' },
      ],
    });
    const r = await run(['batch', '-', ...sid], { stdin: manifest });
    expect(r.code).toBe(0);
    const ids = addedIds(r.out, 2);
    expect(byRef('v1', 'evidence')?.evidence).toEqual(ids);
    expect(byRef('c1', 'evidence')?.evidence).toContain(ids[0]);
    const bad = await run(['batch', '-', ...sid], {
      stdin: JSON.stringify({ items: [{ note: 'x', title: 'X', for: 'q9' }] }),
    });
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('no record q9');
    const wrong = await run(['batch', '-', ...sid], {
      stdin: JSON.stringify({ items: [{ note: 'x', title: 'X', for: 3 }] }),
    });
    expect(wrong.err).toContain('for must be a record name');
  });
});
