import { describe, expect, test } from 'bun:test';
import { ownerVerdict } from '@shared/owners-check';
import type { CheckRun, HumanActionRecord, VerificationRecord, WorkRecord } from '@shared/types';
import { CHECK_LABEL, DID_NOT_PASS, NOTHING_CHECKED } from './glossary-checks';
import { labelOf, seenRun, stateLine, verifiedView } from './verified';

let n = 0;
const base = (at: number) => ({
  id: `r${++n}`,
  sessionId: 's',
  evidence: [],
  position: n,
  createdBy: 'agent' as const,
  updatedBy: 'agent' as const,
  createdAt: at,
  updatedAt: at,
  closedAt: at,
});
function check(at: number, text: string, fields: Partial<VerificationRecord> = {}) {
  return {
    ...base(at),
    kind: 'verification',
    text,
    state: 'passed',
    method: 'test',
    notes: null,
    ...fields,
  } satisfies VerificationRecord;
}
function said(
  at: number,
  category: 'checked' | 'rejected',
  by: 'owner' | 'agent' = 'owner',
): HumanActionRecord {
  return {
    ...base(at),
    createdBy: by,
    kind: 'human',
    text: category === 'checked' ? 'Looks right' : 'Not right',
    state: 'done',
    category,
    asked: true,
    relatesTo: null,
  };
}
const run = (command: string, at = 1): CheckRun => ({
  at,
  lastAt: at,
  kind: 'test',
  command,
  status: 'passed',
  passed: 3,
  failed: 0,
  runs: 1,
  bySubagent: false,
});
const words = { label: CHECK_LABEL, didNotPass: DID_NOT_PASS, none: NOTHING_CHECKED };
const line = (records: WorkRecord[]) => {
  const view = verifiedView(records);
  return view ? stateLine(view, words) : null;
};

describe('labels', () => {
  test('from the server, or from the method for an older one', () => {
    expect(labelOf(check(1, 'x', { label: 'seen', method: 'other' }))).toBe('seen');
    expect(labelOf(check(1, 'x', { method: 'browser' }))).toBe('seen');
    expect(labelOf(check(1, 'x', { method: 'screen' }))).toBe('seen');
    expect(labelOf(check(1, 'x', { method: 'code' }))).toBe('read');
    expect(labelOf(check(1, 'x', { method: 'command' }))).toBe('ran');
    expect(labelOf(check(1, 'x', { method: 'code', notVerified: true }))).toBe('not-checked');
  });
});

describe('the Verified block', () => {
  test('nothing to show without checks or a word from the owner', () => {
    expect(verifiedView([])).toBeNull();
    expect(line([])).toBeNull();
  });

  test('each check once, newest first, the bug reproduced first', () => {
    const view = verifiedView([
      check(1, 'Cart test', { state: 'failed', command: 'bun test cart' }),
      check(2, 'Cart test', { command: 'bun  test cart ' }),
      check(3, 'Cart in Chrome', { method: 'browser', at: '/cart/42' }),
      check(4, 'Read the receipt code', { method: 'code' }),
    ]);
    expect(view?.rows.map((r) => [r.record.text, r.label, r.failedFirst])).toEqual([
      ['Read the receipt code', 'read', false],
      ['Cart in Chrome', 'seen', false],
      ['Cart test', 'ran', true],
    ]);
    expect(view?.confirmed).toEqual({ ran: 1, seen: 1, read: 1 });
    expect(view?.open).toBe(0);
    expect(view?.rows.map((r) => r.red)).toEqual([null, null, null]);
  });

  test('how it was seen failing, in the words of the check or of an earlier run of it', () => {
    const view = verifiedView([
      check(1, 'Coupon test', { red: 'got 42.00' }),
      check(2, 'Coupon test'),
      check(3, 'Lint', { method: 'command' }),
    ]);
    expect(view?.rows.map((r) => [r.record.text, r.failedFirst, r.red])).toEqual([
      ['Lint', false, null],
      ['Coupon test', true, 'got 42.00'],
    ]);
  });

  test('the one line: what was confirmed, what did not pass, what was not checked', () => {
    expect(
      line([
        check(1, 'a'),
        check(2, 'b'),
        check(3, 'c', { method: 'browser' }),
        check(4, 'd', { state: 'partial', method: 'screen' }),
        check(5, 'e', { notVerified: true, state: 'blocked', why: 'no access' }),
      ]),
    ).toBe('2 ran, 1 seen · 1 did not pass · 1 not checked');
    expect(line([check(1, 'x', { state: 'failed' })])).toBe('1 did not pass');
    expect(line([said(1, 'checked')])).toBe(NOTHING_CHECKED);
  });

  test('what was not checked and what does not apply are listed apart, each reason once', () => {
    const view = verifiedView([
      check(1, 'Cart test', { na: 'no screen changed' }),
      check(2, 'Again', { na: 'no screen changed' }),
      check(3, 'Receipt email', {
        notVerified: true,
        state: 'blocked',
        why: 'no mail provider',
        checkYourself: 'Buy with a test card',
      }),
    ]);
    expect(view?.rows.map((r) => r.record.text)).toEqual(['Again', 'Cart test']);
    expect(view?.notChecked.map((c) => c.why)).toEqual(['no mail provider']);
    expect(view?.doesNotApply).toEqual(['no screen changed']);
    expect(view?.asksOwner).toBe(true);
  });

  test('a command the transcript shows running is marked; one it does not show is not', () => {
    const runs = [run('cd web && bun test src/lib/cart.test.ts', 5), run('bun run build', 6)];
    expect(seenRun('bun test src/lib/cart.test.ts', runs)?.at).toBe(5);
    expect(seenRun('bun test other.test.ts', runs)).toBeNull();
    expect(seenRun(null, runs)).toBeNull();
    const view = verifiedView(
      [check(1, 'Cart', { command: 'bun test src/lib/cart.test.ts' })],
      runs,
    );
    expect(view?.rows[0]?.run?.command).toBe('cd web && bun test src/lib/cart.test.ts');
  });
});

describe("the owner's word", () => {
  test('stands until a newer passing check', () => {
    const records = [check(1, 'a'), said(2, 'rejected')];
    expect(verifiedView(records)).toMatchObject({
      verdictStands: true,
      latestPass: { id: records[0]?.id },
    });
    const later = [...records, check(3, 'b', { state: 'failed' })];
    expect(verifiedView(later)?.verdictStands).toBe(true);
    expect(verifiedView([...later, check(4, 'b')])?.verdictStands).toBe(false);
  });

  test("the owner's own Not right counts; a rejection the session recorded does not", () => {
    expect(ownerVerdict([said(1, 'rejected', 'agent')])).toBeNull();
    expect(ownerVerdict([said(1, 'checked', 'agent')])?.category).toBe('checked');
    expect(ownerVerdict([said(1, 'checked'), said(2, 'rejected')])?.category).toBe('rejected');
  });

  test('a later report takes no place of the owner’s own check, until a newer check passed', () => {
    const own = said(2, 'checked');
    const report = said(4, 'checked', 'agent');
    expect(ownerVerdict([own, report])).toBe(own);
    expect(ownerVerdict([own, check(3, 'a'), report])).toBe(report);
    // After their Not right, what the session says they told it is shown, for them to confirm.
    expect(ownerVerdict([said(2, 'rejected'), report])).toBe(report);
  });

  test('a report the owner says is not theirs: no word, and shown until they say something', () => {
    const report: HumanActionRecord = {
      ...said(2, 'checked', 'agent'),
      state: 'retracted',
      ownerWord: { word: 'disputed', at: 3 },
    };
    const view = verifiedView([check(1, 'a'), report]);
    expect(view).toMatchObject({ verdict: null, verdictStands: false });
    expect(view?.disputed).toBe(report);
    expect(verifiedView([check(1, 'a'), report, said(4, 'checked')])?.disputed).toBeNull();
  });
});
