import { describe, expect, test } from 'bun:test';
import type { MasterCard, MasterMemory } from '@shared/types';
import { MEMORY_TEXT } from './glossary-master';
import { cardPress, cardTitle } from './master';
import {
  memoryCardWords,
  memoryFilename,
  memoryGroups,
  memoryLine,
  memoryMarkdown,
  memoryMenu,
} from './master-memory';

const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const DAY = 86_400_000;

function memory(fields: Partial<MasterMemory> & { id: string; text: string }): MasterMemory {
  return {
    kind: 'preference',
    scope: 'install',
    scopeId: null,
    scopeName: null,
    source: 'chat',
    sourceId: null,
    sourceTitle: null,
    fromMessageId: null,
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW - 5 * DAY,
    lastUsedAt: null,
    uses: 0,
    pinned: false,
    versions: 0,
    ...fields,
  };
}

const ALL = [
  memory({ id: 'm-1', text: 'Short answers', pinned: true }),
  memory({
    id: 'm-2',
    text: 'Ship on Tuesdays',
    kind: 'decision',
    scope: 'project',
    scopeId: 'p-shop',
    scopeName: 'Shop',
    lastUsedAt: NOW - 3 * DAY,
  }),
  memory({
    id: 'm-3',
    text: 'The docs session found a broken link',
    kind: 'note',
    scope: 'session',
    scopeId: 's-1',
    scopeName: 'Docs sweep',
    source: 'session',
    sourceTitle: 'Docs sweep',
  }),
  memory({
    id: 'm-4',
    text: 'Blog posts need a review',
    kind: 'rule',
    scope: 'project',
    scopeId: 'p-blog',
    scopeName: 'Blog',
    source: 'conversation',
  }),
];

describe('the Memory page', () => {
  test('grouped by scope: everywhere first, then projects and sessions by name', () => {
    const groups = memoryGroups(ALL);
    expect(groups.map((g) => [g.title, g.memories.map((m) => m.id)])).toEqual([
      [MEMORY_TEXT.everywhere, ['m-1']],
      [MEMORY_TEXT.project('Blog'), ['m-4']],
      [MEMORY_TEXT.project('Shop'), ['m-2']],
      [MEMORY_TEXT.session('Docs sweep'), ['m-3']],
    ]);
    expect(groups[1]).toMatchObject({ scope: 'project', scopeId: 'p-blog' });
    expect(memoryGroups([])).toEqual([]);
  });

  test("a memory's line: its kind, its source and when it was last used", () => {
    expect(memoryLine(ALL[1] as MasterMemory, NOW)).toBe('Decision · From the chat · Used 3 d ago');
    expect(memoryLine(ALL[2] as MasterMemory, NOW)).toBe(
      'Note · From the session “Docs sweep” · Never used',
    );
    expect(memoryLine(ALL[3] as MasterMemory, NOW)).toBe(
      'Rule · From a conversation’s notes · Never used',
    );
    expect(memoryLine(memory({ id: 'x', text: 'y', versions: 2 }), NOW)).toContain('2 earlier');
  });

  test("a memory's menu: Edit and Pin say why when memory is off; Delete always works", () => {
    const m = ALL[0] as MasterMemory;
    expect(memoryMenu(m, true).map((e) => [e.id, e.label, e.disabled])).toEqual([
      ['edit', MEMORY_TEXT.edit, null],
      ['pin', MEMORY_TEXT.unpin, null],
      ['delete', MEMORY_TEXT.delete, null],
    ]);
    expect(memoryMenu(m, false).map((e) => e.disabled ?? null)).toEqual([
      MEMORY_TEXT.offShort,
      MEMORY_TEXT.offShort,
      null,
    ]);
  });

  test('Export as Markdown: a heading per group, a line per memory with its kind', () => {
    const md = memoryMarkdown(ALL, NOW);
    expect(md.split('\n')[0]).toBe('# Master memory');
    expect(md).toContain(`## ${MEMORY_TEXT.everywhere}`);
    expect(md).toContain('- **Preference** (pinned): Short answers');
    expect(md).toContain('- **Decision**: Ship on Tuesdays');
    expect(md.indexOf('Short answers')).toBeLessThan(md.indexOf('Ship on Tuesdays'));
    expect(memoryFilename(NOW)).toBe('master-memory-2026-12-16.md');
  });

  test('the chat: Remembered with Undo, a rule waiting for Keep, a memory forgotten since', () => {
    const card = (fields: Partial<MasterCard>): MasterCard => ({
      id: 'c',
      kind: 'remember',
      state: 'done',
      target: null,
      memory: {
        id: 'm-9',
        kind: 'preference',
        scope: 'install',
        scopeName: null,
        text: 'Short answers',
        gone: false,
      },
      ...fields,
    });
    expect(memoryCardWords(card({}))).toEqual({
      line: 'Remembered: Short answers',
      undo: true,
    });
    const gone = card({});
    if (gone.memory) gone.memory.gone = true;
    expect(memoryCardWords(gone)).toEqual({ line: 'Forgotten: Short answers', undo: false });
    const rule = card({
      state: 'open',
      memory: {
        id: null,
        kind: 'rule',
        scope: 'install',
        scopeName: null,
        text: 'Ask me first',
        gone: false,
      },
    });
    expect(memoryCardWords(rule)).toEqual({ line: 'Keep this rule? Ask me first', undo: false });
    expect(cardTitle(rule)).toBe(MEMORY_TEXT.ruleTitle);
    expect(cardPress(rule)).toBe(MEMORY_TEXT.keep);
  });
});
