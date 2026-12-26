import { describe, expect, test } from 'bun:test';
import type { CommitInfo, Item, ItemKind, WorkRecord } from '@shared/types';
import {
  groupStory,
  oneLine,
  openQuestionId,
  stepLine,
  storyDays,
  storyEvents,
  storyOf,
} from './story';

let next = 1;
function item(kind: ItemKind, createdAt: number, title: string | null = null): Item {
  const id = next++;
  return {
    id,
    sessionId: 's',
    kind,
    title,
    caption: null,
    section: null,
    objectKey: `k${id}`,
    posterKey: null,
    thumbKey: null,
    url: null,
    body: null,
    meta: {},
    size: null,
    width: null,
    height: null,
    createdAt,
  };
}

function record(
  fields: Partial<WorkRecord> & Pick<WorkRecord, 'kind' | 'state' | 'createdAt'>,
): WorkRecord {
  return {
    id: `r${next++}`,
    sessionId: 's',
    text: 'text',
    evidence: [],
    position: 0,
    createdBy: 'agent',
    updatedBy: 'agent',
    updatedAt: fields.createdAt,
    closedAt: null,
    ...fields,
  } as WorkRecord;
}

const commit = (at: number, subject: string): CommitInfo => ({
  at,
  sha: `c${at}`,
  subject,
  branch: 'main',
  bySubagent: false,
});

const kinds = (steps: ReturnType<typeof storyOf>) => steps.map((s) => s.kind);

describe('storyEvents', () => {
  test('puts every source in time order: asked, found, decided, checked, recorded, opened, filled, asked you', () => {
    const shot = item('image', 30, 'Cart after the fix');
    const steps = storyOf({
      firstPrompt: { text: 'Fix the cart total', at: 10 },
      records: [
        record({ kind: 'question', state: 'open', createdAt: 90, text: 'Merge it?' }),
        record({
          kind: 'decision',
          state: 'made',
          createdAt: 20,
          text: 'Compute it on the server',
        }),
        record({
          kind: 'human',
          state: 'done',
          category: 'instructed',
          createdAt: 25,
          text: 'Keep the code',
        }),
        record({ kind: 'verification', state: 'passed', createdAt: 40, text: 'The e2e spec' }),
      ],
      items: [shot, item('video', 50, 'The cart on staging')],
      commits: [commit(55, 'Recompute the total')],
      pullRequests: [
        { at: 60, title: 'Recompute the cart total', url: 'https://example.com/pr/1' },
      ],
      sections: [{ id: 'tp', title: 'Test plan', filledAt: 70, itemIds: [] }],
    });
    expect(kinds(steps)).toEqual([
      'asked',
      'decision',
      'owner',
      'item',
      'check',
      'item',
      'commit',
      'pr',
      'section',
      'question',
    ]);
  });

  test('an item a record or a section cites shows with it, not on its own', () => {
    const shot = item('image', 30);
    const filed = item('image', 31);
    const events = storyEvents({
      records: [
        record({ kind: 'verification', state: 'passed', createdAt: 40, evidence: [shot.id] }),
      ],
      items: [shot, filed, item('file', 32)],
      sections: [{ id: 's1', title: 'Before and after', filledAt: 50, itemIds: [filed.id] }],
    });
    expect(events.map((e) => e.kind)).toEqual(['item', 'check', 'section']);
    expect(events[1]?.itemIds).toEqual([shot.id]);
    expect(events[2]?.itemIds).toEqual([filed.id]);
  });

  test('leaves out what the owner took back, and a section not filled yet', () => {
    const events = storyEvents({
      records: [record({ kind: 'human', state: 'retracted', category: 'approved', createdAt: 5 })],
      sections: [{ id: 's1', title: 'Test plan', filledAt: null, itemIds: [] }],
      firstPrompt: { text: '   ', at: 1 },
    });
    expect(events).toEqual([]);
  });

  test('events at the same moment keep the order of their sources', () => {
    const events = storyEvents({
      firstPrompt: { text: 'Go', at: 10 },
      records: [record({ kind: 'goal', state: 'open', createdAt: 10 })],
      commits: [commit(10, 'First')],
    });
    expect(events.map((e) => e.kind)).toEqual(['asked', 'goal', 'commit']);
  });
});

describe('groupStory', () => {
  test('folds neighbours of one kind; a step of another kind between them splits them', () => {
    const steps = storyOf({
      commits: [commit(10, 'One'), commit(11, 'Two'), commit(20, 'Three')],
      records: [record({ kind: 'question', state: 'answered', createdAt: 15, answer: 'Yes' })],
    });
    expect(kinds(steps)).toEqual(['commit', 'question', 'commit']);
    expect(steps[0]?.events.map((e) => e.text)).toEqual(['One', 'Two']);
  });

  test('questions, pull requests and the owner’s words stay one step each', () => {
    const steps = storyOf({
      records: [
        record({ kind: 'human', state: 'done', category: 'approved', createdAt: 1 }),
        record({ kind: 'human', state: 'done', category: 'checked', createdAt: 2 }),
      ],
      pullRequests: [
        { at: 3, title: 'One', url: 'u1' },
        { at: 4, title: 'Two', url: 'u2' },
      ],
    });
    expect(kinds(steps)).toEqual(['owner', 'owner', 'pr', 'pr']);
  });

  test('a folded step is marked by its worst: a failed check, then one waiting, then a pass', () => {
    const steps = storyOf({
      records: [
        record({ kind: 'verification', state: 'passed', createdAt: 1 }),
        record({ kind: 'verification', state: 'failed', createdAt: 2 }),
        record({ kind: 'verification', state: 'partial', createdAt: 3 }),
      ],
    });
    expect(steps).toHaveLength(1);
    expect(steps[0]?.tone).toBe('fail');
    const items = [item('image', 1), item('image', 2)];
    const folded = groupStory(storyEvents({ items }));
    expect(folded[0]?.itemIds).toEqual(items.map((i) => i.id));
  });
});

describe('stepLine', () => {
  test('says what happened first, then its line; the prompt in quotes, folded to one line', () => {
    const [asked] = storyOf({ firstPrompt: { text: 'Fix\n\nthe   cart', at: 1 } });
    expect(asked && stepLine(asked)).toEqual({
      lead: 'You asked',
      text: '“Fix the cart”',
      answer: null,
      rest: [],
    });
  });

  test('counts a folded step and keeps the other lines beneath', () => {
    const [commits] = storyOf({
      commits: [commit(1, 'One'), commit(2, 'Two'), commit(3, 'Three')],
    });
    expect(commits && stepLine(commits)).toMatchObject({
      lead: 'Made 3 commits',
      text: 'One',
      rest: ['Two', 'Three'],
    });
    const [checks] = storyOf({
      records: [
        record({ kind: 'verification', state: 'passed', createdAt: 1 }),
        record({ kind: 'verification', state: 'failed', createdAt: 2 }),
      ],
    });
    expect(checks && stepLine(checks).lead).toBe('Ran 2 checks, 1 did not pass');
  });

  test('names one check by its result, the owner by what they did, a question with its answer', () => {
    const [failed, owner, question] = storyOf({
      records: [
        record({ kind: 'verification', state: 'failed', createdAt: 1 }),
        record({ kind: 'human', state: 'done', category: 'approved', createdAt: 2 }),
        record({
          kind: 'question',
          state: 'answered',
          createdAt: 3,
          text: 'Merge?',
          answer: 'Yes',
        }),
      ],
    });
    expect(failed && stepLine(failed).lead).toBe('A check did not pass');
    expect(owner && stepLine(owner).lead).toBe('You approved');
    expect(question && stepLine(question)).toMatchObject({
      lead: 'Asked you',
      text: 'Merge?',
      answer: 'Yes',
    });
  });

  test('an open question’s step points to its record, to answer in the answer block; others none', () => {
    const [open, answered, check] = storyOf({
      records: [
        record({ id: 'q1', kind: 'question', state: 'open', createdAt: 1, text: 'Ship?' }),
        record({ kind: 'question', state: 'answered', createdAt: 2, answer: 'Yes' }),
        record({ kind: 'verification', state: 'passed', createdAt: 3 }),
      ],
    });
    expect(open && openQuestionId(open)).toBe('q1');
    expect(open && stepLine(open)).toMatchObject({ lead: 'Asks you', answer: null });
    expect(answered && openQuestionId(answered)).toBeNull();
    expect(check && openQuestionId(check)).toBeNull();
  });

  test('names what it published by kind: videos, screenshots, or items of mixed kinds', () => {
    const line = (list: Item[]) => {
      const [step] = storyOf({ items: list });
      return step ? stepLine(step).lead : null;
    };
    expect(line([item('video', 1)])).toBe('Recorded a video');
    expect(line([item('image', 1), item('image', 2)])).toBe('Took 2 screenshots');
    expect(line([item('image', 1), item('file', 2)])).toBe('Published 2 items');
  });

  test('a name is not said twice: an item shown under the step has its name there', () => {
    const list = [item('image', 1, 'Cart'), item('image', 2, 'Total'), item('file', 3, 'Notes')];
    const [step] = storyOf({ items: list });
    if (!step) throw new Error('no step');
    const ids = list.map((i) => i.id);
    expect(stepLine(step, new Set(ids))).toMatchObject({
      lead: 'Published 3 items',
      text: '',
      rest: [],
    });
    // One with no room for its picture keeps its name in the list.
    expect(stepLine(step, new Set(ids.slice(0, 2)))).toMatchObject({ text: '', rest: ['Notes'] });
    expect(stepLine(step)).toMatchObject({ text: 'Cart', rest: ['Total', 'Notes'] });
    // A record's words are its own: its evidence shown under it does not take them away.
    const [check] = storyOf({
      items: [list[0] as Item],
      records: [
        record({
          kind: 'verification',
          state: 'passed',
          createdAt: 5,
          text: 'The total',
          evidence: [ids[0] as number],
        }),
      ],
    });
    expect(check && stepLine(check, new Set(ids)).text).toBe('The total');
  });
});

describe('storyDays', () => {
  test('each day once, in order, with its own steps', () => {
    const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime();
    const steps = storyOf({
      items: [],
      commits: [commit(at(2, 9), 'First')],
      firstPrompt: { text: 'Fix the cart', at: at(1, 23) },
      records: [record({ kind: 'verification', state: 'passed', createdAt: at(2, 10) })],
    });
    const days = storyDays(steps, at(2, 12));
    expect(days.map((d) => d.steps.map((s) => s.kind))).toEqual([['asked'], ['commit', 'check']]);
    expect(days.map((d) => d.title)).toEqual(['Yesterday', 'Today']);
    expect(storyDays(steps, at(9, 12), 'en-GB').map((d) => d.day)).toEqual([
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(storyDays([], at(2, 12))).toEqual([]);
  });
});

describe('oneLine', () => {
  test('folds white space and cuts a long text with an ellipsis', () => {
    expect(oneLine('  a\n b  ')).toBe('a b');
    expect(oneLine('abcdefghij', 5)).toBe('abcd…');
  });
});

describe('decisions, findings and what was left out', () => {
  const lead = (...marks: ('choice' | 'finding' | 'left' | 'finding-left')[]) => {
    const [step, ...others] = storyOf({
      records: marks.map((mark, i) =>
        record({
          kind: 'decision',
          state: 'made',
          createdAt: i + 1,
          ...(mark.startsWith('finding') ? { finding: true } : {}),
          ...(mark.endsWith('left') ? { outOfScope: true } : {}),
        }),
      ),
    });
    // One step, however they are mixed.
    expect(others).toEqual([]);
    return step && stepLine(step).lead;
  };

  test('one alone is named by what it is', () => {
    expect(lead('choice')).toBe('Decided');
    expect(lead('finding')).toBe('Found');
    expect(lead('left')).toBe('Left out');
    // Left out counts as that, a checked fact or not.
    expect(lead('finding-left')).toBe('Left out');
  });

  test('several of one kind are counted by its name', () => {
    expect(lead('choice', 'choice')).toBe('Made 2 decisions');
    expect(lead('finding', 'finding', 'finding')).toBe('Recorded 3 findings');
    expect(lead('left', 'left')).toBe('Left 2 things out');
  });

  test('mixed, each is counted apart, the decisions first, singular and plural', () => {
    expect(lead('finding', 'choice', 'choice', 'left', 'choice', 'finding')).toBe(
      '3 decisions, 2 findings, 1 thing left out',
    );
    expect(lead('left', 'finding')).toBe('1 finding, 1 thing left out');
    expect(lead('choice', 'left', 'left')).toBe('1 decision, 2 things left out');
  });
});
