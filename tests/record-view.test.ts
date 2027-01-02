// What a session's records say together (src/shared/record-view.ts), for the card, `vitrine
// verified` and the session's page: what showed a criterion met, how a check was watched failing,
// and the decisions in their groups.
import { describe, expect, test } from 'bun:test';
import { criterionProof, decisionGroups, watchedFailing } from '../src/shared/record-view.ts';
import type {
  CriterionRecord,
  DecisionRecord,
  HumanActionRecord,
  VerificationRecord,
} from '../src/shared/types.ts';

let n = 0;
const base = (text: string) => {
  n++;
  return {
    id: `r${n}`,
    sessionId: 's',
    text,
    evidence: [],
    position: n,
    createdBy: 'agent' as const,
    updatedBy: 'agent' as const,
    createdAt: n,
    updatedAt: n,
    closedAt: null,
  };
};
const criterion = (text: string, fields: Partial<CriterionRecord> = {}): CriterionRecord => ({
  ...base(text),
  kind: 'criterion',
  state: 'met',
  ...fields,
});
const check = (text: string, fields: Partial<VerificationRecord> = {}): VerificationRecord => ({
  ...base(text),
  kind: 'verification',
  state: 'passed',
  method: 'test',
  notes: null,
  ...fields,
});
const decision = (text: string, fields: Partial<DecisionRecord> = {}): DecisionRecord => ({
  ...base(text),
  kind: 'decision',
  state: 'made',
  why: null,
  rejected: [],
  ...fields,
});
const human = (text: string, relatesTo: string): HumanActionRecord => ({
  ...base(text),
  kind: 'human',
  state: 'done',
  category: 'checked',
  asked: true,
  relatesTo,
});

describe('what showed a criterion met', () => {
  test('the newest passed check that names it, before anything else', () => {
    const c = criterion('The total drops', { na: 'read in the code' });
    const first = check('Cart test', { meets: [c.id] });
    const second = check('Cart in Chrome', { meets: [c.id] });
    const others = [
      check('Another criterion', { meets: ['other'] }),
      check('Failed since', { state: 'failed', meets: [c.id] }),
      check('Never run', { notVerified: true, state: 'blocked', meets: [c.id] }),
      human('Checked it on a phone', c.id),
    ];
    expect(criterionProof(c, [c, second, first, ...others])).toEqual({
      by: 'check',
      check: second,
    });
  });

  test('else the owner, else the reason given, else nothing', () => {
    const c = criterion('Checkout shows the total');
    const seen: HumanActionRecord = {
      ...human('Checked it on a phone', c.id),
      category: 'checked',
      createdBy: 'owner',
    };
    expect(criterionProof(c, [c, seen])).toEqual({ by: 'owner', record: seen });
    // A check only the session reports is told apart until the owner confirms it.
    const reported: HumanActionRecord = { ...seen, createdBy: 'agent' };
    expect(criterionProof(c, [c, reported])).toEqual({ by: 'report', record: reported });
    const confirmed = { ...reported, ownerWord: { word: 'confirmed' as const, at: 9 } };
    expect(criterionProof(c, [c, confirmed])).toEqual({ by: 'owner', record: confirmed });
    const reasoned = criterion('The types hold', { na: 'the type checker covers it' });
    expect(criterionProof(reasoned, [reasoned, seen])).toEqual({
      by: 'reason',
      why: 'the type checker covers it',
    });
    expect(criterionProof(c, [c])).toEqual({ by: 'none' });
  });

  test('nothing is said of a criterion that is not met', () => {
    const open = criterion('Later', { state: 'open' });
    expect(criterionProof(open, [open, check('Cart test', { meets: [open.id] })])).toBeNull();
  });
});

describe('watched failing first', () => {
  test("the session's words, on the check or on an earlier run of it", () => {
    const first = check('Cart test', { red: 'expected 35.70, got 42.00' });
    const again = check('Cart test');
    expect(watchedFailing(first, [])).toEqual({ red: 'expected 35.70, got 42.00' });
    expect(watchedFailing(again, [first])).toEqual({ red: 'expected 35.70, got 42.00' });
  });

  test('an earlier failed run says it without words; nothing says it otherwise', () => {
    const failed = check('Cart test', { state: 'failed' });
    expect(watchedFailing(check('Cart test'), [failed])).toEqual({ red: null });
    expect(watchedFailing(check('Cart test'), [check('Cart test')])).toBeNull();
    // Still failing: it was not fixed, so nothing failed "first".
    expect(watchedFailing(check('Cart test', { state: 'failed' }), [failed])).toBeNull();
  });
});

describe('the decisions in their groups', () => {
  const texts = (records: Parameters<typeof decisionGroups>[0]) =>
    decisionGroups(records).map((g) => [g.group, g.records.map((r) => r.text)]);

  test('findings, decisions, left out, each group in its own order; no other records', () => {
    expect(
      texts([
        criterion('The total drops'),
        decision('The receipt rounds too', { finding: true, outOfScope: true }),
        decision('Recompute on the server'),
        decision('Only percentage coupons fail', { finding: true }),
        decision('Keep the old endpoint'),
      ]),
    ).toEqual([
      ['findings', ['Only percentage coupons fail']],
      ['decisions', ['Recompute on the server', 'Keep the old endpoint']],
      ['leftOut', ['The receipt rounds too']],
    ]);
  });

  test('an empty group is not there', () => {
    expect(texts([])).toEqual([]);
    expect(texts([decision('Recompute on the server')])).toEqual([
      ['decisions', ['Recompute on the server']],
    ]);
  });
});
