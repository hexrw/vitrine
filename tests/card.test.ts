// What a card expects of each task type, and the short form the hooks inject.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { briefCard, buildCard, cardGaps, parseRef, refOf } from '../src/core/card.ts';
import { type Db, open } from '../src/core/db.ts';
import { createRecord, listRecords, updateRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { NOTHING_UNTRACKED, TASK_TYPE_DEFS, taskTypeDef } from '../src/core/task-types.ts';
import { claimNotice } from '../src/hooks/state.ts';
import { TASK_TYPES } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-card-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

let db: Db;
let n = 0;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** A new session of a type, with records made in order. */
function session(type: string | null, inputs: Record<string, unknown>[] = []): string {
  const sid = `card-${++n}`;
  store.ensureSession(db, sid);
  if (type) store.setTaskType(db, sid, type, 'classifier');
  for (const input of inputs) createRecord(db, sid, input, 'agent');
  return sid;
}
const gaps = (sid: string) => buildCard(db, sid).gaps.map((g) => g.text);
const pass = { kind: 'verification', text: 'works', state: 'passed', method: 'browser' };
const fail = { kind: 'verification', text: 'broken', state: 'failed', method: 'test' };

describe('task types', () => {
  test('every usual type has a definition with a description and a way to keep it', () => {
    expect(TASK_TYPE_DEFS.map((d) => d.name).sort()).toEqual([...TASK_TYPES].sort());
    for (const d of TASK_TYPE_DEFS) {
      expect(d.description.length).toBeGreaterThan(20);
      expect(d.keep.length).toBeGreaterThan(10);
      expect(d.expects).toContain('goal');
    }
  });
});

describe('gaps by type', () => {
  test('a session without a type expects nothing', () => {
    expect(gaps(session(null))).toEqual([]);
  });

  test('a feature: goal, criteria, a passing check, evidence for each met criterion', () => {
    const sid = session('feature');
    expect(gaps(sid)).toEqual(['goal', 'acceptance criteria', 'passing check']);
    createRecord(db, sid, { kind: 'goal', text: 'Coupons can be removed' }, 'agent');
    createRecord(db, sid, { kind: 'criterion', text: 'Total drops', state: 'met' }, 'agent');
    createRecord(db, sid, pass, 'agent');
    expect(gaps(sid)).toEqual(['evidence for c1']);
  });

  test('a met criterion the human checked needs no item, once they confirm the report of it', () => {
    const sid = session('feature', [
      { kind: 'goal', text: 'g' },
      { kind: 'criterion', text: 'Total drops', state: 'met' },
      pass,
    ]);
    const c1 = listRecords(db, sid).find((r) => r.kind === 'criterion')!;
    const report = createRecord(
      db,
      sid,
      {
        kind: 'human',
        text: 'Saw it on the phone',
        category: 'checked',
        asked: false,
        relatesTo: c1.id,
      },
      'agent',
    )!;
    expect(gaps(sid)).toEqual(['evidence for c1']);
    updateRecord(db, report.id, { ownerWord: 'confirmed' }, 'owner');
    expect(gaps(sid)).toEqual([]);
  });

  test('a report of the human’s check is no passing check until they confirm it', () => {
    const sid = session('refactor', [
      { kind: 'goal', text: 'g' },
      { kind: 'human', text: 'Ran it at home', category: 'checked', asked: true },
    ]);
    expect(gaps(sid)).toEqual(['passing check']);
    const report = listRecords(db, sid).find((r) => r.kind === 'human')!;
    updateRecord(db, report.id, { ownerWord: 'confirmed' }, 'owner');
    expect(gaps(sid)).toEqual([]);
  });

  test('a bugfix: a failing check before the passing one', () => {
    const sid = session('bugfix', [{ kind: 'goal', text: 'g' }, pass]);
    expect(gaps(sid)).toEqual(['reproduction (a failing check before the fix)']);
    const reproduced = session('bugfix', [{ kind: 'goal', text: 'g' }, fail, pass]);
    expect(gaps(reproduced)).toEqual([]);
    const blocked = session('bugfix', [
      { kind: 'goal', text: 'g' },
      { ...fail, state: 'blocked', text: 'cannot reproduce locally' },
      pass,
    ]);
    expect(gaps(blocked)).toEqual([]);
    // The passing check says itself how it was seen failing (--red).
    const red = session('bugfix', [
      { kind: 'goal', text: 'g' },
      { ...pass, red: 'expected 35.70, got 42.00' },
    ]);
    expect(gaps(red)).toEqual([]);
  });

  test('a check that failed after the last pass is a gap', () => {
    const sid = session('refactor', [{ kind: 'goal', text: 'g' }, pass, fail]);
    expect(gaps(sid)).toEqual(['last check v2 failed']);
  });

  test('a passing check older than the last edit is stale; scratch edits do not count', () => {
    const sid = session('refactor', [{ kind: 'goal', text: 'g' }, pass]);
    const checkedAt = listRecords(db, sid).find((r) => r.kind === 'verification')!.createdAt;
    const edit = (path: string, at: number) =>
      db.sqlite
        .query('INSERT INTO activity_files (session_id, path, edits, last_at) VALUES (?, ?, 1, ?)')
        .run(sid, path, at);
    edit('/srv/repo/src/cart.ts', checkedAt - 1000);
    edit('/private/tmp/claude-501/x/scratchpad/qa.mjs', checkedAt + 5000);
    expect(gaps(sid)).toEqual([]);
    edit('/srv/repo/src/total.ts', checkedAt + 5000);
    expect(gaps(sid)).toEqual(['fresh check (v1 is older than the last edit)']);
  });

  test('an investigation: findings, no criteria', () => {
    const sid = session('investigation', [{ kind: 'goal', text: 'Why is checkout slow?' }]);
    expect(gaps(sid)).toEqual(['findings']);
    createRecord(db, sid, { kind: 'decision', text: 'N+1 query in the cart loader' }, 'agent');
    expect(gaps(sid)).toEqual([]);
  });

  test('ops: untracked changes with how to undo them, or none', () => {
    const sid = session('ops', [{ kind: 'goal', text: 'g' }, pass]);
    expect(gaps(sid)).toEqual(['untracked changes, or --none']);
    createRecord(
      db,
      sid,
      { kind: 'untracked', text: 'Raised a limit', target: 'server', where: 'web-1' },
      'agent',
    );
    expect(gaps(sid)).toEqual(['undo for u1']);
    const none = session('ops', [
      { kind: 'goal', text: 'g' },
      pass,
      { kind: 'decision', text: NOTHING_UNTRACKED },
    ]);
    expect(gaps(none)).toEqual([]);
  });

  test('a change the hook noticed needs a record naming its place, whatever the type', () => {
    const sid = session(null);
    claimNotice(sid, { target: 'ssh:web-2', where: 'web-2', what: 'ssh web-2: systemctl restart' });
    expect(gaps(sid)).toEqual(['untracked change on web-2']);
    expect(buildCard(db, sid).unrecorded.map((u) => u.where)).toEqual(['web-2']);
    createRecord(
      db,
      sid,
      {
        kind: 'untracked',
        text: 'Restarted nginx',
        target: 'server',
        where: 'web-2',
        undo: 'nothing to undo',
      },
      'agent',
    );
    expect(gaps(sid)).toEqual([]);
  });

  test('a record naming a folder covers the files beneath it, and --where may list several', () => {
    const sid = session(null);
    const notice = (where: string) =>
      claimNotice(sid, { target: `file:${where}`, where, what: `edited ${where}` });
    notice('/etc/nginx/sites-enabled/shop.conf');
    notice('/etc/php/8.3/fpm/php.ini');
    notice('/etc/nginx-old/x.conf');
    notice('~/.config/app/settings.json');
    createRecord(
      db,
      sid,
      {
        kind: 'untracked',
        text: 'Moved the shop to its own vhost',
        target: 'file',
        where: '/etc/nginx/, /etc/php/8.3, ~/.config/app',
        undo: 'restore from /etc/nginx.bak',
      },
      'agent',
    );
    // A sibling whose name starts the same is not beneath it.
    expect(buildCard(db, sid).unrecorded.map((u) => u.where)).toEqual(['/etc/nginx-old/x.conf']);
  });

  test('a host folder covers the host paths beneath it', () => {
    const sid = session(null);
    claimNotice(sid, { target: 'scp:web-1', where: 'web-1:/srv/releases/app.tar', what: 'scp' });
    claimNotice(sid, { target: 'scp:web-3', where: 'web-3:/srv/releases/app.tar', what: 'scp' });
    createRecord(
      db,
      sid,
      { kind: 'untracked', text: 'Uploaded a release', target: 'server', where: 'web-1:/srv' },
      'agent',
    );
    expect(buildCard(db, sid).unrecorded.map((u) => u.where)).toEqual([
      'web-3:/srv/releases/app.tar',
    ]);
  });

  test('pure: the same rules without a database', () => {
    expect(
      cardGaps({ type: taskTypeDef('docs'), records: [], noticed: [], lastEditAt: null }).map(
        (g) => g.fix,
      ),
    ).toEqual(['vitrine goal']);
  });
});

describe('short names', () => {
  test('a letter per kind and the position', () => {
    expect(parseRef('c2')).toEqual({ kind: 'criterion', position: 2 });
    expect(parseRef('H1')).toEqual({ kind: 'human', position: 1 });
    expect(parseRef('x1')).toBeNull();
    expect(parseRef('c')).toBeNull();
    expect(refOf({ kind: 'verification', position: 3 })).toBe('v3');
  });
});

describe('the brief card', () => {
  test('none for a session without a type', () => {
    expect(briefCard(buildCard(db, session(null)))).toBeNull();
  });

  test('type, goal, open questions and what is still expected, in a few hundred characters', () => {
    const sid = session('bugfix', [
      { kind: 'goal', text: 'Removing a coupon updates the cart total' },
      { kind: 'question', text: 'Keep the old endpoint?', defaultAction: 'keep it' },
    ]);
    const brief = briefCard(buildCard(db, sid));
    expect(brief).toBe(
      'Vitrine card: bugfix, set by the classifier. Goal g1: Removing a coupon updates the cart ' +
        'total. Waiting on the owner: q1. Still expected: reproduction (a failing check before ' +
        'the fix); passing check. `vitrine card` shows it all.',
    );
    expect(brief?.length).toBeLessThan(400);
  });
});
