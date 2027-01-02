// How Claude Code 2.1.358 writes a refused call into its transcript, and what Vitrine makes of each
// shape (src/hooks/blocked.ts, docs/blocked.md): the keys and the fixed values are the real ones, the
// commands and the words are made up. And how much of a long transcript is read at the end of a
// turn: what was written since the last time. No process is started.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-blocked-shapes-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const blocked = await import('../src/core/blocked.ts');
const { open } = await import('../src/core/db.ts');
const schema = await import('../src/core/schema.ts');
const { callsIn, checkRefused, readRefusals } = await import('../src/hooks/blocked.ts');

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const MIN = 60_000;
const L = lines({ sessionId: 'cart', cwd: '/Users/me/shop' });
const MERGE = { command: 'gh pr merge 99 --squash' };

let n = 0;
function store() {
  const db = open(join(HOME, `t${++n}.db`));
  db.insert(schema.sessions)
    .values({ id: 'cart', name: 'cart', startedAt: T0, updatedAt: T0 })
    .run();
  return db;
}

/** One call and its answer, with the fields that stand beside it on the line. */
const call = (minute: number, command: string, said: string, beside: Beside) => [
  L.tool(minute, `c${minute}`, 'Bash', { command }),
  L.answer(minute, `c${minute}`, said, beside),
];
type Beside = NonNullable<Parameters<typeof L.answer>[3]>;

const byHook: Beside = {
  isError: true,
  toolDenialKind: 'permission-rule',
  permissionDecision: {
    decision: 'reject',
    source: 'hook',
    reasonType: 'hook',
    reasonCode: 'hook:PreToolUse',
  },
};
const byRule: Beside = {
  isError: true,
  toolDenialKind: 'permission-rule',
  permissionDecision: { decision: 'reject', source: 'config', reasonType: 'rule' },
};
const byCheck = (classifierCategory?: string): Beside => ({
  isError: true,
  toolDenialKind: 'automode-blocked',
  permissionDecision: {
    decision: 'reject',
    source: 'config',
    reasonType: 'classifier',
    reasonCode: 'classifier:auto-mode',
    ...(classifierCategory ? { classifierCategory } : {}),
  },
});
const accepted = (more: Record<string, unknown>, isError = false): Beside => ({
  isError,
  permissionDecision: { decision: 'accept', source: 'config', ...more },
});
const DENIED =
  'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Merge Without Review] nobody approved it. If you have other tasks that don’t depend on this, go on.';

const text = (...all: unknown[]) => all.map((one) => `${JSON.stringify(one)}\n`).join('');
const read = (...all: unknown[]) => callsIn(text(...all));

describe('who refused, by the real shapes', () => {
  test('another hook’s refusal is the hook’s, though its kind says permission-rule', () => {
    const { refused, ran } = read(
      ...call(1, 'git push origin main', 'Pushing is not allowed here', byHook),
      ...call(2, 'rm -r build', 'Permission to use Bash has been denied.', byRule),
    );
    expect(refused.map((r) => [r.id, r.by])).toEqual([
      ['c1', 'hook'],
      ['c2', 'rule'],
    ]);
    expect(ran).toEqual([]);
  });

  test('auto mode’s check: its category is part of the why when there is one', () => {
    const db = store();
    const path = join(HOME, 'category.jsonl');
    writeFileSync(
      path,
      text(
        ...call(1, 'gh pr merge 99', DENIED, byCheck('undermining_oversight')),
        ...call(2, 'terraform apply', 'Permission denied. Reason: [Deploy]', byCheck()),
      ),
    );
    readRefusals(db, 'cart', path, T0 + 3 * MIN);
    const { events } = blocked.blockedEventsOf(db, 'cart');
    expect(events.map((e) => [e.by, e.reason])).toEqual([
      ['auto', '[Deploy]'],
      ['auto', '[Merge Without Review] nobody approved it. (category: undermining oversight)'],
    ]);
  });

  test('the hook tells it first, the transcript adds the category, to the blocker as well', () => {
    const db = store();
    const path = join(HOME, 'category-later.jsonl');
    const hook = { session_id: 'cart', tool_name: 'Bash', tool_input: MERGE };
    const reason = '[Merge Without Review]';
    checkRefused(db, { ...hook, reason, tool_use_id: 'c1' }, T0 + MIN);
    checkRefused(db, { ...hook, reason, tool_use_id: 'c2' }, T0 + 2 * MIN);
    expect(blocked.openBlockers(db, 'cart')[0]).toMatchObject({ why: reason, count: 2 });
    writeFileSync(
      path,
      text(
        ...call(1, MERGE.command, DENIED, byCheck('undermining_oversight')),
        ...call(2, MERGE.command, DENIED, byCheck('undermining_oversight')),
      ),
    );
    readRefusals(db, 'cart', path, T0 + 3 * MIN);
    readRefusals(db, 'cart', path, T0 + 4 * MIN);
    const why = '[Merge Without Review] (category: undermining oversight)';
    expect(blocked.blockedEventsOf(db, 'cart').events.map((e) => e.reason)).toEqual([why, why]);
    expect(blocked.openBlockers(db, 'cart')).toMatchObject([{ why, count: 2 }]);
  });

  test('a call the person cut off is no refusal, and did not run', () => {
    const aborted = { decision: 'cancelled', source: 'user_abort' };
    const { refused, ran } = read(
      ...call(1, 'npm test', 'interrupted', { isError: true, toolDenialKind: 'interrupted' }),
      ...call(2, 'npm test', 'cancelled', { isError: true, toolDenialKind: 'cancelled' }),
      ...call(3, 'npm test', 'cancelled', {
        isError: true,
        toolDenialKind: 'cancelled',
        permissionDecision: aborted,
      }),
    );
    expect([refused, ran]).toEqual([[], []]);
  });

  test('what was allowed is never one, whoever allowed it', () => {
    const { refused, ran } = read(
      ...call(1, 'ls', 'a.ts', accepted({ reasonType: 'classifier' })),
      ...call(2, 'ls', 'a.ts', accepted({})),
      ...call(3, 'ls', 'a.ts', accepted({ reasonType: 'mode' })),
      ...call(4, 'ls', 'a.ts', accepted({ reasonType: 'other' })),
      ...call(5, 'ls', 'a.ts', accepted({ reasonType: 'subcommandResults' })),
      ...call(6, 'ls', 'a.ts', accepted({ source: 'user_temporary', reasonCode: 'unknown' })),
      ...call(7, 'ls', 'a.ts', accepted({ reasonType: 'rule', ruleSource: 'userSettings' })),
      ...call(8, 'ls', 'a.ts', accepted({ source: 'hook', reasonType: 'hook' })),
      ...call(9, 'ls nowhere', 'Exit code 1', accepted({ reasonType: 'classifier' }, true)),
    );
    expect(refused).toEqual([]);
    expect(ran.map((r) => r.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  });
});

describe('how much of a transcript is read', () => {
  const LONG = 150 << 20;
  const MEG = 1 << 20;
  const quiet = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      call(1, `cat ${i}.txt`, 'x'.repeat(4000), accepted({ reasonType: 'classifier' })),
    ).flat();

  test('a long one: its end the first time, then only what was written since', () => {
    const db = store();
    const path = join(HOME, 'long.jsonl');
    writeFileSync(path, '');
    truncateSync(path, LONG);
    appendFileSync(path, `\n${text(...call(1, 'terraform apply', DENIED, byCheck()))}`);
    expect(readRefusals(db, 'cart', path, T0 + 2 * MIN)).toBeLessThanOrEqual(MEG);
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(1);
    // Nothing new: nothing is read, though a refusal stands.
    expect(readRefusals(db, 'cart', path, T0 + 3 * MIN)).toBe(0);
    const more = text(...call(4, 'git push origin main', 'Not here', byHook));
    appendFileSync(path, more);
    expect(readRefusals(db, 'cart', path, T0 + 5 * MIN)).toBe(Buffer.byteLength(more));
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(2);
  });

  test('a long turn: a refusal at its start is seen, however much was written after it', () => {
    const db = store();
    const path = join(HOME, 'turn.jsonl');
    // The first prompt of a session comes before its transcript is there.
    readRefusals(db, 'cart', path, T0);
    writeFileSync(path, text(...call(1, 'terraform apply', DENIED, byCheck()), ...quiet(500)));
    expect(statSync(path).size).toBeGreaterThan(2 * MEG);
    readRefusals(db, 'cart', path, T0 + 2 * MIN);
    expect(blocked.blockedEventsOf(db, 'cart').events).toMatchObject([{ by: 'auto' }]);
  });

  test('a line still being written, and a call answered after the last read, are not lost', () => {
    const db = store();
    const path = join(HOME, 'half.jsonl');
    const [asked, answered] = call(1, 'terraform apply', DENIED, byCheck()).map((one) => text(one));
    writeFileSync(path, `${asked}${answered?.slice(0, 200)}`);
    readRefusals(db, 'cart', path, T0 + MIN);
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(0);
    appendFileSync(path, answered?.slice(200) ?? '');
    readRefusals(db, 'cart', path, T0 + 2 * MIN);
    expect(blocked.blockedEventsOf(db, 'cart').events).toMatchObject([
      { by: 'auto', target: 'terraform apply' },
    ]);
  });

  test('a transcript that became shorter is read anew', () => {
    const db = store();
    const path = join(HOME, 'shorter.jsonl');
    writeFileSync(path, text(...quiet(20)));
    readRefusals(db, 'cart', path, T0 + MIN);
    writeFileSync(path, text(...call(2, 'terraform apply', DENIED, byCheck())));
    readRefusals(db, 'cart', path, T0 + 3 * MIN);
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(1);
  });
});
