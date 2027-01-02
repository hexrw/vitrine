// What a question carries beyond its text and options (docs/questions.md): a longer description,
// per option a tooltip, a description and attachments, whether several options may be chosen and
// whether the owner may write their own answer, and attachments for the question as a whole. Each
// attachment is an item of the question's own session (by id), a Mermaid diagram's source or a
// small table. Here they are checked as written and read back as stored; records.ts keeps them in
// the record's data and checks that every item is the session's own.
import { typedWords } from '../shared/typed-words.ts';
import type { QuestionAttachment, QuestionChoice } from '../shared/types.ts';

/** Every limit, so the command, the tool and the record agree. */
export const RICH_LIMITS = {
  /** The question's description, Markdown. */
  detail: 4000,
  /** An option's tooltip: one line. */
  tip: 150,
  /** An option's description, Markdown. */
  explain: 2000,
  /** Attachments of the question as a whole. */
  attachments: 6,
  /** Attachments of one option. */
  optionAttachments: 3,
  /** A Mermaid diagram's source. */
  mermaid: 8000,
  tableColumns: 8,
  tableRows: 20,
  cell: 200,
  /** An attachment's own title. */
  title: 120,
  /** Options of a question (as `options` already allowed). */
  options: 10,
  label: 200,
  /** What the session notes for its later self (docs/questions.md, "A late answer"). */
  remember: 1500,
  /** What it did without the answer, and why. */
  wentOn: 1000,
} as const;

type Fail = (message: string) => never;
type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function str(value: unknown, name: string, max: number, fail: Fail): string {
  if (typeof value !== 'string' || value.trim() === '') return fail(`${name}: expected some text`);
  if (value.length > max) return fail(`${name}: at most ${max} characters`);
  return typedWords(value).trim();
}

/** Text or null ('' and null are null). */
function optional(value: unknown, name: string, max: number, fail: Fail): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return str(value, name, max, fail);
}

function only(entry: Json, keys: readonly string[], name: string, fail: Fail): void {
  for (const key of Object.keys(entry)) {
    if (!keys.includes(key)) fail(`${name}: unknown field ${key}`);
  }
}

/** The question's description, or null. */
export const checkDetail = (value: unknown, fail: Fail): string | null =>
  optional(value, 'detail', RICH_LIMITS.detail, fail);

function attachment(value: unknown, name: string, fail: Fail): QuestionAttachment {
  if (!isObject(value)) return fail(`${name}: expected { kind: item | mermaid | table, ... }`);
  const title = optional(value.title, `${name}.title`, RICH_LIMITS.title, fail);
  switch (value.kind) {
    case 'item': {
      only(value, ['kind', 'itemId', 'title'], name, fail);
      const id = value.itemId;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
        return fail(`${name}.itemId: an item id of this session's page (a positive whole number)`);
      }
      return { kind: 'item', itemId: id, title };
    }
    case 'mermaid':
      only(value, ['kind', 'source', 'title'], name, fail);
      return {
        kind: 'mermaid',
        source: str(value.source, `${name}.source`, RICH_LIMITS.mermaid, fail),
        title,
      };
    case 'table': {
      only(value, ['kind', 'columns', 'rows', 'title'], name, fail);
      const { columns, rows } = value;
      if (!Array.isArray(columns) || columns.length === 0) {
        return fail(`${name}.columns: expected a list of column names`);
      }
      if (columns.length > RICH_LIMITS.tableColumns) {
        return fail(`${name}.columns: at most ${RICH_LIMITS.tableColumns}`);
      }
      if (!Array.isArray(rows) || rows.length > RICH_LIMITS.tableRows) {
        return fail(`${name}.rows: expected a list of rows (at most ${RICH_LIMITS.tableRows})`);
      }
      const cell = (v: unknown, at: string) => {
        if (typeof v === 'number' || typeof v === 'boolean') v = String(v);
        if (v === null || v === undefined) v = '';
        if (typeof v !== 'string') return fail(`${at}: expected text`);
        if (v.length > RICH_LIMITS.cell)
          return fail(`${at}: at most ${RICH_LIMITS.cell} characters`);
        return v.trim();
      };
      return {
        kind: 'table',
        columns: columns.map((c, i) => cell(c, `${name}.columns[${i}]`)),
        rows: rows.map((row, r) => {
          if (!Array.isArray(row) || row.length > columns.length) {
            return fail(`${name}.rows[${r}]: expected at most ${columns.length} cells`);
          }
          const cells = row.map((c, i) => cell(c, `${name}.rows[${r}][${i}]`));
          while (cells.length < columns.length) cells.push('');
          return cells;
        }),
        title,
      };
    }
    default:
      return fail(`${name}.kind: one of item, mermaid, table`);
  }
}

/** A list of attachments as written, checked; `max` is the most it may hold. */
export function checkAttachments(
  value: unknown,
  name: string,
  max: number,
  fail: Fail,
): QuestionAttachment[] {
  if (value === null) return [];
  if (!Array.isArray(value)) return fail(`${name}: expected a list of attachments`);
  if (value.length > max) return fail(`${name}: at most ${max}`);
  return value.map((a, n) => attachment(a, `${name}[${n}]`, fail));
}

/** The options with their tooltips, descriptions and attachments; labels are unique. */
export function checkChoices(value: unknown, fail: Fail): QuestionChoice[] {
  if (!Array.isArray(value) || value.length > RICH_LIMITS.options) {
    return fail(`choices: expected a list of options (at most ${RICH_LIMITS.options})`);
  }
  const seen = new Set<string>();
  return value.map((entry, n) => {
    const name = `choices[${n}]`;
    if (!isObject(entry)) return fail(`${name}: expected { label, tip, detail, attachments }`);
    only(entry, ['label', 'tip', 'detail', 'attachments'], name, fail);
    const label = str(entry.label, `${name}.label`, RICH_LIMITS.label, fail);
    if (seen.has(label)) fail(`${name}.label: "${label}" is offered twice`);
    seen.add(label);
    const tip = optional(entry.tip, `${name}.tip`, RICH_LIMITS.tip, fail);
    if (tip?.includes('\n')) fail(`${name}.tip: one line`);
    return {
      label,
      tip,
      detail: optional(entry.detail, `${name}.detail`, RICH_LIMITS.explain, fail),
      attachments:
        entry.attachments === undefined
          ? []
          : checkAttachments(
              entry.attachments,
              `${name}.attachments`,
              RICH_LIMITS.optionAttachments,
              fail,
            ),
    };
  });
}

/** Every item id the question's attachments and its options' name, in order, once each. */
export function attachedItemIds(data: Json): number[] {
  const ids: number[] = [];
  const from = (list: unknown) => {
    for (const a of attachmentsOf(list)) if (a.kind === 'item') ids.push(a.itemId);
  };
  from(data.attachments);
  for (const c of choicesOf(data.choices)) from(c.attachments);
  return [...new Set(ids)];
}

// ------------------------------------------------------------------- reading back

const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Stored attachments, as they read; anything unreadable is left out. */
export function attachmentsOf(value: unknown): QuestionAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((a): QuestionAttachment[] => {
    if (!isObject(a)) return [];
    const title = textOrNull(a.title);
    if (a.kind === 'item' && typeof a.itemId === 'number') {
      return [{ kind: 'item', itemId: a.itemId, title }];
    }
    if (a.kind === 'mermaid' && typeof a.source === 'string') {
      return [{ kind: 'mermaid', source: a.source, title }];
    }
    if (a.kind === 'table' && Array.isArray(a.columns) && Array.isArray(a.rows)) {
      const texts = (row: unknown) =>
        Array.isArray(row) ? row.map((c) => (typeof c === 'string' ? c : '')) : [];
      return [{ kind: 'table', columns: texts(a.columns), rows: a.rows.map(texts), title }];
    }
    return [];
  });
}

/** Stored options with their help, as they read. */
export function choicesOf(value: unknown): QuestionChoice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((c): QuestionChoice[] =>
    isObject(c) && typeof c.label === 'string'
      ? [
          {
            label: c.label,
            tip: textOrNull(c.tip),
            detail: textOrNull(c.detail),
            attachments: attachmentsOf(c.attachments),
          },
        ]
      : [],
  );
}
