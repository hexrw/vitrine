import { describe, expect, test } from 'bun:test';
import type { VoiceInput } from '@shared/types';
import {
  type BoxNow,
  createSpeech,
  type Engine,
  faultOf,
  type Heard,
  insertSpoken,
  movedPieces,
  spaced,
  voiceLanguages,
  wayToListen,
  withoutPieces,
} from './speech';

/** What waits on a promise already settled has run. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A browser's recogniser, its answers and events by hand. */
function fakeEngine(
  over: { has?: Record<string, string>; says?: boolean; fetches?: boolean } = {},
) {
  const log: string[] = [];
  const runs: Heard[] = [];
  const engine: Engine = {
    onDevice: over.says === false ? null : async (lang) => over.has?.[lang] ?? 'unavailable',
    install: async (lang) => {
      log.push(`install ${lang}`);
      return over.fetches !== false;
    },
    listen: (how, heard) => {
      log.push(`listen ${how.lang} ${how.local ? 'here' : 'maker'}`);
      runs.push(heard);
      return { stop: () => log.push('stop'), abort: () => log.push('abort') };
    },
  };
  const heard = () => {
    const last = runs[runs.length - 1];
    if (!last) throw new Error('nothing listens');
    return last;
  };
  return { engine, log, heard };
}

function fakeBox(text = '', start = text.length, end = start) {
  const now: BoxNow = { text, start, end };
  return {
    now,
    /** The person types over the selection. */
    type: (words: string) => {
      now.text = now.text.slice(0, now.start) + words + now.text.slice(now.end);
      now.start = now.end = now.start + words.length;
    },
  };
}

function setup(
  engine: Engine | null,
  box = fakeBox(),
  setting: VoiceInput = 'device',
  languages: readonly string[] = ['en-US'],
) {
  const calls: string[] = [];
  const speech = createSpeech({
    engine: () => engine,
    setting: () => setting,
    languages: () => languages,
    box: () => ({ ...box.now }),
    write: (text, caret) => {
      box.now.text = text;
      box.now.start = box.now.end = caret;
    },
    focus: () => calls.push('focus'),
    hint: () => calls.push('hint'),
  });
  return { speech, box, calls };
}

/** A run that listens on this device. */
async function listening(box = fakeBox()) {
  const fake = fakeEngine({ has: { 'en-US': 'available' } });
  const it = setup(fake.engine, box);
  it.speech.press();
  await settled();
  fake.heard().started();
  return { ...it, ...fake };
}

describe('what was said, put at the caret', () => {
  test('a space where words would touch, none at an edge, a bracket or punctuation', () => {
    expect(spaced('', ' fix the cart ', '')).toBe('fix the cart');
    expect(spaced('Please', 'fix it', '')).toBe(' fix it');
    expect(spaced('Please ', 'fix it', 'now')).toBe('fix it ');
    expect(spaced('Please\n', 'fix it', ' now')).toBe('fix it');
    expect(spaced('cart (', 'the total', ')')).toBe('the total');
    expect(spaced('Done', '. Next', '')).toBe('. Next');
    expect(spaced('/', 'compact', '')).toBe('compact');
    expect(spaced('a', '  ', 'b')).toBe('');
  });

  test('over the selection, the caret behind it', () => {
    expect(insertSpoken({ text: 'Fix the old total', start: 8, end: 11 }, 'new')).toEqual({
      text: 'Fix the new total',
      caret: 11,
      piece: { at: 8, text: 'new', replaced: 'old' },
    });
    expect(insertSpoken({ text: 'Fix', start: 3, end: 3 }, ' ')).toBeNull();
  });

  test('typing around a phrase moves it; typing into it makes it the person’s', () => {
    const piece = { at: 4, text: 'the cart', replaced: '' };
    expect(movedPieces([piece], 'Fix the cart', 'Now Fix the cart')).toEqual([{ ...piece, at: 8 }]);
    expect(movedPieces([piece], 'Fix the cart', 'Fix the cart now')).toEqual([piece]);
    expect(movedPieces([piece], 'Fix the cart', 'Fix the big cart')).toEqual([]);
  });

  test('taken back: every phrase out, what one replaced in again', () => {
    const pieces = [
      { at: 0, text: 'One ', replaced: '' },
      { at: 8, text: 'new', replaced: 'old' },
    ];
    expect(withoutPieces('One the new cart', pieces)).toEqual({ text: 'the old cart', caret: 0 });
    // Text that is no longer there is left alone.
    expect(withoutPieces('something else', pieces)).toBeNull();
  });
});

describe('how a browser can listen', () => {
  test('the setting’s languages, else the browser’s, each once, else English', () => {
    expect(voiceLanguages(['cs-CZ', 'en-US'], ['de'])).toEqual(['cs-CZ', 'en-US']);
    expect(voiceLanguages([], ['de', 'en', 'de'])).toEqual(['de', 'en']);
    expect(voiceLanguages(undefined, [])).toEqual(['en-US']);
  });

  test('on this device, with the first language it has or can fetch', async () => {
    const { engine } = fakeEngine({ has: { 'en-US': 'available', 'de-DE': 'downloadable' } });
    expect(await wayToListen(engine, 'device', ['cs-CZ', 'en-US'])).toEqual({
      kind: 'listen',
      lang: 'en-US',
      local: true,
      install: false,
    });
    expect(await wayToListen(engine, 'device', ['de-DE', 'en-US'])).toMatchObject({
      lang: 'de-DE',
      local: true,
      install: true,
    });
  });

  test('a browser that sends the audio away, or cannot say, only with the setting that allows it', async () => {
    const silent = fakeEngine({ says: false }).engine;
    const without = fakeEngine().engine;
    const broken: Engine = { ...without, onDevice: () => Promise.reject(new Error('no')) };
    for (const engine of [silent, without, broken]) {
      expect(await wayToListen(engine, 'device', ['en-US'])).toEqual({ kind: 'system' });
      expect(await wayToListen(engine, 'browser', ['en-US'])).toEqual({
        kind: 'listen',
        lang: 'en-US',
        local: false,
        install: false,
      });
    }
    // Allowed, but on this device where it can.
    const here = fakeEngine({ has: { 'en-US': 'available' } }).engine;
    expect(await wayToListen(here, 'browser', ['en-US'])).toMatchObject({ local: true });
    expect(await wayToListen(here, 'off', ['en-US'])).toEqual({ kind: 'system' });
    expect(await wayToListen(null, 'browser', ['en-US'])).toEqual({ kind: 'system' });
  });

  test('its error codes', () => {
    expect(faultOf('aborted')).toBeNull();
    expect(faultOf('not-allowed')).toBe('refused');
    expect(faultOf('service-not-allowed')).toBe('refused');
    expect(faultOf('audio-capture')).toBe('noMicrophone');
    expect(faultOf('no-speech')).toBe('silence');
    expect(faultOf('language-not-supported')).toBe('language');
    expect(faultOf('something-new')).toBe('other');
  });
});

describe('one run', () => {
  test('from the press to the text: asks, listens, shows, settles; a second press stops', async () => {
    const box = fakeBox('Please');
    const fake = fakeEngine({ has: { 'en-US': 'available' } });
    const { speech, calls } = setup(fake.engine, box);
    expect(speech.get().phase).toBe('idle');
    speech.press();
    // The box has the focus at once, inside the press.
    expect(calls).toEqual(['focus']);
    expect(speech.get().phase).toBe('preparing');
    await settled();
    expect(speech.get()).toMatchObject({ phase: 'asking', lang: 'en-US', local: true });
    fake.heard().started();
    expect(speech.get().phase).toBe('listening');
    fake.heard().words('', 'fix the');
    expect(speech.get().interim).toBe('fix the');
    expect(box.now.text).toBe('Please');
    fake.heard().words('fix the cart', '');
    expect(box.now).toEqual({ text: 'Please fix the cart', start: 19, end: 19 });
    speech.press();
    expect(speech.get().phase).toBe('settling');
    fake.heard().words(' and its total', '');
    fake.heard().ended();
    expect(box.now.text).toBe('Please fix the cart and its total');
    expect(speech.get().phase).toBe('idle');
    expect(fake.log).toEqual(['listen en-US here', 'stop', 'abort']);
  });

  test('words never settled go in as last heard when it ends', async () => {
    const { speech, box, heard } = await listening();
    heard().words('', 'run the tests');
    heard().ended();
    expect(box.now.text).toBe('run the tests');
    expect(speech.get()).toMatchObject({ phase: 'idle', interim: '' });
  });

  test('Esc takes back what this run put in and leaves what was typed', async () => {
    const { speech, box, heard, log } = await listening(fakeBox('Please '));
    heard().words('fix the cart', '');
    box.type(' today');
    speech.changed(box.now.text);
    heard().words('and test it', 'maybe');
    expect(box.now.text).toBe('Please fix the cart today and test it');
    expect(speech.cancel()).toBe(true);
    expect(box.now.text).toBe('Please  today');
    expect(speech.get()).toMatchObject({ phase: 'idle', interim: '' });
    expect(log).toContain('abort');
    // Nothing runs: Esc is the page's again.
    expect(speech.cancel()).toBe(false);
  });

  test('what the browser says after the end is not heard', async () => {
    const { speech, box, heard } = await listening();
    const late = heard();
    speech.cancel();
    late.words('too late', '');
    late.failed('network');
    late.ended();
    expect(box.now.text).toBe('');
    expect(speech.get().phase).toBe('idle');
  });

  test('sent while it listens: it ends, and later words stay out of the empty box', async () => {
    const { speech, box, heard } = await listening();
    heard().words('fix the cart', 'and');
    const late = heard();
    box.now.text = '';
    box.now.start = box.now.end = 0;
    speech.changed('');
    expect(speech.get()).toMatchObject({ phase: 'idle', interim: '' });
    late.words('and the total', '');
    expect(box.now.text).toBe('');
  });

  test('a refused microphone and an error say why, and keep what was said', async () => {
    const { speech, box, heard } = await listening();
    heard().words('fix the', 'cart');
    heard().failed('not-allowed');
    expect(speech.get()).toMatchObject({ phase: 'error', fault: 'refused' });
    expect(box.now.text).toBe('fix the cart');
    // Esc clears the message first; the next one is the page's.
    expect(speech.cancel()).toBe(true);
    expect(speech.get().phase).toBe('idle');
    expect(speech.cancel()).toBe(false);
  });

  test('why it failed goes as the person types on', async () => {
    const { speech, box, heard } = await listening();
    heard().failed('no-speech');
    expect(speech.get()).toMatchObject({ phase: 'error', fault: 'silence' });
    box.type('Fix it');
    speech.changed(box.now.text);
    expect(speech.get().phase).toBe('idle');
  });

  test('a language is fetched first; one that cannot be says so', async () => {
    const fake = fakeEngine({ has: { 'en-US': 'downloadable' } });
    const it = setup(fake.engine);
    it.speech.press();
    await settled();
    expect(fake.log).toEqual(['install en-US', 'listen en-US here']);
    it.speech.cancel();
    const none = setup(fakeEngine({ has: { 'en-US': 'downloadable' }, fetches: false }).engine);
    none.speech.press();
    await settled();
    expect(none.speech.get()).toMatchObject({ phase: 'error', fault: 'language' });
  });

  test('unsupported: the box has the focus and the system’s way is said; nothing listens', async () => {
    for (const engine of [null, fakeEngine({ says: false }).engine]) {
      const { speech, calls } = setup(engine);
      speech.press();
      await settled();
      expect(calls).toEqual(['focus', 'hint']);
      expect(speech.get().phase).toBe('unsupported');
      speech.press();
      await settled();
      expect(calls).toEqual(['focus', 'hint', 'focus', 'hint']);
    }
  });

  test('Esc before it listens: it never starts', async () => {
    const fake = fakeEngine({ has: { 'en-US': 'available' } });
    const { speech } = setup(fake.engine);
    speech.press();
    expect(speech.cancel()).toBe(true);
    await settled();
    expect(fake.log).toEqual([]);
    expect(speech.get().phase).toBe('idle');
  });

  test('one box listens at a time: another’s press ends the first, its words kept', async () => {
    const first = await listening();
    first.heard().words('', 'fix the cart');
    const second = await listening();
    expect(first.speech.get().phase).toBe('idle');
    expect(first.box.now.text).toBe('fix the cart');
    expect(second.speech.get().phase).toBe('listening');
    second.speech.leave();
    expect(second.speech.get().phase).toBe('idle');
  });
});
