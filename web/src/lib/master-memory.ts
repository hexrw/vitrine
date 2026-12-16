// The Memory page's logic as plain data (docs/master.md, "Memory"): memories grouped by scope,
// each memory's line, the Markdown export, and the remember card's words in the chat.
import type { MasterCard, MasterMemory, MasterMemoryScope } from '@shared/types';
import { ago } from './format';
import { MEMORY_TEXT } from './glossary-master';
import type { MenuEntry } from './row-menu';

export interface MemoryGroup {
  key: string;
  title: string;
  scope: MasterMemoryScope;
  scopeId: string | null;
  /** The project's name or the session's title; null for everywhere. */
  name: string | null;
  memories: MasterMemory[];
}

const ORDER: Record<MasterMemoryScope, number> = { install: 0, project: 1, session: 2 };

/** Everywhere first, then each project and each session by name; the server's order inside. */
export function memoryGroups(memories: readonly MasterMemory[]): MemoryGroup[] {
  const groups = new Map<string, MemoryGroup>();
  for (const m of memories) {
    const key = `${m.scope}:${m.scopeId ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      const name = m.scope === 'install' ? null : (m.scopeName ?? m.scopeId ?? '');
      group = {
        key,
        scope: m.scope,
        scopeId: m.scopeId,
        name,
        title:
          m.scope === 'install'
            ? MEMORY_TEXT.everywhere
            : m.scope === 'project'
              ? MEMORY_TEXT.project(name ?? '')
              : MEMORY_TEXT.session(name ?? ''),
        memories: [],
      };
      groups.set(key, group);
    }
    group.memories.push(m);
  }
  return [...groups.values()].sort(
    (a, b) => ORDER[a.scope] - ORDER[b.scope] || (a.name ?? '').localeCompare(b.name ?? ''),
  );
}

function sourceWords(m: MasterMemory): string {
  switch (m.source) {
    case 'conversation':
      return MEMORY_TEXT.fromConversation;
    case 'session':
      return MEMORY_TEXT.fromSession(m.sourceTitle ?? m.sourceId ?? '');
    case 'page':
      return MEMORY_TEXT.fromPage;
    default:
      return MEMORY_TEXT.fromChat;
  }
}

/** Under a memory's text: its kind, where it came from, when recall last used it, its versions. */
export function memoryLine(m: MasterMemory, now: number): string {
  return [
    MEMORY_TEXT.kind[m.kind],
    sourceWords(m),
    m.lastUsedAt ? MEMORY_TEXT.used(ago(m.lastUsedAt, now)) : MEMORY_TEXT.neverUsed,
    ...(m.versions > 0 ? [MEMORY_TEXT.earlier(m.versions)] : []),
  ].join(' · ');
}

/** Export as Markdown: a heading per group, a line per memory. */
export function memoryMarkdown(memories: readonly MasterMemory[], _now: number): string {
  const lines = [`# ${MEMORY_TEXT.markdownTitle}`];
  for (const group of memoryGroups(memories)) {
    lines.push('', `## ${group.title}`, '');
    for (const m of group.memories) {
      const pinned = m.pinned ? ` (${MEMORY_TEXT.pinned})` : '';
      lines.push(`- **${MEMORY_TEXT.kind[m.kind]}**${pinned}: ${m.text.replace(/\s+/g, ' ')}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function memoryFilename(now: number): string {
  const d = new Date(now);
  return `master-memory-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.md`;
}

/** A remember card in the chat: its line, and whether Undo forgets it. */
export function memoryCardWords(card: MasterCard): { line: string; undo: boolean } {
  const m = card.memory;
  if (!m) return { line: '', undo: false };
  if (m.gone) return { line: MEMORY_TEXT.forgotten(m.text), undo: false };
  if (card.state === 'done' && m.id) return { line: MEMORY_TEXT.remembered(m.text), undo: true };
  return { line: MEMORY_TEXT.keepRule(m.text), undo: false };
}

export type MemoryAction = 'edit' | 'pin' | 'delete';

/** A memory's menu: Edit and Pin while masterMemory is on (saying why not when off), Delete always. */
export function memoryMenu(m: MasterMemory, enabled: boolean): MenuEntry<MemoryAction>[] {
  const off = enabled ? null : MEMORY_TEXT.offShort;
  return [
    { id: 'edit', label: MEMORY_TEXT.edit, group: 'open', disabled: off },
    {
      id: 'pin',
      label: m.pinned ? MEMORY_TEXT.unpin : MEMORY_TEXT.pin,
      group: 'state',
      disabled: off,
    },
    { id: 'delete', label: MEMORY_TEXT.delete, group: 'danger', disabled: null },
  ];
}
