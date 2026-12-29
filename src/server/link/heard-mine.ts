// What waits for the person on a linked computer, as this one takes it (docs/computers.md, "Text
// from another computer"): the other one may be the one that was broken into. Every entry is read
// field by field into the shape the pages know, its words clipped and without control or format
// characters, what this build does not know left out; an entry that cannot be shown or acted on is
// dropped. Paths open inside this app or not at all, a link is a web address, a file is named by a
// key the page asks that computer for (`/api/at/<id>/files/<key>`), never by an address.
import { isComputerId, plainText } from '../../core/computer.ts';
import {
  ACTION_KINDS,
  type ActionRecord,
  type AskedQuestion,
  type CacheStatus,
  type InboxAct,
  type InboxNotification,
  ITEM_KINDS,
  type Item,
  type LinkMine,
  type MineCounts,
  type MineTodo,
  type QuestionAttachment,
  type QuestionRecord,
  type ReminderEntry,
  type TodoDialog,
  type TodoItem,
  type TodoSession,
} from '../../shared/types.ts';

/** The most entries of one list, and of a list inside one, that are read. */
const LIST_READ = 1000;
const INNER_READ = 100;
const TEXT_MAX = 20_000;
const TITLE_MAX = 200;
const LINE_MAX = 500;

type Fields = Record<string, unknown>;

const ID = /^[\w.-]{1,128}$/;
/** Inside this app: one slash, then no address of another place. */
const PATH = /^\/(?![/\\])[\w.~!$&'()*+,;=:@%/?#-]{0,500}$/;
const FILE_KEY = /^[\w.-]+(\/[\w.-]+){0,6}$/;

const fields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;

/** One line of another computer's words. */
const line = (value: unknown, max = LINE_MAX): string | null => plainText(value, max) || null;

/** Its words over several lines. */
export function blockText(value: unknown, max = TEXT_MAX): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .slice(0, max)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[^\P{Cf}\u200d]/gu, '');
  return text.trim() === '' ? null : text;
}

const id = (value: unknown): string | null =>
  typeof value === 'string' && ID.test(value) ? value : null;
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const time = (value: unknown): number | null => {
  const at = num(value);
  return at !== null && at >= 0 ? at : null;
};
const count = (value: unknown): number => Math.floor(time(value) ?? 0);
const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.find((one) => one === value) ?? null;
const path = (value: unknown): string | null =>
  typeof value === 'string' && PATH.test(value) ? value : null;
const fileKey = (value: unknown): string | null =>
  typeof value === 'string' && FILE_KEY.test(value) && !value.includes('..') ? value : null;
const web = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const { protocol, href } = new URL(value);
    return protocol === 'https:' || protocol === 'http:' ? href : null;
  } catch {
    return null;
  }
};

/** A list read entry by entry; those that cannot be read are left out. */
const list = <T>(value: unknown, read: (one: unknown) => T | null, max = LIST_READ): T[] =>
  Array.isArray(value)
    ? value
        .slice(0, max)
        .map(read)
        .filter((one) => one !== null)
    : [];
const inner = <T>(value: unknown, read: (one: unknown) => T | null): T[] =>
  list(value, read, INNER_READ);

// ---------------------------------------------------------------------------------- To do

const AUTHORS = ['owner', 'agent', 'classifier', 'system'] as const;

function readCache(value: unknown): CacheStatus | null {
  const v = fields(value);
  const refreshedAt = time(v?.refreshedAt);
  const expiresAt = time(v?.expiresAt);
  if (!v || refreshedAt === null || expiresAt === null) return null;
  return {
    refreshedAt,
    expiresAt,
    lifetimeMs: count(v.lifetimeMs),
    lifetimeFrom:
      oneOf(['written', 'requested', 'carried', 'compacted'] as const, v.lifetimeFrom) ?? 'default',
    tokens: count(v.tokens),
  };
}

function readSession(value: unknown): TodoSession | null {
  const v = fields(value);
  const session = id(v?.id);
  if (!v || session === null) return null;
  return {
    id: session,
    name: line(v.name, TITLE_MAX),
    givenTitle: line(v.givenTitle, TITLE_MAX),
    summary: line(v.summary, LINE_MAX),
    status: oneOf(['busy', 'waiting', 'idle'] as const, v.status) ?? 'ended',
    project: line(v.project, 120),
    projectId: id(v.projectId),
    ticket: line(v.ticket, 60),
    workItemId: id(v.workItemId),
    hostedId: id(v.hostedId),
    hostedState: oneOf(['running', 'exited', 'sleeping'] as const, v.hostedState),
    liveElsewhere: v.liveElsewhere === true,
    cache: readCache(v.cache),
    answersWaiting: count(v.answersWaiting),
    archived: v.archived === true,
    gone: oneOf(['archived', 'folder'] as const, v.gone),
  };
}

function readItem(value: unknown): Item | null {
  const v = fields(value);
  const kind = oneOf(ITEM_KINDS, v?.kind);
  const itemId = num(v?.id);
  if (!v || kind === null || itemId === null) return null;
  return {
    id: itemId,
    sessionId: id(v.sessionId) ?? '',
    kind,
    title: line(v.title, TITLE_MAX),
    caption: line(v.caption),
    section: line(v.section, TITLE_MAX),
    objectKey: fileKey(v.objectKey),
    posterKey: fileKey(v.posterKey),
    thumbKey: fileKey(v.thumbKey),
    url: web(v.url),
    body: blockText(v.body),
    meta: {},
    size: time(v.size),
    width: time(v.width),
    height: time(v.height),
    createdAt: count(v.createdAt),
    thumbWidth: time(v.thumbWidth),
    thumbHeight: time(v.thumbHeight),
  };
}

function readAttachment(value: unknown): QuestionAttachment | null {
  const v = fields(value);
  if (!v) return null;
  const title = line(v.title, TITLE_MAX);
  if (v.kind === 'item') {
    const itemId = num(v.itemId);
    return itemId === null ? null : { kind: 'item', itemId, title, item: readItem(v.item) };
  }
  if (v.kind === 'mermaid') {
    const source = blockText(v.source);
    return source === null ? null : { kind: 'mermaid', source, title };
  }
  if (v.kind !== 'table') return null;
  const cell = (one: unknown) => line(one, 1000) ?? '';
  return {
    kind: 'table',
    columns: inner(v.columns, cell),
    rows: list(v.rows, (row) => (Array.isArray(row) ? inner(row, cell) : null)),
    title,
  };
}

type Base = Omit<
  ActionRecord,
  'kind' | 'state' | 'actionKind' | 'where' | 'to' | 'draft' | 'why' | 'key'
>;

function readBase(v: Fields): Base | null {
  const record = id(v.id);
  const sessionId = id(v.sessionId);
  const text = blockText(v.text);
  if (record === null || sessionId === null || text === null) return null;
  return {
    id: record,
    sessionId,
    text,
    evidence: inner(v.evidence, num),
    position: num(v.position) ?? 0,
    createdBy: oneOf(AUTHORS, v.createdBy) ?? 'agent',
    updatedBy: oneOf(AUTHORS, v.updatedBy) ?? 'agent',
    createdAt: count(v.createdAt),
    updatedAt: count(v.updatedAt),
    closedAt: time(v.closedAt),
    closedBy: oneOf(AUTHORS, v.closedBy),
  };
}

function readAction(v: Fields): ActionRecord | null {
  const base = readBase(v);
  if (!base) return null;
  return {
    ...base,
    kind: 'action',
    state: oneOf(['open', 'done', 'dropped', 'expired'] as const, v.state) ?? 'open',
    actionKind: oneOf(ACTION_KINDS, v.actionKind) ?? 'manual',
    where: blockText(v.where, 2000),
    to: line(v.to),
    draft: blockText(v.draft),
    why: blockText(v.why, 5000),
    key: line(v.key, TITLE_MAX),
  };
}

function readQuestion(v: Fields): QuestionRecord | null {
  const base = readBase(v);
  if (!base) return null;
  const sent = fields(v.delivery);
  const failed = fields(sent?.failed);
  return {
    ...base,
    kind: 'question',
    state: oneOf(['open', 'answered', 'dropped', 'expired'] as const, v.state) ?? 'open',
    defaultAction: blockText(v.defaultAction, 2000),
    answer: blockText(v.answer),
    options: inner(v.options, (one) => line(one)),
    delivery: sent && {
      via: oneOf(['now', 'next'] as const, sent.via) ?? 'next',
      state: oneOf(['waiting', 'sending', 'sent', 'delivered'] as const, sent.state) ?? 'waiting',
      at: count(sent.at),
      failed: failed && { at: count(failed.at), reason: line(failed.reason) ?? '' },
      wait: oneOf(['held', 'taken'] as const, sent.wait),
    },
    detail: blockText(v.detail),
    choices: inner(v.choices, (one) => {
      const choice = fields(one);
      const label = line(choice?.label);
      if (!choice || label === null) return null;
      return {
        label,
        tip: line(choice.tip),
        detail: blockText(choice.detail),
        attachments: inner(choice.attachments, readAttachment),
      };
    }),
    multiple: v.multiple === true,
    ...(typeof v.freeText === 'boolean' ? { freeText: v.freeText } : {}),
    attachments: inner(v.attachments, readAttachment),
    waitingUntil: time(v.waitingUntil),
  };
}

export function readTodoItem(value: unknown): TodoItem | null {
  const v = fields(value);
  const session = readSession(v?.session);
  const given = fields(v?.record);
  if (!v || !session || !given) return null;
  const record =
    given.kind === 'action'
      ? readAction(given)
      : given.kind === 'question'
        ? readQuestion(given)
        : null;
  if (!record) return null;
  return {
    record,
    ref: line(v.ref, 20) ?? '',
    versions: count(v.versions),
    session,
    expiresAt: time(v.expiresAt),
    purgeAt: time(v.purgeAt),
  };
}

function readAsked(value: unknown): AskedQuestion | null {
  const v = fields(value);
  const question = blockText(v?.question, 2000);
  if (!v || question === null) return null;
  return {
    question,
    header: line(v.header, 120),
    multiSelect: v.multiSelect === true,
    options: inner(v.options, (one) => {
      const option = fields(one);
      const label = line(option?.label);
      return option && label !== null ? { label, description: line(option.description) } : null;
    }),
    answer: blockText(v.answer, 2000),
    notes: blockText(v.notes, 2000),
  };
}

export function readDialog(value: unknown): TodoDialog | null {
  const v = fields(value);
  const session = readSession(v?.session);
  if (!v || !session) return null;
  const given = fields(v.asking);
  const callId = id(given?.callId);
  const asking =
    given && callId !== null
      ? {
          callId,
          at: time(given.at),
          questions: inner(given.questions, readAsked),
          ...(given.more === true ? { more: true } : {}),
        }
      : null;
  return {
    session,
    kind: v.kind === 'question' && asking ? 'question' : v.kind === 'permission' ? v.kind : 'other',
    waitingFor: line(v.waitingFor),
    asking,
    tool: line(v.tool, TITLE_MAX),
    action: blockText(v.action, 2000),
    since: time(v.since),
  };
}

function readReminder(value: unknown): ReminderEntry | null {
  const v = fields(value);
  const entry = id(v?.id);
  const reminderId = id(v?.reminderId);
  const title = line(v?.title, TITLE_MAX);
  const at = time(v?.at);
  if (!v || entry === null || reminderId === null || title === null || at === null) return null;
  const links = fields(v.links);
  const repeat = fields(v.repeat);
  const unit = oneOf(['day', 'week', 'month', 'year'] as const, repeat?.unit);
  return {
    id: entry,
    reminderId,
    kind: v.kind === 'event' ? 'event' : 'reminder',
    title,
    notes: blockText(v.notes, 5000),
    at,
    end: time(v.end),
    allDay: v.allDay === true,
    state:
      oneOf(['upcoming', 'snoozed', 'started', 'done', 'cancelled'] as const, v.state) ?? 'due',
    nextAt: time(v.nextAt),
    snoozedUntil: time(v.snoozedUntil),
    late: oneOf(['asleep', 'down'] as const, v.late),
    firedAt: time(v.firedAt),
    repeat:
      repeat && unit !== null
        ? {
            unit,
            n: Math.max(1, count(repeat.n)),
            ...(Array.isArray(repeat.days) ? { days: inner(repeat.days, num) } : {}),
          }
        : null,
    notifyBeforeMs: time(v.notifyBeforeMs),
    links: {
      sessionId: id(links?.sessionId),
      hostedId: id(links?.hostedId),
      sessionTitle: line(links?.sessionTitle, TITLE_MAX),
      projectId: id(links?.projectId),
      url: web(links?.url),
    },
    createdBy: oneOf(['session', 'helper'] as const, v.createdBy) ?? 'owner',
    createdByTitle: line(v.createdByTitle, TITLE_MAX),
  };
}

// -------------------------------------------------------------------------------- the Inbox

const ABOUT = ['session', 'project', 'setting', 'plugin', 'todo', 'page', 'routine'] as const;
const ACTS = ['run', 'resume', 'accept', 'decline', 'wake', 'carryOn'] as const;

export function readNotification(value: unknown): InboxNotification | null {
  const v = fields(value);
  const notification = id(v?.id);
  const title = line(v?.title, TITLE_MAX);
  if (!v || notification === null || title === null) return null;
  const about = fields(v.about);
  const type = oneOf(ABOUT, about?.type);
  const from = fields(v.fromSession);
  const fromId = id(from?.id);
  return {
    id: notification,
    kind: line(v.kind, 40) ?? 'note',
    title,
    body: blockText(v.body, 5000),
    severity: oneOf(['info', 'notice', 'warning'] as const, v.severity) ?? 'info',
    about:
      about && type !== null
        ? {
            type,
            id: line(about.id, TITLE_MAX) ?? '',
            label: line(about.label, TITLE_MAX) ?? '',
            path: path(about.path),
          }
        : null,
    sessionId: id(v.sessionId),
    from: oneOf(['vitrine', 'outside'] as const, v.from) ?? 'session',
    fromSession:
      fromId === null ? null : { id: fromId, label: line(from?.label, TITLE_MAX) ?? fromId },
    count: Math.max(1, count(v.count)),
    createdAt: count(v.createdAt),
    latestAt: count(v.latestAt),
    readAt: time(v.readAt),
    ...(Array.isArray(v.members)
      ? {
          members: inner(v.members, (one) => {
            const member = fields(one);
            const name = line(member?.title, TITLE_MAX);
            return name === null ? null : { title: name, path: path(member?.path) };
          }),
        }
      : {}),
    ...(Array.isArray(v.acts)
      ? {
          acts: inner(v.acts, (one): InboxAct | null => {
            const given = fields(one);
            const act = oneOf(ACTS, given?.act);
            const target = id(given?.id);
            return act === null || target === null ? null : { act, id: target };
          }),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------------- the whole

const COUNTS: readonly (keyof MineCounts)[] = [
  'needs',
  'asking',
  'questions',
  'actions',
  'reminders',
  'unread',
];

function readTodo(value: unknown): MineTodo | null {
  const v = fields(value);
  if (!v) return null;
  return {
    items: list(v.items, readTodoItem),
    waiting: list(v.waiting, readTodoItem),
    waitingGone: list(v.waitingGone, readTodoItem),
    dialogs: list(v.dialogs, readDialog),
    reminders: list(v.reminders, readReminder),
    expiryDays: count(v.expiryDays),
    retentionDays: count(v.retentionDays),
  };
}

/** What waits there as it came, checked; null when it is none of that. */
export function readMine(value: unknown): LinkMine | null {
  const v = fields(value);
  const computer = fields(v?.computer);
  const given = fields(v?.counts);
  if (!v || !computer || !given || !isComputerId(computer.id)) return null;
  return {
    computer: { id: computer.id, name: line(computer.name, 80) ?? 'Computer' },
    now: count(v.now),
    counts: Object.fromEntries(
      COUNTS.map((key) => [key, count(given[key])]),
    ) as unknown as MineCounts,
    todo: readTodo(v.todo),
    inbox: Array.isArray(v.inbox) ? list(v.inbox, readNotification) : null,
  };
}
