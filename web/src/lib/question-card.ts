// What a session's question card shows (features/answers/answer-box.tsx, docs/questions.md): the
// longer description and whether it starts folded, the options with their tooltips and
// explanations, how the owner answers (one option, several, their own words), the default the
// session takes meanwhile, and each attachment resolved to something the card can draw. No DOM
// types: the web tests run without them.
import type { QuestionAttachment, QuestionRecord } from '@shared/types';
import { fileUrl, isHttpUrl } from './files';

/** A description up to this many characters shows open; a longer one starts folded. */
export const FOLD_AT = 400;

/** Whether a description starts folded behind Show more. */
export function folds(text: string): boolean {
  return text.trim().length > FOLD_AT;
}

/** An option as the card draws it. */
export interface ChoiceView {
  label: string;
  /** One line shown on hover and on focus; null when none. */
  tip: string | null;
  /** Its explanation, Markdown; null when none. */
  detail: string | null;
  attachments: QuestionAttachment[];
  /** Whether it has an explanation or attachments to open. */
  more: boolean;
}

export interface QuestionView {
  /** The longer description, Markdown; null when none. */
  detail: string | null;
  attachments: QuestionAttachment[];
  choices: ChoiceView[];
  /** Several options may be picked (checkboxes and one Answer). */
  multiple: boolean;
  /** The owner may write their own answer (the text box shows). */
  freeText: boolean;
  /** What the session does meanwhile; null when it said nothing or the question is closed. */
  meanwhile: string | null;
  /** Anything that needs the card's rich parts (Markdown, pictures, diagrams, tables). */
  rich: boolean;
  /** The options are drawn as before: a row of buttons that fill the text box. */
  plainOptions: boolean;
}

const text = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

export function questionView(q: QuestionRecord): QuestionView {
  const options = q.options ?? [];
  const given = q.choices ?? [];
  const choices = options.map((label, i): ChoiceView => {
    const own = given[i]?.label === label ? given[i] : given.find((c) => c.label === label);
    const detail = text(own?.detail);
    const attachments = own?.attachments ?? [];
    return {
      label,
      tip: text(own?.tip),
      detail,
      attachments,
      more: detail !== null || attachments.length > 0,
    };
  });
  const detail = text(q.detail);
  const attachments = q.attachments ?? [];
  const multiple = q.multiple === true && options.length > 0;
  const freeText = q.freeText !== false || options.length === 0;
  return {
    detail,
    attachments,
    choices,
    multiple,
    freeText,
    meanwhile: q.state === 'open' ? text(q.defaultAction) : null,
    rich: detail !== null || attachments.length > 0 || choices.some((c) => c.more),
    plainOptions: !multiple && freeText && choices.every((c) => c.tip === null && !c.more),
  };
}

/** An attachment as the card draws it; `gone` when its item is no longer there. */
export type Drawable =
  | {
      kind: 'image';
      src: string;
      title: string | null;
      width: number | null;
      height: number | null;
    }
  | { kind: 'video'; src: string; file: string; poster: string | null; title: string | null }
  | { kind: 'mermaid'; source: string; title: string | null }
  | { kind: 'table'; columns: string[]; rows: string[][]; title: string | null }
  | { kind: 'link'; href: string; title: string; external: boolean }
  | { kind: 'gone'; title: string | null };

const baseName = (key: string) => key.split('/').pop() ?? key;

export function drawable(a: QuestionAttachment): Drawable {
  if (a.kind === 'mermaid') return { kind: 'mermaid', source: a.source, title: a.title };
  if (a.kind === 'table') {
    return { kind: 'table', columns: a.columns, rows: a.rows, title: a.title };
  }
  const item = a.item;
  const title = a.title ?? item?.title ?? null;
  if (!item) return { kind: 'gone', title };
  const file = item.objectKey;
  switch (item.kind) {
    case 'image':
      return file
        ? { kind: 'image', src: fileUrl(file), title, width: item.width, height: item.height }
        : { kind: 'gone', title };
    case 'video':
      return file
        ? {
            kind: 'video',
            src: fileUrl(file),
            file: fileUrl(file, { download: true }),
            poster: item.posterKey ? fileUrl(item.posterKey) : null,
            title,
          }
        : { kind: 'gone', title };
    case 'diagram':
      if (item.body) return { kind: 'mermaid', source: item.body, title };
      break;
    case 'link':
      if (isHttpUrl(item.url)) {
        return { kind: 'link', href: item.url, title: title ?? item.url, external: true };
      }
      break;
  }
  if (file)
    return { kind: 'link', href: fileUrl(file), title: title ?? baseName(file), external: true };
  return {
    kind: 'link',
    href: `/s/${item.sessionId}`,
    title: title ?? `#${item.id}`,
    external: false,
  };
}

/**
 * The answer as one text: the picked options in the session's order (a pick it no longer offers
 * is left out), then the owner's own words.
 */
export function composeAnswer(
  options: readonly string[],
  picked: readonly string[],
  own: string,
): string {
  const labels = options.filter((o) => picked.includes(o)).join(', ');
  return [labels, own.trim()].filter((part) => part !== '').join('; ');
}

/** Whole seconds a call of the session still waits for the answer; null when none waits. */
export function secondsLeft(until: number | null | undefined, now: number): number | null {
  if (until == null || until <= now) return null;
  return Math.ceil((until - now) / 1000);
}

/** Seconds as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
