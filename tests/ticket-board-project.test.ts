// A GitHub Project as a project's tickets board (docs/tickets-board.md; src/core/providers/
// github-project.ts): which Project is read, its columns, order and items, what is said when the
// login may not read Projects, and where a ticket went that was archived. The answers are those of
// tests/fixtures/tickets; nothing reaches the network.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { HOST } from '../src/core/paths.ts';
import type { Credentials } from '../src/core/providers/credentials.ts';
import { projectChoice } from '../src/core/providers/github-project.ts';
import type { FetchLike } from '../src/core/providers/http.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession, setSession } from '../src/core/store.ts';
import { AUTOMATIC, parseSources, saveSources } from '../src/core/ticket-sources.ts';
import { ticketBoard } from '../src/core/tickets/board.ts';
import { TicketReader } from '../src/core/tickets/read.ts';
import { upsertPullRequest } from '../src/core/work.ts';
import type {
  CredentialSource,
  TicketBoardResponse,
  TicketSourceSettings,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-ticket-project-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const SHOP = '0190a000-0000-7000-8000-000000000001';
const FOLDER = '/srv/work/shop';
const THEN = Date.parse('2026-12-20T12:00:00Z');
const MINUTE = 60_000;
const ROADMAP = {
  owner: 'example',
  number: 4,
  title: 'Shop roadmap',
  url: 'https://github.com/orgs/example/projects/4',
};

type Json = Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: recorded answers, changed here and there by a test
const recorded = (name: string): any =>
  JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/tickets', `${name}.json`), 'utf8'));

interface Asked {
  query: string;
  variables: Json;
}
type Kind = 'linked' | 'items' | 'went' | 'open' | 'closed';
const kindOf = (query: string): Kind =>
  query.includes('projectsV2(')
    ? 'linked'
    : query.includes('projectV2(number')
      ? 'items'
      : query.includes('issueOrPullRequest') || query.includes('nodes(ids')
        ? 'went'
        : query.includes('states: CLOSED')
          ? 'closed'
          : 'open';

/** What GitHub answers to each question now, page by page. */
let answers: Record<Kind, unknown[]>;
let asked: { kind: Kind; body: Asked }[];
let now = THEN;
let source: CredentialSource = 'gh';
let forgotten: string[];

const githubFetch: FetchLike = async (_url, init) => {
  const body = JSON.parse(String(init.body)) as Asked;
  const kind = kindOf(body.query);
  const page = asked.filter((a) => a.kind === kind).length;
  asked.push({ kind, body });
  const answer = answers[kind][page];
  return new Response(JSON.stringify(answer ?? { message: `no page ${page} of ${kind}` }), {
    status: answer === undefined ? 500 : 200,
  });
};
const credentials: Credentials = {
  github: () => ({ token: 'ghp_recordedTOKEN0123456789abcdefABCD', source }),
  gitlab: () => null,
  jira: () => null,
  forgetGithub: (host) => void forgotten.push(host),
};
const reader = new TicketReader({ credentials, githubFetch, jiraSites: () => [], now: () => now });

const choose = (githubProject: string | null) =>
  saveSources(db, SHOP, { ...AUTOMATIC, githubProject });
const planNow = () => {
  const plan = reader.plan(db, SHOP);
  if (!plan) throw new Error('no such project');
  return plan;
};
async function read(later = 2 * MINUTE): Promise<boolean> {
  now += later;
  asked = [];
  return reader.read(db, SHOP, planNow());
}
function shown(): TicketBoardResponse {
  const answer = ticketBoard(db, SHOP, planNow(), now);
  if (!answer) throw new Error('no such project');
  return answer;
}
const github = () => {
  const [found] = shown().sources;
  if (!found) throw new Error('GitHub is not read');
  return found;
};
const ticket = (title: string) => {
  const found = shown().tickets.find((x) => x.title === title);
  if (!found) throw new Error(`no ticket ${title}`);
  return found;
};
/** The keys of each column, in the columns' order, the empty ones too. */
const columns = () => {
  const { tickets } = shown();
  return github().columns.map((c) => [
    c.name ?? c.stage,
    tickets.filter((x) => x.column === c.id).map((x) => x.key),
  ]);
};
const items = (page: number): Json[] =>
  (
    answers.items[page] as Json & { data: Json } as never as {
      data: { repositoryOwner: { projectV2: { items: { nodes: Json[] } } } };
    }
  ).data.repositoryOwner.projectV2.items.nodes;
/** The Project without one of its items. */
function takeAway(number: number): void {
  for (const page of [0, 1]) {
    const nodes = items(page);
    const at = nodes.findIndex((n) => (n.content as Json | null)?.number === number);
    if (at >= 0) nodes.splice(at, 1);
  }
  for (const answer of answers.items as never as {
    data: { repositoryOwner: { projectV2: { items: { totalCount: number } } } };
  }[]) {
    answer.data.repositoryOwner.projectV2.items.totalCount--;
  }
}
const went = (repository: Json, nodes: Json[] = []) => ({
  data: { repository: { id: 'R_recorded', ...repository }, nodes },
});
const inProject = (isArchived: boolean) => ({
  nodes: [
    { isArchived: false, project: { id: 'PVT_another' } },
    { isArchived, project: { id: 'PVT_recorded04' } },
  ],
});

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM board_tickets; DELETE FROM board_reads; DELETE FROM sessions;
     DELETE FROM work_items; DELETE FROM pull_requests; DELETE FROM project_ticket_sources;
     DELETE FROM projects;`,
  );
  db.insert(t.projects)
    .values({
      id: SHOP,
      name: 'shop',
      forge: 'github',
      forgeHost: 'github.com',
      repoPath: 'example/shop',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  db.insert(t.projectRoots)
    .values({ host: HOST, path: FOLDER, projectId: SHOP, worktree: false, createdAt: 1 })
    .run();
  answers = {
    linked: [recorded('github-linked')],
    items: [recorded('github-project-1'), recorded('github-project-2')],
    went: [],
    open: [recorded('github-open-1'), recorded('github-open-2')],
    closed: [recorded('github-closed')],
  };
  asked = [];
  forgotten = [];
  now = THEN;
  source = 'gh';
});

describe('the columns of a Project', () => {
  test('are its Status options in their order, each with its tickets in the Project’s order', async () => {
    expect(await read()).toBe(true);
    expect(columns()).toEqual([
      ['todo', ['#9']],
      ['Backlog', ['Draft']],
      ['Ready', []],
      ['In progress', ['#12', '#7']],
      ['In review', ['#15', '#34']],
      ['Done', ['#11']],
    ]);
    expect(github().columns.map((c) => c.stage)).toEqual([
      'todo',
      'todo',
      'todo',
      'work',
      'review',
      'done',
    ]);
    expect(github()).toMatchObject({
      columnsFrom: 'own',
      project: ROADMAP,
      problem: null,
      need: null,
      cut: null,
      // One of another repository, and one this login may not see.
      elsewhere: 2,
      // Six are open in the repository, three of them are in the Project.
      outside: 3,
    });
    expect(shown().counts).toMatchObject({ todo: 2, work: 2, review: 2, done: 1 });
  });

  test('an archived one is left out, and one done long ago stays as the Project has it', async () => {
    await read();
    const keys = shown().tickets.map((x) => x.key);
    expect(keys).not.toContain('#4');
    expect(keys).toContain('#11');
  });

  test('it is asked for the linked Projects, then for the items page by page', async () => {
    await read();
    expect(asked.map((a) => [a.kind, a.body.variables])).toEqual([
      ['linked', { owner: 'example', name: 'shop' }],
      ['items', { owner: 'example', number: 4, first: 100, after: null }],
      ['items', { owner: 'example', number: 4, first: 100, after: 'NQ' }],
    ]);
  });

  test('a Status that is no option any more keeps a column, and no ticket is dropped', async () => {
    for (const answer of answers.items as never as {
      data: { repositoryOwner: { projectV2: { field: { options: { name: string }[] } } } };
    }[]) {
      answer.data.repositoryOwner.projectV2.field.options.splice(3, 1);
    }
    await read();
    expect(columns().slice(-2)).toEqual([
      ['Done', ['#11']],
      ['In review', ['#15', '#34']],
    ]);
  });

  test('a ticket moved on GitHub moves here, and the other order is taken over', async () => {
    await read();
    const [first, second] = items(0);
    if (!first || !second) throw new Error('two items are recorded');
    first.fieldValueByName = { name: 'In progress' };
    items(0).splice(0, 2, second, first);
    expect(await read()).toBe(true);
    expect(columns()[3]).toEqual(['In progress', ['#12', '#15', '#7']]);
    expect(await read()).toBe(false);
  });
});

describe('its tickets', () => {
  test('a closed issue that is not among the done says so, and one that is done does not', async () => {
    await read();
    expect(ticket('Filter orders by date').marks).toEqual(['closed-not-done']);
    expect(ticket('Cart forgets its coupon').marks).toEqual([]);
  });

  test('a draft has no number and leads to the Project', async () => {
    await read();
    expect(ticket('Tidy the cart page')).toMatchObject({
      key: 'Draft',
      kind: 'Draft issue',
      url: ROADMAP.url,
      workItemId: null,
    });
  });

  test('a pull request shows itself, with the session that made it', async () => {
    ensureSession(db, 's-pdf', { cwd: FOLDER, name: 's-pdf' });
    const row = upsertPullRequest(db, {
      forge: 'github',
      host: 'github.com',
      repoPath: 'example/shop',
      number: 34,
      url: 'https://github.com/example/shop/pull/34',
    });
    db.sqlite.run("UPDATE pull_requests SET state = 'open', ci_state = 'passed'");
    db.insert(t.sessionPullRequests)
      .values({
        sessionId: 's-pdf',
        pullRequestId: row.id,
        main: true,
        source: 'hook',
        createdAt: 1,
      })
      .run();
    await read();
    expect(ticket('Bump the PDF library')).toMatchObject({
      key: '#34',
      kind: 'Pull request',
      labels: ['dependencies'],
      pullRequest: { number: 34 },
      session: { id: 's-pdf' },
      marks: [],
    });
  });

  test('a session’s own ticket is found, and its work item keeps the issue’s state', async () => {
    ensureSession(db, 's-csv', { cwd: FOLDER, name: 's-csv' });
    setSession(db, 's-csv', { ticket: '#12' });
    await read();
    expect(ticket('Invoices as CSV').session?.id).toBe('s-csv');
    expect(db.select().from(t.workItems).all()).toMatchObject([
      { key: '#12', title: 'Invoices as CSV', state: 'open', stateCategory: 'todo' },
    ]);
  });
});

describe('which Project', () => {
  test('without the right the issues are read, and the command that gives it is said', async () => {
    answers.linked = [recorded('github-no-right')];
    await read();
    expect(asked.map((a) => a.kind)).toEqual(['linked', 'open', 'open', 'closed']);
    expect(github()).toMatchObject({
      columnsFrom: 'worked',
      project: null,
      problem: null,
      need: { kind: 'right', command: 'gh auth refresh -s read:project' },
    });
    expect(shown().tickets.length).toBeGreaterThan(0);
    // gh makes a new token with the right: the kept one is not used again.
    expect(forgotten).toEqual(['github.com']);
  });

  test('a token that is not gh’s needs the right itself', async () => {
    source = 'settings';
    answers.linked = [
      {
        data: { repository: null },
        errors: [
          { type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' },
        ],
      },
    ];
    await read();
    expect(github().need).toEqual({ kind: 'token' });
    expect(forgotten).toEqual([]);
  });

  test('another host is named in the command', async () => {
    db.sqlite.run("UPDATE projects SET forge_host = 'git.example.com'");
    answers.linked = [recorded('github-no-right')];
    await read();
    expect(github().need).toEqual({
      kind: 'right',
      command: 'gh auth refresh -h git.example.com -s read:project',
    });
  });

  test('once the right is there the Project takes the place of the issues, and none is called gone', async () => {
    const linked = answers.linked;
    answers.linked = [recorded('github-no-right')];
    await read();
    answers.linked = linked;
    expect(await read()).toBe(true);
    expect(github()).toMatchObject({ project: ROADMAP, need: null });
    expect(shown().tickets.filter((x) => x.column === 'gone')).toEqual([]);
    expect(github().columns.map((c) => c.stage)).not.toContain('gone');
  });

  test('none is linked: the issues, and nothing is said', async () => {
    const answer = recorded('github-linked');
    answer.data.repository.projectsV2.nodes.pop();
    answers.linked = [answer];
    await read();
    expect(github()).toMatchObject({ columnsFrom: 'worked', project: null, need: null });
  });

  test('several are linked: the issues until one is chosen in Ticket sources', async () => {
    answers.linked = [recorded('github-linked-two')];
    await read();
    expect(github()).toMatchObject({
      columnsFrom: 'worked',
      need: { kind: 'choose', count: 2 },
    });
    expect(planNow().view.suggested.githubProjects?.map((p) => p.number)).toEqual([4, 7]);

    choose('example/4');
    await read();
    expect(github()).toMatchObject({ project: ROADMAP, need: null });
  });

  test('only the issues are wanted: GitHub is not asked for Projects', async () => {
    choose('issues');
    await read();
    expect(asked.map((a) => a.kind)).toEqual(['open', 'open', 'closed']);
    expect(github()).toMatchObject({ columnsFrom: 'worked', need: null });
  });

  test('one that was chosen and is not there is a failure, and the last tickets stay', async () => {
    choose('example/4');
    await read();
    const before = shown().tickets.length;
    answers.items = [recorded('github-project-not-found')];
    await read();
    expect(github().problem).toContain('Could not resolve to a ProjectV2');
    expect(shown().tickets).toHaveLength(before);
  });

  test('a server from before Projects has none, and nothing is said', async () => {
    answers.linked = [
      {
        errors: [
          {
            message: "Field 'projectsV2' doesn't exist on type 'Repository'",
            extensions: { code: 'undefinedField' },
          },
        ],
      },
    ];
    await read();
    expect(github()).toMatchObject({ columnsFrom: 'worked', problem: null, need: null });
  });
});

describe('a ticket the Project has no more', () => {
  const goneNow = () => shown().tickets.filter((x) => x.column === 'gone');

  test('archived on GitHub: it says so', async () => {
    await read();
    takeAway(15);
    answers.went = [went({ n15: { state: 'OPEN', projectItems: inProject(true) } })];
    await read();
    expect(asked.at(-1)?.kind).toBe('went');
    expect(asked.at(-1)?.body.query).toContain('n15: issueOrPullRequest(number: 15)');
    expect(goneNow()).toMatchObject([{ key: '#15', marks: ['archived'] }]);
  });

  test('taken out of it: gone without a reason', async () => {
    await read();
    takeAway(15);
    answers.went = [went({ n15: { state: 'OPEN', projectItems: { nodes: [] } } })];
    await read();
    expect(goneNow()).toMatchObject([{ key: '#15', marks: [] }]);
  });

  test('closed and archived since the last look: it is over, not gone', async () => {
    await read();
    takeAway(15);
    answers.went = [went({ n15: { state: 'CLOSED', projectItems: inProject(true) } })];
    await read();
    expect(goneNow()).toEqual([]);
    expect(shown().tickets.map((x) => x.key)).not.toContain('#15');
  });

  test('a done one that was archived goes without a word, and nobody is asked', async () => {
    await read();
    takeAway(11);
    await read();
    expect(asked.map((a) => a.kind)).toEqual(['linked', 'items', 'items']);
    expect(goneNow()).toEqual([]);
  });

  test('GitHub does not say where it went: the answer is kept all the same', async () => {
    await read();
    takeAway(15);
    await read();
    expect(goneNow()).toMatchObject([{ key: '#15', marks: [] }]);
    expect(github().problem).toBeNull();
  });

  test('back on the board, it is as before', async () => {
    const before = structuredClone(answers.items);
    await read();
    takeAway(15);
    answers.went = [went({ n15: { state: 'OPEN', projectItems: inProject(true) } })];
    await read();
    answers.items = before;
    await read();
    expect(goneNow()).toEqual([]);
    expect(ticket('Coupons vanish at checkout').column).toBe('own:In review');
  });
});

describe('the choice in Ticket sources', () => {
  test.each([
    ['issues', 'issues'],
    ['example/4', 'example/4'],
    ['https://github.com/orgs/example/projects/4', 'example/4'],
    ['https://github.com/orgs/example/projects/4/views/2?pane=info', 'example/4'],
    ['https://github.com/users/some-one/projects/12', 'some-one/12'],
    ['https://github.com/example/shop', null],
    ['example', null],
    ['example/0', null],
    ['-x/4', null],
    ['example/4 }', null],
  ])('%s: %p', (typed, kept) => expect(projectChoice(typed)).toBe(kept));

  const rest: Partial<TicketSourceSettings> = { github: null, jira: null };

  test('an address is kept as owner and number, anything else refused in words', () => {
    expect(
      parseSources({ ...rest, githubProject: 'https://github.com/orgs/example/projects/4' }),
    ).toMatchObject({ githubProject: 'example/4' });
    expect(parseSources({ ...rest, githubProject: 'the roadmap' })).toContain(
      'A GitHub Project is its address',
    );
  });

  test('a page from before it does not send it, and it stays', () => {
    const stored = { ...AUTOMATIC, githubProject: 'example/4', gitlab: false };
    expect(parseSources({ ...rest }, stored)).toMatchObject({
      githubProject: 'example/4',
      gitlab: false,
    });
    expect(parseSources({ ...rest, githubProject: null, gitlab: null }, stored)).toMatchObject({
      githubProject: null,
      gitlab: null,
    });
  });
});
