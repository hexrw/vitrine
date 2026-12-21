import { describe, expect, test } from 'bun:test';
import { hookNoteFor, hookNotesView, splitHookNotes } from './hook-notes';

const answers = [
  'Vitrine, from the owner: answers to your questions, sent with this prompt.',
  '- q1 (record r-111), "Which port?": 8080',
  '- q3 (record r-333), "Which region?": eu-west-1',
  'These are the owner’s own words: act on them, and do not ask again.',
].join('\n');
const open =
  'Vitrine: open for the owner: q2 "Rotate the key?". Settled by this message? Record it: vitrine human "<the owner\'s words>" --asked --re REF, or vitrine action REF done; no longer needed: vitrine mark REF dropped --why "...".';
const changed =
  'Vitrine, from the owner: a1 done by the owner: "Post the reply". Do not ask for these again.';
const full =
  "Vitrine note: this session's context is getting full: 160k of 200k. Not mid-task; once the task is done, hand off and compact.";

describe('hookNoteFor', () => {
  test("the owner's answers are for the person; reminders and other hooks' words for the session", () => {
    expect(hookNoteFor(answers)).toBe('person');
    expect(
      hookNoteFor(
        'Vitrine, from the owner: an answer to your question, sent with this prompt.\n- q2 (record r-2), "Ship it?": yes',
      ),
    ).toBe('person');
    expect(hookNoteFor(open)).toBe('session');
    // What the owner changed on To do starts the same way but is a reminder for Claude.
    expect(hookNoteFor(changed)).toBe('session');
    expect(hookNoteFor(full)).toBe('session');
    expect(hookNoteFor('Usage limits: 54% used.')).toBe('session');
  });
});

describe('splitHookNotes', () => {
  test("one note per line of Vitrine's, the answers whole", () => {
    const notes = splitHookNotes([answers, changed, open].join('\n'));
    expect(notes.map((n) => n.text)).toEqual([answers, changed, open]);
    expect(notes.map((n) => n.for)).toEqual(['person', 'session', 'session']);
    expect(notes.every((n) => n.vitrine)).toBe(true);
  });

  test('an answer with blank lines and a line that looks like a note stays in the answers', () => {
    const long = [
      'Vitrine, from the owner: an answer to your question, sent with this prompt.',
      '- q4 (record r-4), "Which plan?": First this.',
      '',
      'Vitrine: then that.',
      'These are the owner’s own words: act on them, and do not ask again.',
    ].join('\n');
    const notes = splitHookNotes(`${long}\n${open}`);
    expect(notes.map((n) => n.text)).toEqual([long, open]);
    expect(notes.map((n) => n.for)).toEqual(['person', 'session']);
  });

  test('an answer that itself says "do not ask again." stays whole, with the answers after it', () => {
    const long = [
      'Vitrine, from the owner: answers to your questions, sent with this prompt.',
      '- q4 (record r-4), "Which plan?": First this.',
      'Then stop there, do not ask again.',
      '- q5 (record r-5), "Ship it?": yes',
      'These are the owner’s own words: act on them, and do not ask again.',
    ].join('\n');
    const notes = splitHookNotes(`${long}\n${open}`);
    expect(notes.map((n) => n.text)).toEqual([long, open]);
    expect(hookNotesView(`${long}\n${open}`, 'hidden').person).toBe(long);
  });

  test("another hook's words before Vitrine's are a note of their own", () => {
    const notes = splitHookNotes(`Usage limits: 54% used.\n\n${full}`);
    expect(notes.map((n) => [n.text, n.vitrine])).toEqual([
      ['Usage limits: 54% used.', false],
      [full, true],
    ]);
    expect(splitHookNotes('  \n ')).toEqual([]);
  });
});

describe('hookNotesView', () => {
  const text = [answers, changed, open].join('\n');

  test('folded by default: the answers apart, the two reminders in the folded line', () => {
    const view = hookNotesView(text, undefined);
    expect(view.person).toBe(answers);
    expect(view.session.map((n) => n.text)).toEqual([changed, open]);
    expect(view.open).toBe(false);
    expect(view.vitrineOnly).toBe(true);
    expect(hookNotesView(text, 'folded')).toEqual(view);
  });

  test('always open starts them open; hidden drops them and keeps the answers', () => {
    expect(hookNotesView(text, 'open').open).toBe(true);
    const hidden = hookNotesView(text, 'hidden');
    expect(hidden.person).toBe(answers);
    expect(hidden.session).toEqual([]);
    // Nothing for the person and the notes hidden: nothing to show.
    const none = hookNotesView(open, 'hidden');
    expect([none.person, none.session.length]).toEqual([null, 0]);
  });

  test("another hook's note makes the line say hooks, not Vitrine", () => {
    const view = hookNotesView(`Usage limits: 54% used.\n\n${open}`, 'folded');
    expect(view.person).toBeNull();
    expect(view.session).toHaveLength(2);
    expect(view.vitrineOnly).toBe(false);
  });
});
