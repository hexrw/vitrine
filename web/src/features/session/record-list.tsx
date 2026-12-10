import type { Item, WorkRecord } from '@shared/types';
import { DraftBlock } from '@/components/draft-block';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { ASKED, HUMAN_ACTION, UNASKED } from '@/lib/glossary';
import { ACTION_KIND, AUTHOR_LABEL } from '@/lib/glossary-todo';
import { KIND_LABEL } from '@/lib/kinds';
import { cn } from '@/lib/utils';
import { useExhibitContext } from './exhibit-context';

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
        'inline-flex h-5 shrink-0 items-center rounded-full px-2 font-medium text-[0.6875rem] capitalize',
        TONE_CLASS[toneOf(record)],
      )}
    >
      {record.state}
    </span>
  );
}

/** The record's own fields, in a sentence or two each. */
function Details({ record }: { record: WorkRecord }) {
  const line = (label: string, text: string | null | undefined) =>
    text ? (
      <p>
        <span className="text-muted-foreground">{label} </span>
        {text}
      </p>
    ) : null;
  switch (record.kind) {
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
          {HUMAN_ACTION[record.category] ?? record.category}, {record.asked ? ASKED : UNASKED}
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
 */
export function RecordList({
  records,
  items,
}: {
  records: readonly WorkRecord[];
  items: ReadonlyMap<number, Item>;
}) {
  const now = useNow();
  return (
    <ol className="grid max-w-[80ch] gap-3">
      {records.map((record) => (
        <li
          key={record.id}
          data-record={record.id}
          tabIndex={-1}
          className="grid scroll-mt-24 gap-1.5 rounded-xl bg-muted/50 px-4 py-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-white/[0.03]"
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
          </div>
          <div className="grid gap-1 pl-0.5 leading-5">
            <Details record={record} />
          </div>
          <Evidence ids={record.evidence} items={items} />
          <p className="text-muted-foreground text-xs">
            {AUTHOR_LABEL[record.updatedBy] ?? AUTHOR_LABEL.classifier},{' '}
            {ago(record.updatedAt, now)}
          </p>
        </li>
      ))}
    </ol>
  );
}
