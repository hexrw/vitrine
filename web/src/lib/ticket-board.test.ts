import { describe, expect, test } from 'bun:test';
import type {
  BoardTicket,
  SessionCard,
  TicketBoardColumn,
  TicketBoardResponse,
  TicketBoardSource,
} from '@shared/types';
import { columnWidth, RAIL_WIDTH } from './column';
import type { ColumnMode } from './columns';
import { KEYMAP } from './keymap';
import { parseTicketsSearch } from './route-search';
import {
  arrowWay,
  besideIn,
  boardLeast,
  COLUMN_LEAST,
  cardColumns,
  columnsOf,
  countParts,
  cutWords,
  factNeeded,
  factOf,
  filterTickets,
  headingShown,
  markWords,
  needLine,
  nextReadIn,
  opensElsewhere,
  openTickets,
  problemWords,
  projectFacts,
  READ_EVERY_MS,
  SHOWN,
  shownOf,
  sourceShown,
  stepTicket,
  ticketModes,
  viewShown,
  waitingIn,
  waitsWords,
} from './ticket-board';
import { mainAction, ticketMenu, ticketName } from './ticket-menu';

const worked = (stage: TicketBoardColumn['stage']): TicketBoardColumn => ({
  id: stage === 'gone' ? 'gone' : `worked:${stage}`,
  name: null,
  stage,
});
const own = (name: string, stage: TicketBoardColumn['stage']): TicketBoardColumn => ({
  id: `own:${name}`,
  name,
  stage,
});

const github: TicketBoardSource = {
  source: 'github',
  label: 'example/shop on GitHub',
  columnsFrom: 'worked',
  columns: [worked('todo'), worked('work'), worked('review'), worked('done'), worked('gone')],
  readAt: 1,
  problem: null,
  cut: null,
};
const jira: TicketBoardSource = {
  source: 'jira',
  label: 'SHOP on example.atlassian.net',
  columnsFrom: 'own',
  columns: [own('Selected', 'todo'), own('In Progress', 'work'), own('Done', 'done')],
  readAt: 1,
  problem: null,
  cut: null,
};

/** GitHub read through a GitHub Project: its Status gives the columns. */
const delivery: TicketBoardSource = {
  ...github,
  columnsFrom: 'own',
  columns: [
    { id: 'own:', name: null, stage: 'todo' },
    own('Backlog', 'todo'),
    own('Building', 'work'),
    own('Shipped', 'done'),
  ],
  project: {
    owner: 'example',
    number: 4,
    title: 'Delivery',
    url: 'https://github.com/orgs/example/projects/4',
  },
  elsewhere: 0,
  outside: 0,
  need: null,
};

const ticket = (key: string, over: Partial<BoardTicket> = {}): BoardTicket => ({
  source: 'github',
  ref: `github.com/example/shop${key}`,
  key,
  title: `Ticket ${key}`,
  url: `https://github.com/example/shop/issues/${key.slice(1)}`,
  kind: 'Issue',
  labels: [],
  column: 'worked:todo',
  workItemId: null,
  session: null,
  moreSessions: 0,
  pullRequest: null,
  morePullRequests: 0,
  waits: false,
  marks: [],
  updatedAt: 1,
  ...over,
});

const board = (
  tickets: BoardTicket[],
  sources: TicketBoardSource[] = [github, jira],
): TicketBoardResponse => ({
  project: { id: 'p1', name: 'shop' } as TicketBoardResponse['project'],
  sources,
  tickets,
  counts: { todo: 0, work: 0, review: 0, done: 0, waits: 0 },
  missing: [],
});

describe('the columns of a source', () => {
  test('in the order the source gives, each with its own tickets, GitHub’s and Jira’s apart', () => {
    const all = board([
      ticket('#31'),
      ticket('#12', { column: 'worked:done' }),
      ticket('#30'),
      ticket('SHOP-77', { source: 'jira', ref: 'SHOP-77', column: 'own:In Progress' }),
    ]);
    expect(columnsOf(all, github, '').map((c) => [c.label, c.tickets.map((t) => t.key)])).toEqual([
      ['To do', ['#31', '#30']],
      ['In work', []],
      ['In review', []],
      ['Done', ['#12']],
    ]);
    expect(columnsOf(all, jira, '').map((c) => [c.label, c.tickets.length])).toEqual([
      ['Selected', 0],
      ['In Progress', 1],
      ['Done', 0],
    ]);
  });

  test('“Not on the board any more” shows only while it holds something', () => {
    const gone = board([ticket('#9', { column: 'gone' })]);
    expect(columnsOf(gone, github, '').at(-1)?.label).toBe('Not on the board any more');
    expect(columnsOf(board([]), github, '').some((c) => c.stage === 'gone')).toBe(false);
  });

  test('a ticket in a column the source did not name is shown under that name, never dropped', () => {
    const odd = board([ticket('SHOP-1', { source: 'jira', column: 'own:Blocked' })]);
    expect(columnsOf(odd, jira, '').at(-1)).toMatchObject({ label: 'Blocked', stage: 'todo' });
  });

  test('a GitHub Project’s are its Status, after the tickets that have none', () => {
    const all = board([
      ticket('#31', { column: 'own:' }),
      ticket('#30', { column: 'own:Backlog' }),
    ]);
    expect(columnsOf(all, delivery, '').map((c) => [c.label, c.tickets.length])).toEqual([
      ['No status', 1],
      ['Backlog', 1],
      ['Building', 0],
      ['Shipped', 0],
    ]);
  });
});

describe('which columns are open', () => {
  const modes = (columns: Record<string, number>, opened: string[] = []) =>
    ticketModes(
      columnsOf(
        board(
          Object.entries(columns).flatMap(([stage, n]) =>
            Array.from({ length: n }, (_, i) =>
              ticket(`#${stage.length}${i}`, {
                column: stage === 'gone' ? 'gone' : `worked:${stage}`,
              }),
            ),
          ),
        ),
        github,
        '',
      ),
      opened,
    );

  test('an empty one folds to its heading; Done and the gone start folded until opened', () => {
    const counts = { todo: 2, work: 1, done: 3, gone: 1 };
    expect(modes(counts)).toEqual(['open', 'open', 'empty', 'rail', 'rail']);
    expect(modes(counts, ['worked:done'])).toEqual(['open', 'open', 'empty', 'open', 'rail']);
  });

  test('when only folded ones hold tickets the first of them opens', () => {
    expect(modes({ done: 2, gone: 1 })).toEqual(['empty', 'empty', 'empty', 'open', 'rail']);
  });
});

describe('side by side, the list, or stacked', () => {
  const CARD = 232;
  /** The board in a window: what the rail, the Sessions list and the gutters leave of it. */
  const room = (window: number, list = columnWidth(null, window)) => ({
    window,
    box: window < 768 ? window - 32 : Math.min(window - RAIL_WIDTH - list - 24, 1384),
    card: CARD,
    least: COLUMN_LEAST,
  });
  const open = (n: number): ColumnMode[] => Array.from({ length: n }, () => 'open');

  test('in any window while every open one is a card wide, the rest narrow', () => {
    // Two open, two folded: 2 × 232, 2 × 52, three gaps of 20.
    const modes: ColumnMode[] = ['open', 'open', 'empty', 'rail'];
    const small = { window: 900, card: CARD, least: COLUMN_LEAST };
    expect(besideIn(modes, { ...small, box: 628 })).toBe('fit');
    expect(besideIn(modes, { ...small, box: 627 })).toBeNull();
  });

  test('by the window’s width and how many statuses hold tickets', () => {
    const at = (window: number) => [3, 5, 6, 9].map((n) => besideIn(open(n), room(window)));
    expect(at(393)).toEqual([null, null, null, null]);
    expect(at(720)).toEqual([null, null, null, null]);
    expect(at(1279)).toEqual(['fit', null, null, null]);
    expect(at(1280)).toEqual(['fit', 'scroll', 'scroll', null]);
    expect(at(1440)).toEqual(['fit', 'fit', 'scroll', null]);
    expect(at(1920)).toEqual(['fit', 'fit', 'fit', null]);
  });

  test('five statuses and a folded Done stand whole at 1440, with the Sessions list beside them', () => {
    expect(besideIn([...open(5), 'rail'], room(1440))).toBe('fit');
    // The list dragged as wide as it goes: the same columns, and the board scrolls in itself.
    expect(besideIn([...open(5), 'rail'], room(1440, 416))).toBe('scroll');
  });

  test('a column without tickets, or folded, is none of the six', () => {
    expect(besideIn([...open(6), 'empty', 'empty', 'rail'], room(1440))).toBe('scroll');
    expect(besideIn([...open(7), 'rail'], room(1440))).toBeNull();
  });

  test('larger text makes the least column wider', () => {
    const large = { ...room(1440), card: CARD * 1.25, least: COLUMN_LEAST * 1.25 };
    expect(besideIn(open(5), large)).toBe('scroll');
  });

  test('a board that scrolls is as wide as its least columns, the folded ones and the gaps', () => {
    expect(boardLeast(open(6)) * 16).toBe(6 * 176 + 5 * 20);
    expect(boardLeast([...open(5), 'empty', 'rail']) * 16).toBe(5 * 176 + 2 * 52 + 6 * 20);
  });

  test('with nothing chosen the room decides; a choice stands, and the board stacks', () => {
    expect(viewShown(undefined, 'fit')).toEqual({ view: 'board', beside: 'fit' });
    expect(viewShown(undefined, 'scroll')).toEqual({ view: 'board', beside: 'scroll' });
    expect(viewShown(undefined, null)).toEqual({ view: 'list', beside: null });
    expect(viewShown('board', null)).toEqual({ view: 'board', beside: null });
    expect(viewShown('list', 'fit')).toEqual({ view: 'list', beside: null });
  });

  test('a stacked column’s cards take as many to a row as fit, one at least', () => {
    expect(cardColumns(0, 232, 8)).toBe(1);
    expect(cardColumns(361, 232, 8)).toBe(1);
    expect(cardColumns(472, 232, 8)).toBe(2);
    expect(cardColumns(696, 232, 8)).toBe(2);
  });
});

describe('the filter', () => {
  const list = [
    ticket('#31', { title: 'Receipts as PDF', labels: ['printing'] }),
    ticket('#32', { title: 'Gift wrap', kind: 'Bug' }),
  ];
  test('every word, in the key, the title, a label, the kind; capitals do not matter', () => {
    const keys = (q: string) => filterTickets(list, q).map((t) => t.key);
    expect(keys('  ')).toEqual(['#31', '#32']);
    expect(keys('pdf RECEIPTS')).toEqual(['#31']);
    expect(keys('#32')).toEqual(['#32']);
    expect(keys('print')).toEqual(['#31']);
    expect(keys('bug')).toEqual(['#32']);
    expect(keys('receipts wrap')).toEqual([]);
  });
  test('by the name of the session that works on it', () => {
    const session = { name: 'Fix the cart total', ticket: null } as BoardTicket['session'];
    expect(filterTickets([ticket('#1', { session })], 'cart')).toHaveLength(1);
  });
});

describe('a long column', () => {
  const many = Array.from({ length: 84 }, (_, i) => ticket(`#${i}`));
  test('shows 30, then all of them', () => {
    expect(SHOWN).toBe(30);
    expect(shownOf(many, false)).toHaveLength(30);
    expect(shownOf(many, true)).toHaveLength(84);
  });
});

describe('the lines', () => {
  test('what waits: what the session asks now, else what it left open, else only that it waits', () => {
    const at = (session: Partial<SessionCard> | null, waits = true) =>
      waitsWords({ waits, session: session as SessionCard | null });
    const needs = { kind: 'question', text: 'Keep the old endpoint?' } as SessionCard['needs'];
    // Open questions do not speak over the one on its screen.
    expect(at({ status: 'waiting', needs, openQuestions: 2 })).toBe('Keep the old endpoint?');
    expect(at({ status: 'idle', openQuestions: 1, openActions: 2 })).toBe(
      '1 open question, 2 open action items',
    );
    expect(at({ status: 'busy', openQuestions: 0, systemAsks: 1 })).toBe('1 request to allow');
    expect(at({ status: 'idle' })).toBe('Waits for you');
    expect(at(null)).toBe('Waits for you');
    expect(at({ status: 'waiting', needs }, false)).toBeNull();
  });

  test('a column says how many of its tickets wait', () => {
    expect(waitingIn([ticket('#1'), ticket('#2', { waits: true })])).toBe(1);
    expect(waitingIn([])).toBe(0);
  });

  test('the counts leave out what is nought, and never say how many are done', () => {
    const counts = { todo: 12, work: 3, review: 2, done: 9, waits: 1 };
    expect(countParts(counts)).toEqual({
      stages: '12 to do, 3 in work, 2 in review',
      waits: '1 waits for you',
    });
    expect(countParts({ ...counts, work: 0, waits: 0 })).toEqual({
      stages: '12 to do, 2 in review',
      waits: null,
    });
    expect(countParts({ todo: 0, work: 0, review: 0, done: 4, waits: 2 })).toEqual({
      stages: 'No open ticket',
      waits: '2 wait for you',
    });
  });

  test('a cut answer says how many of how many, when the tracker counts', () => {
    expect(cutWords({ cut: { limit: 300, total: 812 } })).toBe('The newest 300 of 812.');
    expect(cutWords({ cut: { limit: 300, total: null } })).toBe('The newest 300.');
    expect(cutWords({ cut: null })).toBeNull();
  });

  test('a GitHub Project cut short: the first of its own order, not the newest', () => {
    const cut = { limit: 1000, total: 1400 };
    expect(cutWords({ ...delivery, cut })).toBe('The first 1,000 of 1,400.');
  });

  test('a GitHub Project says what is not here: of other repositories, and issues it lacks', () => {
    expect(projectFacts(github)).toEqual([]);
    expect(projectFacts(delivery)).toEqual([]);
    expect(projectFacts({ ...delivery, elsewhere: 14, outside: 3 })).toEqual([
      '14 items of other repositories are not shown',
      '3 open issues are not in the Project',
    ]);
    expect(projectFacts({ ...delivery, elsewhere: 1, outside: 1 })).toEqual([
      '1 item of another repository is not shown',
      '1 open issue is not in the Project',
    ]);
  });

  test('what is missing for a GitHub Project’s columns: one line, with the command where one helps', () => {
    expect(
      needLine({ ...github, need: { kind: 'right', command: 'gh auth refresh -s read:project' } }),
    ).toEqual({
      before: 'The GitHub login cannot read Projects yet. For their columns here, run',
      command: 'gh auth refresh -s read:project',
      after: 'in a terminal, then Refresh. Or set GitHub Project to “Issues only” in',
    });
    expect(needLine({ ...github, need: { kind: 'token' } })).toEqual({
      before:
        'The GitHub token cannot read Projects. For their columns here, give it that right (read:project), then Refresh. Or set GitHub Project to “Issues only” in',
      command: null,
      after: '',
    });
    expect(needLine({ ...github, need: { kind: 'choose', count: 3 } })?.before).toBe(
      '3 GitHub Projects are linked to the repository. To see the columns of one, set it as GitHub Project in',
    );
    expect(needLine(github)).toBeNull();
    expect(needLine(delivery)).toBeNull();
    // A newer server may miss something this page has no words for.
    expect(
      needLine({ need: { kind: 'later' } as unknown as TicketBoardSource['need'] }),
    ).toBeNull();
  });

  test('a card’s marks in words; one this page does not know says nothing', () => {
    expect(markWords(['archived'])).toBe('Archived in the Project');
    expect(markWords(['closed-not-done', 'quiet'])).toBe(
      'Closed, status not done. Quiet for 3 days',
    );
    expect(markWords(['later' as BoardTicket['marks'][number]])).toBe('');
  });

  test('a card’s fact: its first label, else its kind where that says something', () => {
    expect(factOf(ticket('#1', { labels: ['bug', 'web'] }))).toBe('bug');
    expect(factOf(ticket('#1'))).toBeNull();
    expect(factOf(ticket('SHOP-1', { source: 'jira', kind: 'Story' }))).toBe('Story');
    expect(factOf(ticket('#2', { kind: 'Pull request', labels: ['bug'] }))).toBe('Pull request');
    expect(factOf(ticket('Draft', { kind: 'Draft issue' }))).toBe('Not an issue yet');
    expect(factOf(ticket('#3', { source: 'gitlab', kind: 'Incident' }))).toBe('Incident');
  });

  test('a narrow row keeps the fact that says what the ticket is, unless its pull request does', () => {
    const pull = { number: 2, state: 'open' } as NonNullable<BoardTicket['pullRequest']>;
    expect(factNeeded(ticket('Draft', { kind: 'Draft issue' }))).toBe(true);
    expect(factNeeded(ticket('#2', { kind: 'Pull request' }))).toBe(true);
    expect(factNeeded(ticket('#2', { kind: 'Pull request', pullRequest: pull }))).toBe(false);
    expect(factNeeded(ticket('#1', { labels: ['bug'] }))).toBe(false);
  });

  test('a failed source says why in one line, and from when its tickets are', () => {
    const at = { ...jira, problem: 'Jira refused the login.', readAt: 0 };
    expect(problemWords({ ...at, readAt: 60_000 }, 60_000 + 3 * 3_600_000)).toBe(
      'The last reading failed: Jira refused the login. These tickets are from 3 h ago.',
    );
    expect(problemWords({ ...at, problem: 'Jira refused the login', readAt: null }, 5)).toBe(
      'The last reading failed: Jira refused the login.',
    );
    expect(problemWords(jira, 5)).toBeNull();
  });

  test('the page counts the open ones', () => {
    const columns = columnsOf(
      board([
        ticket('#1'),
        ticket('#2', { column: 'worked:done' }),
        ticket('#3', { column: 'gone' }),
      ]),
      github,
      '',
    );
    expect(openTickets(columns)).toBe(1);
  });
});

describe('which source shows', () => {
  test('the address’s while it is read here, else the first; none without one', () => {
    expect(sourceShown([github, jira], 'jira')?.source).toBe('jira');
    expect(sourceShown([github, jira], undefined)?.source).toBe('github');
    expect(sourceShown([github], 'jira')?.source).toBe('github');
    expect(sourceShown([], 'jira')).toBeNull();
  });
  test('the address holds the source, the view and the filter, and nothing it does not know', () => {
    expect(parseTicketsSearch({ source: 'jira', view: 'list', q: 'cart' })).toEqual({
      source: 'jira',
      view: 'list',
      q: 'cart',
    });
    // `?q=12`: the router reads a number.
    expect(parseTicketsSearch({ source: 'linear', view: 'columns', q: 12 })).toEqual({ q: '12' });
    expect(parseTicketsSearch({ q: '  ' })).toEqual({});
    expect(parseTicketsSearch({ source: 'gitlab' })).toEqual({ source: 'gitlab' });
  });
});

describe('the arrows', () => {
  const columns = [
    { id: 'a', keys: ['a1', 'a2', 'a3'] },
    { id: 'b', keys: [] },
    { id: 'c', keys: ['c1', 'c2'] },
  ];
  const side = { side: true, cols: 1 };
  test('side by side: up and down the column, across to the next one that holds something', () => {
    expect(stepTicket(columns, null, 'down', side)).toBe('a1');
    expect(stepTicket(columns, 'a1', 'down', side)).toBe('a2');
    expect(stepTicket(columns, 'a3', 'down', side)).toBeNull();
    expect(stepTicket(columns, 'a3', 'right', side)).toBe('c2');
    expect(stepTicket(columns, 'c1', 'left', side)).toBe('a1');
    expect(stepTicket(columns, 'c1', 'right', side)).toBeNull();
  });
  test('one under another: on into the next group, past an empty one', () => {
    const list = { side: false, cols: 1 };
    expect(stepTicket(columns, 'a3', 'down', list)).toBe('c1');
    expect(stepTicket(columns, 'c1', 'up', list)).toBe('a3');
    expect(stepTicket(columns, 'a1', 'up', list)).toBeNull();
    expect(stepTicket(columns, 'a1', 'right', list)).toBeNull();
  });
  test('stacked cards, two to a row', () => {
    const two = { side: false, cols: 2 };
    expect(stepTicket(columns, 'a1', 'right', two)).toBe('a2');
    expect(stepTicket(columns, 'a1', 'down', two)).toBe('a3');
    expect(stepTicket(columns, 'a3', 'down', two)).toBe('c1');
  });
  test('a ticket that is gone starts anew; the keys name the ways', () => {
    expect(stepTicket(columns, 'x', 'down', side)).toBe('a1');
    expect(stepTicket([], null, 'down', side)).toBeNull();
    const keys = KEYMAP.tickets.find((b) => b.id === 'tickets.move')?.keys ?? [];
    expect(keys.map(arrowWay)).toEqual(['left', 'right', 'up', 'down']);
  });
});

describe('when to read', () => {
  test('at once the first time, then two minutes after the last', () => {
    expect(READ_EVERY_MS).toBe(120_000);
    expect(nextReadIn(null, 5_000)).toBe(0);
    expect(nextReadIn(5_000, 5_000)).toBe(120_000);
    expect(nextReadIn(5_000, 65_000)).toBe(60_000);
    expect(nextReadIn(5_000, 999_000)).toBe(0);
  });
  test('never again once the server refused it here', () => {
    expect(nextReadIn(5_000, 999_000, true)).toBeNull();
    expect(nextReadIn(null, 5_000, true)).toBeNull();
  });
});

describe('where the board does not open (a paired device, a linked computer)', () => {
  test('only the server’s 403 says so; any other failure may pass', () => {
    expect(opensElsewhere(403)).toBe(true);
    for (const status of [undefined, 0, 401, 404, 409, 500, 503])
      expect(opensElsewhere(status)).toBe(false);
  });
  test('the project’s page keeps its heading alone, with no way to a board it would refuse', () => {
    expect(headingShown({ sources: [github] }, undefined)).toBe('board');
    expect(headingShown({ sources: [] }, undefined)).toBe('sources');
    expect(headingShown(undefined, undefined)).toBe('plain');
    expect(headingShown(undefined, 403)).toBe('plain');
    // Refused after it was shown: what was kept of it leads nowhere any more.
    expect(headingShown({ sources: [github] }, 403)).toBe('plain');
  });
});

describe('a ticket’s menu', () => {
  const session = { id: 's1' } as BoardTicket['session'];
  test('one only the tracker knows opens there, by Enter', () => {
    const menu = ticketMenu(ticket('#31'));
    expect(menu.map((e) => [e.id, e.label])).toEqual([
      ['tracker', 'Open in GitHub'],
      ['start', 'Start'],
      ['copyKey', 'Copy the ticket key'],
    ]);
    expect(menu[0]?.keys).toEqual(['Enter']);
  });
  test('one Vitrine has a page for opens here, its session and its tracker beside it', () => {
    const menu = ticketMenu(ticket('SHOP-7', { source: 'jira', workItemId: 'w1', session }));
    expect(menu.map((e) => [e.id, e.label])).toEqual([
      ['open', 'Open the ticket'],
      ['openSession', 'Open session'],
      ['tracker', 'Open in Jira'],
      ['start', 'Start'],
      ['copyKey', 'Copy the ticket key'],
    ]);
    expect(menu[0]?.shortcut).toBe('tickets.open');
  });
  test('an address that is none is not offered', () => {
    expect(ticketMenu(ticket('#31', { url: 'javascript:alert(1)' })).map((e) => e.id)).toEqual([
      'open',
      'start',
      'copyKey',
    ]);
  });
  test('a draft of a GitHub Project has no number: it opens there, and nothing starts from it', () => {
    const draft = ticket('Draft', {
      kind: 'Draft issue',
      title: 'Ask for the new logo',
      url: 'https://github.com/orgs/example/projects/4',
    });
    expect(ticketMenu(draft).map((e) => [e.id, e.label])).toEqual([['tracker', 'Open in GitHub']]);
    expect(mainAction(draft)).toBeNull();
    expect(ticketName(draft)).toBe('Ask for the new logo');
    expect(ticketName(ticket('#31'))).toBe('#31');
    expect(mainAction(ticket('#31'))).toBe('start');
  });
  test('GitLab’s open at GitLab', () => {
    expect(ticketMenu(ticket('#31', { source: 'gitlab' }))[0]?.label).toBe('Open in GitLab');
  });
});
