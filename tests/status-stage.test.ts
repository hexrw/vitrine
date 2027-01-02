// Where a GitHub Project's Status stands, told from its name (src/core/tickets/status-stage.ts).
import { describe, expect, test } from 'bun:test';
import { stageOfName, stagesOf } from '../src/core/tickets/status-stage.ts';

describe('the stage a Status name says', () => {
  test.each([
    ['Todo', 'todo'],
    ['To do', 'todo'],
    ['📋 Backlog', 'todo'],
    ['Not started', 'todo'],
    ['Ready', 'todo'],
    ['Ready for development', 'todo'],
    ['In progress', 'work'],
    ['🏗 In Progress', 'work'],
    ['Doing', 'work'],
    ['Blocked', 'work'],
    ['In review', 'review'],
    ['Ready for review', 'review'],
    ['QA', 'review'],
    ['Ready to deploy', 'review'],
    ['Done', 'done'],
    ['✅ Done', 'done'],
    ['Won’t do', 'done'],
    ["Won't fix", 'done'],
    ['Released', 'done'],
    ['Cancelled', 'done'],
    ['Hotovo', null],
    ['', null],
  ] as const)('%s: %s', (name, stage) => expect(stageOfName(name)).toBe(stage));
});

describe('the stages of a Project', () => {
  const stages = (names: string[], closed: string[] = []) =>
    Object.values(Object.fromEntries(stagesOf(names, (name) => closed.includes(name))));

  test('an unknown name stands where the one before it does', () => {
    expect(stages(['Fridge', 'Todo', 'Doing', 'With Kim', 'Done'])).toEqual([
      'todo',
      'todo',
      'work',
      'work',
      'done',
    ]);
  });

  test('one nobody knows is over when all its tickets are closed, and what follows it is not', () => {
    expect(stages(['Nové', 'Hotovo', 'Později'], ['Hotovo'])).toEqual(['todo', 'done', 'todo']);
  });

  test('a known name keeps its stage whatever its tickets are', () => {
    expect(stages(['Todo', 'Doing'], ['Doing'])).toEqual(['todo', 'work']);
  });
});
