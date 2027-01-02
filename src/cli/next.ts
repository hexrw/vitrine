// `vitrine next`: what a long-living session has left to do (docs/long-living.md, "Next"). The session
// keeps the list itself; its owner reads and changes it on its page, or here outside a session. The
// server's clock has the session go on while a step is left that waits for nothing.
import { type Db, open } from '../core/db.ts';
import { wordOf } from '../core/long/keep-store.ts';
import { isLong, LongError, type MemoryRow, memoryOf } from '../core/long/memory.ts';
import { provenBy } from '../core/long/proof.ts';
import {
  addItem,
  closedItems,
  closeItem,
  findItem,
  holdItem,
  moveItem,
  openItems,
  type QueueRow,
  startItem,
} from '../core/long/queue.ts';
import { longLine } from '../shared/long-words.ts';
import type { LongItem } from '../shared/types.ts';
import { parseWhen } from '../shared/when.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession, sessionId } from './common.ts';

const ACTS = ['list', 'add', 'start', 'done', 'drop', 'wait', 'move'] as const;

function refusing<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof LongError) die(`next: ${error.message}`);
    throw error;
  }
}

const clock = (at: number) =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** A step on one line: `n4 Fix the total (waits for q3)`. */
export function stepLine(item: LongItem): string {
  const holds = [
    item.state === 'doing' ? 'started' : null,
    item.waits && (item.held === 'owner' || item.held === 'team')
      ? `waits for ${item.waits}`
      : null,
    item.until !== null && item.held === 'time' ? `not before ${clock(item.until)}` : null,
    item.state === 'done' ? `done${item.proof ? `, ${item.proof}` : ''}` : null,
    item.state === 'dropped' ? `dropped${item.why ? `: ${item.why}` : ''}` : null,
    item.by === 'owner' ? 'from the owner' : null,
  ].filter(Boolean);
  return `${item.ref} ${item.text}${holds.length > 0 ? ` (${holds.join(', ')})` : ''}`;
}

function until(input: Input, now: number): number | null {
  const text = input.str('until');
  if (text === undefined) return null;
  const parsed = parseWhen(text, now);
  if ('error' in parsed) die(`next: --until: ${parsed.error}`);
  return parsed.at;
}

function list(db: Db, memory: MemoryRow, input: Input): void {
  const left = openItems(db, memory);
  const closed = input.flag('all') ? closedItems(db, memory) : [];
  if (input.flag('json')) {
    console.log(JSON.stringify({ next: left, closed }, null, 2));
    return;
  }
  for (const item of [...left, ...closed]) console.log(stepLine(item));
  if (left.length === 0) {
    console.log(
      'Nothing is left. Add what comes next, so that you go on with it: vitrine next add "<step>"',
    );
  }
  if (!insideSession()) console.log(`\n${longLine(wordOf(memory), memory.stoppedWhy)}`);
}

async function next(input: Input): Promise<void> {
  const act = input.str('act') ?? 'list';
  if (!(ACTS as readonly string[]).includes(act)) die(`next: ${ACTS.join(', ')}`);
  const sid = sessionId(input);
  const db = open();
  const memory = memoryOf(db, sid);
  if (!memory || !isLong(memory)) {
    die(
      'next: this is not a long-living session, so nothing has it go on by itself. Its owner makes it one in ' +
        'its menu, on its page, or with vitrine session mode long outside a session',
      1,
    );
  }
  if (act === 'list') return list(db, memory, input);
  const now = Date.now();
  const given = input.str('a')?.trim();
  if (act === 'add') {
    if (!given) die('next add: the step in one line');
    const item = refusing(() =>
      addItem(
        db,
        memory,
        {
          text: given,
          top: input.flag('top'),
          waits: input.str('waits') ?? null,
          until: until(input, now),
        },
        insideSession() ? 'session' : 'owner',
        now,
      ),
    );
    console.log(`Added ${stepLine(item)}`);
    return;
  }
  if (!given) die(`next ${act}: which step? (n4)`);
  const row: QueueRow = refusing(() => findItem(db, memory, given));
  const ref = `n${row.n}`;
  switch (act) {
    case 'start':
      refusing(() => startItem(db, row, now));
      console.log(`Started ${ref}.`);
      break;
    case 'done': {
      const ref$ = input.str('proof');
      const checked = ref$ ? await provenBy(db, sid, ref$, process.cwd()) : null;
      if (checked && 'wrong' in checked) die(`next done: --proof: ${checked.wrong}`);
      refusing(() => closeItem(db, row, { state: 'done', proof: checked?.proof ?? null }, now));
      console.log(
        checked
          ? `Done: ${ref}.`
          : `Done: ${ref}, with nothing that shows it. --proof <v3, a commit or a pull request> does.`,
      );
      break;
    }
    case 'drop': {
      const why = input.str('why')?.trim();
      if (!why) die('next drop: --why, in one line');
      refusing(() => closeItem(db, row, { state: 'dropped', why: why.slice(0, 240) }, now));
      console.log(`Dropped ${ref}.`);
      break;
    }
    case 'wait': {
      const [waits, at] = [input.str('waits') ?? null, until(input, now)];
      refusing(() => holdItem(db, memory, row, { waits, until: at }, now));
      console.log(
        waits || at
          ? `${ref} waits${waits ? ` for ${waits}` : ''}${at ? ` until ${clock(at)}` : ''}; the others go on.`
          : `${ref} waits for nothing any more.`,
      );
      break;
    }
    case 'move':
      refusing(() => moveItem(db, row, Number(input.str('b')), now));
      console.log(
        openItems(db, memory, now)
          .map((i) => i.ref)
          .join(', '),
      );
      break;
  }
  const [first] = openItems(db, memory, now).filter((i) => i.held === null);
  if (act !== 'move')
    console.log(first ? `Next: ${stepLine(first)}` : 'Nothing is left to go on with.');
}

export const NEXT: CommandSpec[] = [
  {
    name: 'next',
    group: 'sessions',
    summary: 'What a long-living session has left to do, in order; add, close and order its steps',
    details: [
      'While a step is left that waits for nothing, Vitrine has the session go on by itself once its turn has ended ' +
        'and nobody is there: after 2 minutes, at most once in 10. Without steps it asks once about an open ' +
        'criterion, then waits.',
      'add writes a step, --top before the others. wait holds one until a question or action item of the session is ' +
        'settled (--waits q3), a teammate said its task is done (--waits team:1a2b3c4d, its id in vitrine team) or a ' +
        'time (--until "tomorrow 9:00"); without any it waits for nothing any more. ' +
        'The others go on meanwhile. start marks the one at hand; done closes it, --proof names what shows it (a ' +
        'record, a commit, a pull request); drop closes it unread, --why says why; move puts it at a place, from 1.',
    ],
    session: true,
    args: [
      { name: 'act', count: '?', help: `${ACTS.join(', ')} (without one: list)` },
      { name: 'a', count: '?', help: 'the step in one line (add), or which one: n4' },
      { name: 'b', count: '?', help: 'with move: its place, from 1' },
    ],
    options: [
      { name: 'top', type: 'boolean', help: 'with add: before all others' },
      {
        name: 'waits',
        type: 'string',
        metavar: 'REF',
        help: 'with add and wait: the question, action item or teammate’s task it waits for (q3, a2, team:1a2b3c4d)',
      },
      {
        name: 'until',
        type: 'string',
        metavar: 'WHEN',
        help: 'with add and wait: not before this time',
      },
      {
        name: 'proof',
        type: 'string',
        metavar: 'REF',
        help: 'with done: what shows it (v3, a commit, a pull request’s address)',
      },
      { name: 'why', type: 'string', metavar: 'TEXT', help: 'with drop: why' },
      { name: 'all', type: 'boolean', help: 'with list: the last ones closed too' },
      { name: 'json', type: 'boolean', help: 'with list: as JSON' },
    ],
    examples: [
      'vitrine next',
      'vitrine next add "Fix the checkout total" --top',
      'vitrine next add "Ship the new rates" --waits q3',
      'vitrine next done n4 --proof v7',
      'vitrine next wait n5 --until "tomorrow 9:00"',
      'vitrine next move n6 1',
    ],
    run: next,
  },
];
