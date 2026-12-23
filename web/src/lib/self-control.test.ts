import { describe, expect, test } from 'bun:test';
import { selfControlCancel, selfControlLine, selfControlMark } from './self-control';

describe('what a session asked for itself', () => {
  const asked = { id: 's1', at: 1 };

  test('its row and bar: a few words, the rest in the name with its why', () => {
    expect(
      selfControlMark({
        selfControl: { ...asked, action: 'archive', why: 'Coupon form shipped' },
      }),
    ).toEqual({
      action: 'archive',
      short: 'Archives after this turn',
      label:
        'Archives itself once its turn has ended: “Coupon form shipped”. A prompt you send first cancels it.',
    });
    expect(selfControlMark({ selfControl: { ...asked, action: 'sleep', why: null } })?.short).toBe(
      'Sleeps after this turn',
    );
  });

  test('nothing asked for, or an older server that does not say: no mark', () => {
    expect(selfControlMark({ selfControl: null })).toBeNull();
    expect(selfControlMark({})).toBeNull();
  });

  test('the button beside the mark says what it cancels, in the list of which session', () => {
    const archive = { selfControl: { ...asked, action: 'archive' as const, why: null } };
    expect(selfControlCancel(archive)).toBe('Cancel archiving itself');
    expect(selfControlCancel(archive, 'Coupon form')).toBe('Cancel archiving itself: Coupon form');
    expect(selfControlCancel({ selfControl: { ...asked, action: 'sleep', why: null } })).toBe(
      'Cancel going to sleep',
    );
    expect(selfControlCancel({ selfControl: null })).toBeNull();
  });

  test('the page’s line, with no why', () => {
    expect(selfControlLine({ action: 'sleep', why: null })).toBe(
      'Goes to sleep once its turn has ended.',
    );
  });
});
