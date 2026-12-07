// `vitrine action`, `action list` and `action sweep` as a child process, as a session runs
// them: one item per thing, changed by its short name or its key, closed when the owner
// says so; and `human --re` and `card` with action items.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { type Db, open } from '../src/core/db.ts';
import { createRecord, getRecord, listRecords, listVersions } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { DAY_MS } from '../src/core/todo.ts';
import type { ActionRecord } from '../src/shared/types.ts';
import { makeCli } from './run-cli.ts';

// Several child processes per test: more than the default 5 s on a slow machine.
setDefaultTimeout(30_000);

const SID = 'actions-cli';
const cli = makeCli('vitrine-actions-cli-', SID);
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
const actions = (sid = SID) =>
  listRecords(store$(), sid).filter((r): r is ActionRecord => r.kind === 'action');
const DRAFT = 'Thanks for the review!\n\n  - the total is recomputed on the server\n';

describe('help', () => {
  test('each command explains itself, with examples', async () => {
    for (const name of [['action'], ['action', 'list'], ['action', 'sweep']]) {
      const r = await run([...name, '--help']);
      expect(r.code).toBe(0);
      expect(r.out).toContain(`usage: vitrine ${name.join(' ')}`);
      expect(r.out).toContain('examples:');
    }
    expect((await run(['--help'])).out).toMatch(/action list\s+List the open action items/);
  });
});

describe('one item per thing', () => {
  test('records an item with its draft as written', async () => {
    const r = await run(
      [
        'action',
        'Post the review reply on the pull request',
        '--kind',
        'comment',
        '--where',
        'https://github.com/acme/shop/pull/7',
        '--key',
        'pr7-reply',
        '--draft',
        '-',
      ],
      { stdin: DRAFT },
    );
    expect(r).toMatchObject({ code: 0, err: '' });
    expect(r.out).toBe(
      'recorded a1 action "Post the review reply on the pull request" (comment, with a draft)\n',
    );
    expect(actions()[0]).toMatchObject({
      actionKind: 'comment',
      where: 'https://github.com/acme/shop/pull/7',
      key: 'pr7-reply',
      draft: DRAFT,
      createdBy: 'agent',
    });
  });

  test('a second new item lists the open ones, with the hint to update instead', async () => {
    const r = await run([
      'action',
      'Send the release date to support',
      '--kind',
      'message',
      '--to',
      '#support',
    ]);
    expect(r.code).toBe(0);
    const lines = r.out.trimEnd().split('\n');
    expect(lines[0]).toBe(
      'recorded a2 action "Send the release date to support" (message, to #support)',
    );
    expect(lines[1]).toStartWith('also open for the owner here; when one is the same thing');
    expect(lines[2]).toMatch(
      /^ {2}a1 {2}comment {3}Post the review reply on the pull request {2}https:\/\/github\.com\/acme\/shop\/pull\/7 {2}\(unchanged \d+ min, expires in 30 d\)$/,
    );
    expect(lines).toHaveLength(3);
  });

  test('the same key updates the item: a new version, no second item', async () => {
    const r = await run([
      'action',
      'Post the review reply on the pull request',
      '--key',
      'pr7-reply',
      '--draft',
      'Thanks, fixed.',
    ]);
    expect(r.out).toBe(
      'updated a1 action "Post the review reply on the pull request" (key pr7-reply, version 2)\n',
    );
    expect(actions()).toHaveLength(2);
    const a1 = actions()[0]!;
    expect(a1.draft).toBe('Thanks, fixed.');
    expect(listVersions(store$(), a1.id)?.map((v) => (v.record as ActionRecord).draft)).toEqual([
      DRAFT,
      'Thanks, fixed.',
    ]);
  });

  test('by its short name: show it, change it, keep it open, close it', async () => {
    const shown = await run(['action', 'a1']);
    expect(shown.out).toMatch(
      /^a1 action open \(comment\), version 2, changed \d+ min ago by a session, expires in 30 d\n/,
    );
    expect(shown.out).toContain('where  https://github.com/acme/shop/pull/7\n');
    expect(shown.out).toEndWith('draft:\nThanks, fixed.\n');

    expect((await run(['action', 'a1', '--draft', 'Thanks, fixed and tested.'])).out).toBe(
      'updated a1 action "Post the review reply on the pull request" (version 3)\n',
    );
    expect((await run(['action', 'a1', 'Post the reply on pull request 7'])).out).toBe(
      'updated a1 action "Post the reply on pull request 7" (version 4)\n',
    );
    expect((await run(['action', 'a1', 'open'])).out).toMatch(
      /^kept a1 open: still needed \(expires in 30 d\)\n$/,
    );
    expect(listVersions(store$(), actions()[0]!.id)).toHaveLength(4);

    const bad = await run(['action', 'a1', 'expired']);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('a1 takes open, done or dropped, not expired');
    expect((await run(['mark', 'a1', 'expired'])).err).toContain('set by Vitrine itself');
    expect((await run(['action', 'a9', 'done'])).err).toContain('no record a9 in this session');

    expect((await run(['action', 'a1', 'done'])).out).toBe('marked a1 done\n');
    expect(actions()[0]).toMatchObject({ state: 'done', closedBy: 'agent' });
  });

  test('a question takes the same states; done means answered', async () => {
    await run(['question', 'Keep the old endpoint?', '--default', 'keep it']);
    expect((await run(['action', 'q1', '--draft', 'x'])).err).toContain('q1 is a question');
    expect((await run(['action', 'q1', 'done'])).out).toBe('marked q1 answered\n');
  });

  test('human --re closes the action item it concerns; card lists action items', async () => {
    const r = await run(['human', 'Told support the date', '--manual', '--asked', '--re', 'a2']);
    expect(r.out).toContain('marked a2 action "Send the release date to support" done');
    const card = await run(['card']);
    expect(card.out).toMatch(
      /\nto do {5}a1 {2}done {6}Post the reply on pull request 7 {2}\(comment; where: https:\/\/github\.com\/acme\/shop\/pull\/7; draft: Thanks, fixed and tested\.\)\n/,
    );
    expect(card.out).toContain(
      'a2  done      Send the release date to support  (message; to: #support)',
    );
  });
});

describe('list and sweep', () => {
  test('list shows what is open here, or everywhere', async () => {
    store.ensureSession(store$(), 'elsewhere', { name: 'Billing fix' });
    createRecord(store$(), 'elsewhere', { kind: 'action', text: 'Approve the refund' }, 'agent');
    await run(['action', 'Rotate the API key', '--kind', 'manual']);
    const here = await run(['action', 'list']);
    expect(here.out).toMatch(/^1 open for the owner in this session/);
    expect(here.out).toContain('a3  manual    Rotate the API key');
    expect(here.out).not.toContain('Approve the refund');
    const all = await run(['action', 'list', '--all']);
    expect(all.out).toContain('[Billing fix] a1  manual    Approve the refund');
    expect(all.out).toContain('[actions-] a3  manual    Rotate the API key');
  });

  test('sweep expires what nobody changed, and lists what is stale', async () => {
    const old = createRecord(
      store$(),
      SID,
      { kind: 'action', text: 'Renew the certificate' },
      'agent',
      { now: Date.now() - 40 * DAY_MS },
    )!;
    const stale = createRecord(
      store$(),
      SID,
      { kind: 'action', text: 'Ask Dana for the numbers' },
      'agent',
      { now: Date.now() - 9 * DAY_MS },
    )!;
    const r = await run(['action', 'sweep']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'swept: 1 expired (open and unchanged for 30 d), 0 closed ones deleted for good',
    );
    expect(r.out).toContain('  expired a4 "Renew the certificate"');
    expect(r.out).toMatch(
      /\n {2}a5 {2}manual {4}Ask Dana for the numbers {2}\(unchanged 9 d, expires in 21 d\)\n/,
    );
    expect(r.out).toMatch(/ask the owner about each: still needed \(vitrine action REF open\)/);
    expect(getRecord(store$(), old.id)).toMatchObject({ state: 'expired', closedBy: 'system' });
    expect(getRecord(store$(), stale.id)?.state).toBe('open');
  });
});
