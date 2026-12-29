import { describe, expect, test } from 'bun:test';
import { SAVED_STARTERS } from '@shared/saved-actions';
import type { SavedDraft } from '@shared/types';
import {
  draftOf,
  emptyDraft,
  endOf,
  kindChoices,
  lastLine,
  moreArgs,
  startersFor,
  valuesFor,
} from './saved-actions';

const MAC = ['applescript', 'jxa', 'shortcut', 'command'] as const;

describe('a draft', () => {
  test('starts empty, for no session', () => {
    expect(emptyDraft(MAC)).toMatchObject({ kind: 'applescript', sessions: false, args: [] });
    expect(emptyDraft([]).kind).toBe('command');
  });

  test('of an example or an action is a copy with what is written there alone', () => {
    const [starter] = SAVED_STARTERS as unknown as [SavedDraft];
    const draft = draftOf({ ...starter, id: 'x', hash: 'y' } as SavedDraft);
    expect(Object.keys(draft).toSorted()).toEqual(Object.keys(emptyDraft(MAC)).toSorted());
    expect(draft.args).not.toBe(starter.args);
  });

  test('takes one input more, by a name no other has', () => {
    const one = moreArgs([]);
    expect(one).toEqual([{ name: 'input', type: 'text' }]);
    expect(moreArgs(moreArgs(one)).map((arg) => arg.name)).toEqual(['input', 'input2', 'input3']);
  });

  test('is tried with what was typed for the inputs it still has', () => {
    const args = [
      { name: 'a', type: 'text' },
      { name: 'b', type: 'text' },
    ] as const;
    expect(valuesFor(args, { a: 'x', b: '', gone: 'y' })).toEqual({ a: 'x' });
  });
});

describe('the examples and the kinds', () => {
  test('are those of this computer, without the ones added', () => {
    expect(startersFor(MAC, [])).toHaveLength(3);
    expect(startersFor(MAC, [{ name: 'Show a folder in Finder' }])).toHaveLength(2);
    expect(startersFor(['dbus', 'command'], []).map((one) => one.kind)).toEqual(['dbus', 'dbus']);
    expect(kindChoices(['command'], 'jxa')).toEqual(['jxa', 'command']);
    expect(kindChoices(MAC, 'jxa')).toEqual([...MAC]);
  });
});

describe('how a run ended', () => {
  const ago = () => '2 min ago';
  test('is a line on the list', () => {
    expect(lastLine({ lastRun: null }, ago)).toBe('Not run yet');
    expect(lastLine({ lastRun: { at: 1, outcome: 'done', say: 'hello' } }, ago)).toBe(
      'Ran 2 min ago: hello',
    );
    expect(lastLine({ lastRun: { at: 1, outcome: 'failed', say: null } }, ago)).toBe(
      'Failed 2 min ago',
    );
  });

  test('is its answer, or why there is none', () => {
    const run = { id: 'r', outcome: null, say: null, output: null };
    expect(endOf(run)).toBeNull();
    expect(endOf({ ...run, outcome: 'done', output: 'hi' })).toEqual({ ok: true, text: 'hi' });
    expect(endOf({ ...run, outcome: 'done' })?.text).toContain('nothing');
    expect(endOf({ ...run, outcome: 'failed', say: 'No.' })).toEqual({ ok: false, text: 'No.' });
    expect(endOf({ ...run, outcome: 'not-here' })?.ok).toBe(false);
  });
});
