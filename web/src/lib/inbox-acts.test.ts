import { describe, expect, test } from 'bun:test';
import type { InboxAct } from '@shared/types';
import {
  ACTS,
  type ActName,
  actsOf,
  keyAct,
  proposalOf,
  settled,
  teamOfNotice,
} from './inbox-acts';

const having = (...acts: ActName[]) => ({ acts: acts.map((act): InboxAct => ({ act, id: 'r1' })) });

describe('acting on a notice', () => {
  test('the key runs the main act, never a proposal’s', () => {
    expect(keyAct(having('run'))?.act).toBe('run');
    expect(keyAct(having('carryOn'))?.act).toBe('carryOn');
    expect(keyAct(having('accept', 'decline'))).toBeNull();
    // A device that may not accept is offered the other alone: still no key.
    expect(keyAct(having('decline'))).toBeNull();
    expect(keyAct(having())).toBeNull();
    expect(keyAct({})).toBeNull();
  });

  test('settled: nothing is left of what there was; a kind that never had any is not', () => {
    expect(settled(having())).toBe(true);
    expect(settled({})).toBe(false);
    expect(settled(having('run'))).toBe(false);
  });

  test('an act of a later server is left out', () => {
    const later = { acts: [{ act: 'postpone', id: 'r1' }, ...having('run').acts] as InboxAct[] };
    expect(actsOf(later).map((a) => a.act)).toEqual(['run']);
  });

  test('a dismissed one is brought back before anything is done about it', () => {
    expect(actsOf({ ...having('run'), dismissedAt: 5 })).toEqual([]);
    expect(keyAct({ ...having('run'), dismissedAt: 5 })).toBeNull();
  });

  test('a proposal is told by its Accept', () => {
    expect(proposalOf(having('accept', 'decline'))).toBe('r1');
    expect(proposalOf(having('run'))).toBeNull();
  });

  test('each says what it did', () => {
    expect(ACTS.run.done('Daily review')).toBe('Daily review started');
    expect(ACTS.decline.done('Daily review')).toBe('Daily review declined');
    expect(ACTS.wake.done('Fix the cart')).toBe('Woken with its note');
    expect(ACTS.resume.failed).toBe('Resume did not work');
  });
});

test('a prompt declined while away is allowed by its button, never by the key', () => {
  const notice = { acts: [{ act: 'allow' as const, id: 'd1' }], dismissedAt: null };
  expect(actsOf(notice)).toHaveLength(1);
  expect(ACTS.allow.label).toBe('Allow it now and tell the session');
  expect(keyAct(notice)).toBeNull();
});

test('a restart of the session daemon that waits is called off by its button, never by the key', () => {
  const notice = { acts: [{ act: 'cancelRestart' as const, id: 'r1' }], dismissedAt: null };
  expect(ACTS.cancelRestart.label).toBe('Cancel restart');
  expect(keyAct(notice)).toBeNull();
});

test('a team a session made: Undo by its button, never by the key, and the way to it', () => {
  const notice = { acts: [{ act: 'endTeam' as const, id: 't1' }], dismissedAt: null };
  expect(ACTS.endTeam.label).toBe('Undo');
  expect(keyAct(notice)).toBeNull();
  expect(teamOfNotice(notice)).toBe('t1');
  // Ended since, it has no act left, and so no team to open.
  expect(teamOfNotice({ acts: [], dismissedAt: null })).toBeNull();
});
