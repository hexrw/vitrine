import { describe, expect, test } from 'bun:test';
import { PHONE_FIT } from './glossary-terminal';
import { type FitState, fitAfter, fitAsk, fitLabel, UNFITTED } from './phone-fit';

describe('Fit to this phone: the fitted state', () => {
  test('fit: asked, then fitted once the server says so; the button then reads Back', () => {
    const asked = fitAfter(UNFITTED, { t: 'ask', fit: true });
    expect(asked).toEqual({ fitted: false, asking: 'fit' });
    expect(fitLabel(asked)).toBe(PHONE_FIT.fit);
    const fitted = fitAfter(asked, { t: 'server', fitted: true });
    expect(fitted).toEqual({ fitted: true, asking: null });
    expect(fitLabel(fitted)).toBe(PHONE_FIT.back);
    expect(fitAsk(fitted)).toBe(false);
  });

  test('back: asked, then not fitted once the server says so', () => {
    const fitted: FitState = { fitted: true, asking: null };
    const asked = fitAfter(fitted, { t: 'ask', fit: false });
    expect(asked.asking).toBe('back');
    const back = fitAfter(asked, { t: 'server', fitted: false });
    expect(back).toEqual(UNFITTED);
    expect(fitLabel(back)).toBe(PHONE_FIT.fit);
    expect(fitAsk(back)).toBe(true);
  });

  test('a lost connection ends it: the server gave the size back as the socket ended', () => {
    expect(fitAfter({ fitted: true, asking: null }, { t: 'lost' })).toEqual(UNFITTED);
    expect(fitAfter({ fitted: true, asking: 'back' }, { t: 'lost' })).toEqual(UNFITTED);
  });

  test('the Mac taking the size back ends it as the server says', () => {
    expect(fitAfter({ fitted: true, asking: null }, { t: 'server', fitted: false })).toEqual(
      UNFITTED,
    );
  });

  test('an ask that could not go out leaves the state as it was', () => {
    const asked = fitAfter(UNFITTED, { t: 'ask', fit: true });
    expect(fitAfter(asked, { t: 'unsent' })).toEqual(UNFITTED);
  });
});
