import { criterionProof, decisionGroups } from '@shared/record-view';
import type { CriterionRecord, Item, WorkRecord } from '@shared/types';
import { Check, RotateCcw } from 'lucide-react';
import { DraftBlock } from '@/components/draft-block';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { viewer } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { ASKED, UNASKED } from '@/lib/glossary';
import {
  CHECK_LABEL,
  DECISION_GROUP,
  DONE_WHEN,
  MET_BY,
  MET_WITHOUT_CHECK,
} from '@/lib/glossary-checks';
import { ROW_MENU } from '@/lib/glossary-menus';
import { ACTION_KIND, AUTHOR_LABEL, MARK_ANSWERED, MARK_DONE, REOPEN } from '@/lib/glossary-todo';
import { KIND_LABEL } from '@/lib/kinds';
import { menuIn } from '@/lib/modes';
import { humanActionWords } from '@/lib/owners-word';
import { todoMenu, todoViewOf } from '@/lib/todo-menu';
import { cn } from '@/lib/utils';
import { labelOf } from '@/lib/verified';
import { TODO_ICONS } from '../todo/todo-row';
import type { TodoRunItem } from '../todo/todo-run';
import { useExhibitContext } from './exhibit-context';
import type { SessionTodo } from './session-todo';

/** How a state reads: done well, done badly, waiting on the owner, or neutral. */
export type Tone = 'good' | 'bad' | 'ask' | 'plain';

const TONE: Record<string, Tone> = {
  met: 'good',
  passed: 'good',
  answered: 'good',
  captured: 'good',
  undone: 'good',
  done: 'good',
  retracted: 'plain',
  failed: 'bad',
  blocked: 'bad',
  reversed: 'bad',
  partial: 'ask',
};

export const TONE_CLASS: Record<Tone, string> = {
  good: 'bg-busy/15 text-[#1c6b33] dark:text-[#7ee2a0]',
  bad: 'bg-destructive/12 text-destructive',
  ask: 'bg-waiting-wash text-waiting-ink',
  plain: 'bg-fill text-muted-foreground',
};

const METHOD: Record<string, string> = {
  browser: 'in a browser',
  screen: 'on a screen',
  test: 'by a test',
  command: 'by running a command',
  code: 'by reading the code',
  other: 'another way',
};

function toneOf(record: WorkRecord): Tone {
  // An open question or action item, or a change still in place, waits on the owner.
  if (
    record.state === 'open' &&
    (record.kind === 'question' || record.kind === 'untracked' || record.kind === 'action')
  )
    return 'ask';
  return TONE[record.state] ?? 'plain';
}

function StateChip({ record }: { record: WorkRecord }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full px-2 font-medium text-xs capitalize',
        TONE_CLASS[toneOf(record)],
      )}
    >
      {record.state}
    </span>
  );
}

/** The session's records together, for what one of them says about another. */
export interface RecordContext {
  records: readonly WorkRecord[];
  /** Whether a check could name its criteria when the session ran (SessionWork.checksLinked). */
  checksLinked: boolean;
}

/** What will show a criterion met, and what did: its check (a link to it) or the owner's word. */
function CriterionDetails({ record, all }: { record: CriterionRecord; all: RecordContext }) {
  const proof = criterionProof(record, all.records);
  return (
    <>
      {record.doneWhen && (
        <p className="break-words">
          <span className="text-muted-foreground">{DONE_WHEN}: </span>
          {record.doneWhen}
        </p>
      )}
      {proof?.by === 'check' && (
        <p className="break-words">
          <span className="text-muted-foreground">{MET_BY}: </span>
          <a href={`#record-${proof.check.id}`} className="no-underline hover:underline">
            {proof.check.text}
          </a>
          <span className="text-muted-foreground"> ({CHECK_LABEL[labelOf(proof.check)]})</span>
        </p>
      )}
      {proof?.by === 'owner' && (
        <p className="break-words">
          <span className="text-muted-foreground">{humanActionWords(proof.record)}: </span>
          {proof.record.text}
        </p>
      )}
      {(proof?.by === 'reason' || (proof?.by === 'none' && all.checksLinked)) && (
        <p className="break-words text-muted-foreground">
          {MET_WITHOUT_CHECK}
          {proof.by === 'reason' && `: ${proof.why}`}
        </p>
      )}
    </>
  );
}

/** The record's own fields, in a sentence or two each. */
function Details({ record, all }: { record: WorkRecord; all: RecordContext }) {
  const line = (label: string, text: string | null | undefined) =>
    text ? (
      <p>
        <span className="text-muted-foreground">{label} </span>
        {text}
      </p>
    ) : null;
  switch (record.kind) {
    case 'criterion':
      return <CriterionDetails record={record} all={all} />;
    case 'decision':
      return (
        <>
          {line('Why:', record.why)}
          {record.rejected.length > 0 && (
            <ul className="grid gap-0.5">
              {record.rejected.map((r) => (
                <li key={r.option}>
                  <span className="text-muted-foreground">Not </span>
                  {r.option}
                  {r.why && <span className="text-muted-foreground">: {r.why}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      );
    case 'verification':
      return (
        <>
          <p className="text-muted-foreground">Checked {METHOD[record.method] ?? record.method}</p>
          {line('Seen:', record.notes)}
        </>
      );
    case 'untracked':
      return (
        <>
          {line(`Where (${record.target}):`, record.where)}
          {line('To undo:', record.undo)}
        </>
      );
    case 'question':
      return (
        <>
          {line('Answer:', record.answer)}
          {line('If nobody answers:', record.defaultAction)}
        </>
      );
    case 'human':
      return (
        <p className="text-muted-foreground">
          {humanActionWords(record)}, {record.asked ? ASKED : UNASKED}
        </p>
      );
    case 'action':
      return (
        <>
          <p className="text-muted-foreground">
            {ACTION_KIND[record.actionKind] ?? record.actionKind}
            {record.to && `, to ${record.to}`}
          </p>
          {line('Where:', record.where)}
          {line('Why:', record.why)}
          {record.draft && <DraftBlock text={record.draft} className="mt-1" />}
        </>
      );
    default:
      return null;
  }
}

/** The items that prove a record, as small links that open them. */
export function Evidence({
  ids,
  items,
}: {
  ids: readonly number[];
  items: ReadonlyMap<number, Item>;
}) {
  const { openItem } = useExhibitContext();
  const found = ids.flatMap((id) => {
    const item = items.get(id);
    return item ? [item] : [];
  });
  if (found.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Evidence">
      {found.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => openItem(item.id)}
            className="press inline-flex max-w-64 items-center gap-1 rounded-full bg-fill px-2.5 py-0.5 text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="text-muted-foreground">{KIND_LABEL[item.kind]}</span>
            <span className="truncate">{item.title ?? `#${item.id}`}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A row of work records, readable when opened: each with its state, what it
 * says, its own details, who wrote it and when, and links to its evidence.
 * With `todo`, an action item or question also has To do's controls: Mark done
 * (Mark answered) or Reopen, and its menu (a right-click, the menu key,
 * Shift+F10, a long press or its "more" button), run as To do runs them.
 */
export function RecordList({
  records,
  all,
  items,
  todo = null,
}: {
  records: readonly WorkRecord[];
  all: RecordContext;
  items: ReadonlyMap<number, Item>;
  todo?: SessionTodo | null;
}) {
  const now = useNow();
  const menu = useRowMenu<TodoRunItem>((a, b) => a.record.id === b.record.id);
  const modes = useMode();
  // An open item as To do lists it, which says how its session can be answered.
  const owned = (record: WorkRecord): TodoRunItem | null =>
    todo && (record.kind === 'action' || record.kind === 'question')
      ? (todo.items.find((i) => i.record.id === record.id) ?? {
          record,
          session: { id: todo.sessionId, hostedId: todo.hostedId ?? null },
        })
      : null;
  const entries = (item: TodoRunItem) =>
    menuIn(
      todoMenu(item, {
        view: todoViewOf(item.record),
        selected: false,
        history: null,
        busy: todo?.busy === item.record.id,
        place: 'session',
        viewer: viewer(),
      }),
      'todo',
      modes.ctx,
    );
  return (
    <>
      <ol className="grid max-w-[80ch] gap-3">
        {records.map((record) => {
          const item = owned(record);
          return (
            <li
              key={record.id}
              data-record={record.id}
              tabIndex={-1}
              className="grid scroll-mt-24 gap-1.5 rounded-xl bg-muted/50 px-4 py-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-white/[0.03]"
              {...(item ? menu.triggers(item) : {})}
            >
              <div className="flex items-start gap-2.5">
                <StateChip record={record} />
                <p
                  className={cn(
                    'min-w-0 flex-1 break-words font-medium leading-5',
                    record.kind === 'goal' && 'text-[0.9375rem]',
                  )}
                >
                  {record.kind === 'criterion' && <span className="sr-only">Criterion: </span>}
                  {record.text}
                </p>
                {item && todo && (
                  <span className="-my-1 flex shrink-0 items-center gap-1">
                    {item.record.state === 'open' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={todo.busy === record.id}
                        onClick={() => todo.run(item, 'close')}
                      >
                        <Check aria-hidden="true" />
                        {item.record.kind === 'question' ? MARK_ANSWERED : MARK_DONE}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={todo.busy === record.id}
                        onClick={() => todo.run(item, 'reopen')}
                      >
                        <RotateCcw aria-hidden="true" />
                        {REOPEN}
                      </Button>
                    )}
                    <MoreButton
                      name={record.text}
                      expanded={menu.isOpenFor(item)}
                      onOpen={(button) => menu.openAt(item, button, 'button')}
                      className="pointer-coarse:size-11"
                    />
                  </span>
                )}
              </div>
              <div className="grid gap-1 pl-0.5 leading-5">
                <Details record={record} all={all} />
              </div>
              <Evidence ids={record.evidence} items={items} />
              <p className="text-muted-foreground text-xs">
                {AUTHOR_LABEL[record.updatedBy] ?? AUTHOR_LABEL.classifier},{' '}
                {ago(record.updatedAt, now)}
              </p>
            </li>
          );
        })}
      </ol>
      {/* Beside the list, not in it: the menu's own clicks and keys are not the row's. */}
      {todo && (
        <RowMenu menu={menu} label={(item) => ROW_MENU.menuFor(item.record.text)}>
          {(item) => (
            <MenuEntries
              entries={entries(item)}
              run={(id, arg) => todo.run(item, id, arg)}
              icons={TODO_ICONS}
            />
          )}
        </RowMenu>
      )}
    </>
  );
}

/**
 * The session's decisions: the facts it checked first, then what it chose, then what it saw and
 * left out, each group under a small heading. A session with choices only has no heading: the
 * row's name says what they are.
 */
export function DecisionList({
  records,
  all,
  items,
}: {
  records: readonly WorkRecord[];
  all: RecordContext;
  items: ReadonlyMap<number, Item>;
}) {
  const groups = decisionGroups(records);
  if (groups.every((g) => g.group === 'decisions')) {
    return <RecordList records={records} all={all} items={items} />;
  }
  return (
    <div className="grid gap-5">
      {groups.map((g) => (
        <section key={g.group} aria-label={DECISION_GROUP[g.group]}>
          <h4 className="mb-2 font-medium text-muted-foreground text-sm">
            {DECISION_GROUP[g.group]}
          </h4>
          <RecordList records={g.records} all={all} items={items} />
        </section>
      ))}
    </div>
  );
}
