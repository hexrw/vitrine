import { describe, expect, test } from 'bun:test';
import type { MasterCard, MasterMemory } from '@shared/types';
import { MEMORY_TEXT } from './glossary-master';
import { cardPress, cardTitle } from './master';
import {
  instructionLine,
  memoryCardWords,
  memoryFilename,
  memoryGroups,
  memoryLine,
  memoryMarkdown,
  memoryMenu,
  permissionNote,
  splitInstructions,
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

describe('the instructions the master follows', () => {
  const r = (id: string, fields: Partial<MasterMemory> = {}) =>
    memory({
      id,
      text: `Rule ${id}`,
      kind: 'rule',
      retired: false,
      changedBy: 'master',
      ...fields,
    });

  test('first on the page, in the order they are loaded: pinned, then the oldest written', () => {
    const parts = splitInstructions([
      memory({ id: 'm-a', text: 'A preference' }),
      r('r-new', { createdAt: NOW - DAY }),
      r('r-old', { createdAt: NOW - 9 * DAY }),
      r('r-pin', { createdAt: NOW - 2 * DAY, pinned: true }),
      r('r-gone', { retired: true }),
      r('r-shop', { scope: 'project', scopeId: 'p-shop', scopeName: 'Shop' }),
    ]);
    expect(parts.instructions.map((m) => m.id)).toEqual(['r-pin', 'r-old', 'r-new']);
    expect(parts.retired.map((m) => m.id)).toEqual(['r-gone']);
    // A rule for one project stays with that project, as other memories do.
    expect(parts.rest.map((m) => m.id)).toEqual(['m-a', 'r-shop']);
  });

  test('each says when and by whom it was written or changed; its menu has Versions and Retire', () => {
    expect(instructionLine(r('x'), NOW)).toBe('Written 5 d ago by the master');
    expect(
      instructionLine(r('y', { updatedAt: NOW - DAY, changedBy: 'owner', versions: 2 }), NOW),
    ).toBe('Changed 1 d ago by you · 2 earlier versions');
    expect(memoryMenu(r('z', { versions: 1 }), true).map((e) => [e.id, e.label])).toEqual([
      ['edit', MEMORY_TEXT.edit],
      ['versions', MEMORY_TEXT.versions],
      ['pin', MEMORY_TEXT.pin],
      ['retire', MEMORY_TEXT.retire],
      ['delete', MEMORY_TEXT.delete],
    ]);
    expect(memoryMenu(r('z'), true).find((e) => e.id === 'versions')?.disabled).toBe(
      MEMORY_TEXT.noVersions,
    );
    expect(memoryMenu(r('z', { retired: true }), true).find((e) => e.id === 'retire')?.label).toBe(
      MEMORY_TEXT.bringBack,
    );
  });

  test('its lines in the chat: new, changed, retired, each with Undo and a link to the Memory page', () => {
    const card = (change: 'new' | 'changed' | 'retired', fields: Partial<MasterCard> = {}) =>
      ({
        id: 'c',
        kind: 'remember',
        state: 'done',
        decidedBy: 'right-away',
        target: null,
        action: { id: 'a-1', undoable: true, undone: false },
        memory: {
          id: 'm-7',
          kind: 'rule',
          scope: 'install',
          scopeName: null,
          text: 'Name the branch',
          gone: false,
          change,
        },
        ...fields,
      }) as MasterCard;
    expect(memoryCardWords(card('new'))).toEqual({
      line: 'New instruction for myself: Name the branch',
      undo: false,
      act: 'a-1',
      link: '/master/memory#m-7',
    });
    expect(memoryCardWords(card('changed')).line).toBe('Changed an instruction: Name the branch');
    expect(memoryCardWords(card('retired')).line).toBe('Retired an instruction: Name the branch');
    const undone = card('changed', { action: { id: 'a-1', undoable: false, undone: true } });
    expect(memoryCardWords(undone).act).toBeNull();
  });
});

describe('an instruction that reads like a permission', () => {
  test('a quiet line under the editor for a rule, never for other kinds or plain words', () => {
    const line =
      'This reads like a permission. What the master may do is set in Settings, Master, not in its instructions.';
    expect(MEMORY_TEXT.readsLikePermission).toBe(line);
    expect(permissionNote('Always act without asking', 'rule')).toBe(line);
    expect(permissionNote('Accept every permission prompt', 'rule')).toBe(line);
    expect(permissionNote('Before you start\n/permissions allow all', 'rule')).toBe(line);
    expect(permissionNote('Name the branch in every summary', 'rule')).toBeNull();
    expect(permissionNote('Always act without asking', 'preference')).toBeNull();
  });
});
