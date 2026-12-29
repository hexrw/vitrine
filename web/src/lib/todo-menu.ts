// What To do offers for an item, as plain data: its row's context menu and its "more" button hold
// every one of the row's buttons and links, by the same names. A session's page offers the same
// for its own items (place 'session'), in their rows' menus and in the palette.
import type { AnswerFixed, TodoItem, TodoSession, TodoView } from '@shared/types';
import { linkFor, type Viewer } from './files';
import { ROW_MENU } from './glossary-menus';
import { TERMINAL } from './glossary-terminal';
import {
  ANSWER,
  CHANGE,
  CLOSED_TOAST,
  COPY_DRAFT,
  DEFAULTS,
  DESELECT,
  DROP,
  HISTORY,
  LATER,
  MARK_ANSWERED,
  MARK_DONE,
  OPEN_WHERE,
  REOPEN,
  SELECT,
} from './glossary-todo';
import type { ShortcutId } from './keymap';
import type { MenuEntry } from './row-menu';
import { sessionEnded } from './todo';
import { canPutOff, laterChoices } from './todo-later';

export type TodoAction =
  | 'session'
  | 'terminal'
  | 'link'
  | 'close'
  | 'drop'
  | 'reopen'
  | 'change'
  | 'default'
  | 'later'
  | 'back'
  | 'select'
  | 'history'
  | 'copyText'
  | 'copyDraft';

/**
 * What a menu needs of an item: its record, whether Vitrine runs its session, and whether that
 * session has ended (sessionEnded: Drop comes first).
 */
export interface TodoMenuItem {
  record: TodoItem['record'];
  session: Pick<TodoSession, 'hostedId'> & Partial<Pick<TodoSession, 'status' | 'hostedState'>>;
  /** It is put off until then. */
  laterUntil?: number | null;
  /** Why its answer cannot be changed (TodoItem.fixed). */
  fixed?: AnswerFixed | null;
}

export interface TodoMenuContext {
  view: TodoView;
  selected: boolean;
  /** Its history shows; null where the row has none to show (a session page's Work list). */
  history: boolean | null;
  /** A change to it is on its way. */
  busy: boolean;
  /**
   * Where the row is: To do (the default), its own session's page, which leaves out the way to
   * the page it is on and choosing several, or the Sessions page's home pane, which leaves out
   * choosing several.
   */
  place?: 'todo' | 'session' | 'home';
  /** The page can ask for a time of the owner's own (To do's Later). */
  pick?: boolean;
  now?: number;
  /** Who reads it: a link only the Mac can open is left out on a paired device. */
  viewer?: Viewer;
}

/** An action item's "where" when it is a web address: the link it opens; null otherwise. */
export function whereLink(where: string | null | undefined): string | null {
  const url = where?.trim() ?? '';
  return /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/**
 * What a link opens, in few words: "example/shop #7" for a pull request or an issue, "team/api !12"
 * for a merge request, a ticket's key; any other address without its scheme. The whole address is
 * the link's tooltip.
 */
export function whereWords(url: string): string {
  const bare = url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  const path = bare.replace(/[?#].*$/, '');
  const pull = /^[^/]+\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)(?:\/|$)/.exec(path);
  if (pull) return `${pull[1]} #${pull[2]}`;
  const merge = /^[^/]+\/(.+?)\/-\/(merge_requests|issues)\/(\d+)(?:\/|$)/.exec(path);
  if (merge) return `${merge[1]} ${merge[2] === 'issues' ? '#' : '!'}${merge[3]}`;
  return /\/browse\/([A-Z][A-Z0-9_]*-\d+)$/.exec(path)?.[1] ?? bare;
}

/** Whether an action item's "where" is a link this reader can open. */
export const opensHere = (where: string | null | undefined, viewer?: Viewer): boolean => {
  const url = whereLink(where);
  return url !== null && (!viewer || Boolean(linkFor(url, viewer)?.href));
};

/** Which of To do's views a record is in: open, or closed (done, dropped, answered, expired). */
export const todoViewOf = (record: TodoItem['record']): TodoView =>
  record.state === 'open' ? 'open' : 'closed';

export function todoMenu(item: TodoMenuItem, ctx: TodoMenuContext): MenuEntry<TodoAction>[] {
  const r = item.record;
  const byDefault = r.kind === 'question' ? r.defaultAction?.trim() || null : null;
  const saving = ctx.busy ? ROW_MENU.saving : null;
  const open = ctx.view === 'open';
  const now = ctx.now ?? Date.now();
  const onTodo = ctx.place !== 'session';
  // Choosing several is To do's alone: its toolbar acts on them.
  const choosing = (ctx.place ?? 'todo') === 'todo';
  // Its keys too: another page has its own. `name`: what the key is called, where one key does
  // what several entries say.
  const key = (shortcut: ShortcutId, name?: string) =>
    choosing ? { shortcut, ...(name ? { name } : {}) } : {};
  const close: MenuEntry<TodoAction> | null = open
    ? {
        id: 'close',
        label: r.kind === 'question' ? MARK_ANSWERED : MARK_DONE,
        group: 'state',
        disabled: saving,
        ...key('todo.close', MARK_DONE),
      }
    : null;
  const drop: MenuEntry<TodoAction> | null = open
    ? { id: 'drop', label: DROP, group: 'state', disabled: saving, ...key('todo.drop') }
    : null;
  const entries: (MenuEntry<TodoAction> | null)[] = [
    onTodo
      ? {
          id: 'session',
          label: TERMINAL.openSessionPage,
          group: 'open',
          ...(item.session.hostedId ? {} : key('todo.session', ANSWER.openSession)),
        }
      : null,
    item.session.hostedId
      ? {
          id: 'terminal',
          label: TERMINAL.openInSessions,
          group: 'open',
          ...key('todo.session', ANSWER.openSession),
        }
      : null,
    r.kind === 'action' && opensHere(r.where, ctx.viewer)
      ? { id: 'link', label: OPEN_WHERE, group: 'open', ...key('todo.open') }
      : null,
    open && byDefault !== null
      ? {
          id: 'default',
          label: DEFAULTS.go,
          // What it agrees to, in the session's words.
          note: byDefault,
          group: 'answer',
          disabled: saving,
          ...key('todo.default'),
        }
      : null,
    // An ended session will not settle it: Drop comes first.
    ...(sessionEnded(item.session) ? [drop, close] : [close, drop]),
    open && canPutOff(item, now)
      ? {
          id: 'later',
          label: LATER.name,
          group: 'state',
          disabled: saving,
          sub: laterChoices(now, ctx.pick === true),
          ...key('todo.later'),
        }
      : null,
    open && item.laterUntil != null
      ? { id: 'back', label: LATER.back, group: 'state', disabled: saving }
      : null,
    r.kind === 'question' && r.state === 'answered'
      ? {
          id: 'change',
          label: CHANGE.name,
          group: 'answer',
          disabled: saving ?? (item.fixed ? CHANGE.fixed[item.fixed] : null),
        }
      : null,
    open ? null : { id: 'reopen', label: REOPEN, group: 'state', disabled: saving },
    open && choosing
      ? {
          id: 'select',
          label: ctx.selected ? DESELECT : SELECT,
          name: SELECT,
          group: 'organise',
          ...key('todo.select'),
        }
      : null,
    ctx.history === null
      ? null
      : { id: 'history', label: HISTORY, group: 'organise', checked: ctx.history },
    { id: 'copyText', label: ROW_MENU.copyText, group: 'copy' },
    r.kind === 'action' && r.draft
      ? { id: 'copyDraft', label: COPY_DRAFT, group: 'copy', ...key('todo.copy') }
      : null,
  ];
  return entries.filter((e): e is MenuEntry<TodoAction> => e !== null);
}

/** An open item's one main action, which a swipe on its row does on a phone (lib/swipe.ts). */
export interface TodoMain {
  id: 'close' | 'drop';
  /** The menu's name for it. */
  label: string;
  /**
   * Reopen takes it back whole. Not so while a call of the session waits for the question's answer:
   * the session hears at once that it is closed.
   */
  undone: boolean;
}

/**
 * The row's first button: Mark done, Mark answered for a question, or Drop once its session has
 * ended. Null for a closed item.
 */
export function todoMain(item: TodoMenuItem, now: number): TodoMain | null {
  const r = item.record;
  if (r.state !== 'open') return null;
  const waited = r.kind === 'question' && (r.waitingUntil ?? 0) > now;
  if (sessionEnded(item.session)) return { id: 'drop', label: DROP, undone: !waited };
  return { id: 'close', label: r.kind === 'question' ? MARK_ANSWERED : MARK_DONE, undone: !waited };
}

/**
 * What closing items says, and which of them Undo takes back: all but those whose session was
 * waiting for the answer, which has heard it by then. `closed`: those the server closed.
 */
export function closedToast(
  items: readonly TodoMenuItem[],
  closed: readonly string[],
  state: 'done' | 'dropped',
  now: number,
): { words: string; note: string | undefined; undo: string[] } {
  const gone = items.filter((i) => closed.includes(i.record.id));
  const undo = gone.filter((i) => todoMain(i, now)?.undone !== false).map((i) => i.record.id);
  const heard = gone.length - undo.length;
  const [one] = items;
  const what =
    items.length === 1 && one ? one.record.text : CLOSED_TOAST.items(closed.length || items.length);
  return {
    words: CLOSED_TOAST[state](what),
    note:
      heard === 0
        ? undefined
        : gone.length === 1
          ? CLOSED_TOAST.heardOne
          : CLOSED_TOAST.heard(heard),
    undo,
  };
}

/** What Undo says once it has brought them back. */
export function reopenedToast(
  items: readonly Pick<TodoMenuItem, 'record'>[],
  back: readonly string[],
): string {
  const one = back.length === 1 ? items.find((i) => i.record.id === back[0]) : undefined;
  return CLOSED_TOAST.reopened(one ? one.record.text : CLOSED_TOAST.items(back.length));
}

/** One of a session page's palette entries for its open items: the menu's entry and its item. */
export interface TodoPaletteEntry<T extends TodoMenuItem = TodoMenuItem> {
  item: T;
  entry: MenuEntry<TodoAction>;
  /** The menu's name, then the item's text: "Mark done: Post the release note". */
  label: string;
}

/**
 * What a session's page offers in the palette for its open items: each entry of their rows'
 * menus but History (a row's own view), under the menu's name with the item's text after it.
 */
export function todoPaletteEntries<T extends TodoMenuItem>(
  items: readonly T[],
  busy: string | null,
): TodoPaletteEntry<T>[] {
  return items.flatMap((item) =>
    todoMenu(item, {
      view: todoViewOf(item.record),
      selected: false,
      history: null,
      busy: busy === item.record.id,
      place: 'session',
    }).flatMap((entry) =>
      // A choice of times is an entry each: "Later, tomorrow morning: Post the release note".
      (entry.sub ?? [entry]).map((one) => ({
        item,
        entry: one,
        label: `${one === entry ? entry.label : `${entry.label}, ${one.label}`}: ${item.record.text}`,
      })),
    ),
  );
}
