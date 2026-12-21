// The Memory page's logic as plain data (docs/master.md, "Memory"): memories grouped by scope,
// each memory's line, the Markdown export, and the remember card's words in the chat.
import { ruleWidens } from '@shared/rule-words';
import type { MasterCard, MasterMemory, MasterMemoryKind, MasterMemoryScope } from '@shared/types';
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

/**
 * A remember card in the chat: its line, and whether Undo forgets it. A rule the master kept,
 * changed or retired by itself also says which action's Undo puts the version before back
 * (`act`) and links to the rule on the Memory page (`link`).
 */
export function memoryCardWords(card: MasterCard): {
  line: string;
  undo: boolean;
  act?: string | null;
  link?: string | null;
} {
  const m = card.memory;
  if (!m) return { line: '', undo: false };
  if (m.change && card.state === 'done') {
    const line =
      m.change === 'retired'
        ? MEMORY_TEXT.retiredRule(m.text)
        : m.change === 'changed'
          ? MEMORY_TEXT.changedRule(m.text)
          : MEMORY_TEXT.newRule(m.text);
    const act = card.action?.undoable ? card.action.id : null;
    return {
      line: m.gone ? MEMORY_TEXT.forgotten(m.text) : line,
      undo: false,
      act: m.gone ? null : act,
      link: m.id && !m.gone ? `/master/memory#${m.id}` : null,
    };
  }
  if (m.gone) return { line: MEMORY_TEXT.forgotten(m.text), undo: false };
  if (card.state === 'done' && m.id) return { line: MEMORY_TEXT.remembered(m.text), undo: true };
  return { line: MEMORY_TEXT.keepRule(m.text), undo: false };
}

export type MemoryAction = 'edit' | 'pin' | 'delete' | 'versions' | 'retire';

/**
 * A memory's menu: Edit and Pin while masterMemory is on (saying why not when off), Delete always.
 * A rule adds its Versions (with Restore) and Retire, or Bring back once retired.
 */
export function memoryMenu(m: MasterMemory, enabled: boolean): MenuEntry<MemoryAction>[] {
  const off = enabled ? null : MEMORY_TEXT.offShort;
  const rule = m.kind === 'rule';
  return [
    { id: 'edit', label: MEMORY_TEXT.edit, group: 'open', disabled: off },
    ...(rule
      ? [
          {
            id: 'versions' as const,
            label: MEMORY_TEXT.versions,
            group: 'open' as const,
            disabled: m.versions > 0 ? off : MEMORY_TEXT.noVersions,
          },
        ]
      : []),
    {
      id: 'pin',
      label: m.pinned ? MEMORY_TEXT.unpin : MEMORY_TEXT.pin,
      group: 'state',
      disabled: off,
    },
    ...(rule
      ? [
          {
            id: 'retire' as const,
            label: m.retired ? MEMORY_TEXT.bringBack : MEMORY_TEXT.retire,
            group: 'state' as const,
            disabled: off,
          },
        ]
      : []),
    { id: 'delete', label: MEMORY_TEXT.delete, group: 'danger', disabled: null },
  ];
}

/** The same order the server loads them in (memory.ts instructionOrder): pinned, then oldest. */
const byLoad = (a: MasterMemory, b: MasterMemory) =>
  Number(b.pinned) - Number(a.pinned) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

/**
 * The Memory page's parts: the master's instructions (rules kept everywhere) in the order they
 * are loaded, those retired, and every other memory for the groups below.
 */
export function splitInstructions(memories: readonly MasterMemory[]): {
  instructions: MasterMemory[];
  retired: MasterMemory[];
  rest: MasterMemory[];
} {
  const own = (m: MasterMemory) => m.kind === 'rule' && m.scope === 'install';
  const mine = memories.filter(own);
  return {
    instructions: mine.filter((m) => !m.retired).sort(byLoad),
    retired: mine.filter((m) => m.retired).sort(byLoad),
    rest: memories.filter((m) => !own(m)),
  };
}

/** Under an instruction: when it was written or last changed, and by whom, and its versions. */
export function instructionLine(m: MasterMemory, now: number): string {
  const by = m.changedBy === 'owner' ? MEMORY_TEXT.byYou : MEMORY_TEXT.byMaster;
  const when = ago(m.updatedAt, now);
  return [
    m.updatedAt > m.createdAt ? MEMORY_TEXT.changed(when, by) : MEMORY_TEXT.written(when, by),
    ...(m.versions > 0 ? [MEMORY_TEXT.earlier(m.versions)] : []),
  ].join(' · ');
}

/**
 * The quiet line under the Memory page's editor (and under an earlier version, before Restore)
 * when an instruction's words read like a permission, by the check the master's own instructions
 * meet (src/shared/rule-words.ts, memory.ts ruleRefusal). The owner's are saved anyway: no
 * instruction changes what the server lets the master do. Null for none, and for anything but a rule.
 */
export function permissionNote(text: string, kind: MasterMemoryKind): string | null {
  return kind === 'rule' && ruleWidens(text) ? MEMORY_TEXT.readsLikePermission : null;
}
