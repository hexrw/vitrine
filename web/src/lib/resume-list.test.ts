import { describe, expect, test } from 'bun:test';
import type {
  HostedResumable,
  HostedResumableMatch,
  HostedResumableSearchResponse,
} from '@shared/types';
import {
  byId,
  idLike,
  inScope,
  resumableTitle,
  resumeAction,
  resumeScope,
  resumeView,
} from './resume-list';

const SHOP = '/Users/me/Work/shop';
const KIOSK = '/Users/me/Work/kiosk';

let n = 0;
function session(fields: Partial<HostedResumable> = {}): HostedResumable {
  n++;
  return {
    id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
    names: [],
    summary: null,
    firstPrompt: null,
    ticket: null,
    projectId: 'p-shop',
    project: 'shop',
    cwd: SHOP,
    worktree: null,
    gone: null,
    resumeIn: SHOP,
    branch: null,
    lastAt: 1000 - n,
    prompts: 3,
    held: null,
    hostedId: null,
    ...fields,
  };
}

describe('the scope the tab lists', () => {
  test('the project chosen above; every project; another folder; the default is the project', () => {
    expect(resumeScope('project', 'p-shop', null)).toEqual({ kind: 'project', id: 'p-shop' });
    expect(resumeScope('all', 'p-shop', null)).toEqual({ kind: 'all' });
    // From GitHub is for new sessions: Resume shows every project meanwhile.
    expect(resumeScope('github', 'p-shop', null)).toEqual({ kind: 'all' });
    expect(resumeScope('other', 'p-shop', KIOSK)).toEqual({ kind: 'folder', path: KIOSK });
    // No project to start in yet: every project's.
    expect(resumeScope('project', null, null)).toEqual({ kind: 'all' });
  });

  test('a folder holds the sessions that worked in it or in its worktrees, gone ones too', () => {
    const scope = { kind: 'folder', path: SHOP } as const;
    expect(inScope(session(), scope)).toBe(true);
    expect(inScope(session({ cwd: `${SHOP}/.claude/worktrees/kio-4` }), scope)).toBe(true);
    expect(inScope(session({ cwd: KIOSK, gone: `${SHOP}/.claude/worktrees/kio-1` }), scope)).toBe(
      true,
    );
    expect(inScope(session({ cwd: `${SHOP}-old` }), scope)).toBe(false);
    expect(inScope(session(), { kind: 'folder', path: null })).toBe(false);
  });
});

describe('the list', () => {
  const sessions = [
    session({ names: ['KIO-7 Gift wrap'], ticket: 'KIO-7' }),
    session({
      names: ['KIO-9 Receipt totals'],
      ticket: 'KIO-9',
      projectId: 'p-kiosk',
      project: 'kiosk',
      cwd: KIOSK,
      resumeIn: KIOSK,
    }),
    session({ names: ['Coupon page'], firstPrompt: 'Translate the coupon page into Czech' }),
    session({ names: ['Notes'], projectId: null, project: null, cwd: '/Users/me/notes' }),
    session({ names: ['KIO-9 Old try'], ticket: 'KIO-9', held: 'archived' }),
    session({ names: ['KIO-9 Running one'], ticket: 'KIO-9', held: 'hosted', hostedId: 'h1' }),
  ];
  const ids = (list: HostedResumable[]) => list.map((s) => s.names[0]);

  test('one project’s, the latest first, nothing held back', () => {
    const view = resumeView(sessions, { kind: 'project', id: 'p-shop' }, '');
    expect(view.groups).toHaveLength(1);
    expect(ids(view.groups[0]?.sessions ?? [])).toEqual(['KIO-7 Gift wrap', 'Coupon page']);
    expect(view.elsewhere).toEqual([]);
    // Nothing searched: nothing said of what is held back.
    expect(view.held).toEqual([]);
  });

  test('every project’s, grouped by project, those of no project last', () => {
    const view = resumeView(sessions, { kind: 'all' }, '');
    expect(view.groups.map((g) => g.project)).toEqual(['shop', 'kiosk', null]);
    expect(ids(view.groups[0]?.sessions ?? [])).toEqual(['KIO-7 Gift wrap', 'Coupon page']);
  });

  test('a ticket key found only in another project is offered under its own heading', () => {
    const view = resumeView(sessions, { kind: 'project', id: 'p-shop' }, 'kio-9');
    expect(view.groups).toEqual([]);
    expect(ids(view.elsewhere)).toEqual(['KIO-9 Receipt totals']);
    // And the ones held back that match, with why.
    expect(view.held).toEqual([
      { reason: 'archived', count: 1 },
      { reason: 'hosted', count: 1 },
    ]);
    expect(ids(view.heldSessions)).toEqual(['KIO-9 Old try', 'KIO-9 Running one']);
    // Found in the project chosen: nothing from elsewhere.
    expect(resumeView(sessions, { kind: 'project', id: 'p-shop' }, 'kio-7').elsewhere).toEqual([]);
  });

  test('found by any word of a title, summary or first prompt, a folder or worktree, an id', () => {
    const one = session({
      names: ['Invoice export'],
      summary: 'Monthly invoices as CSV rows',
      firstPrompt: 'Export the invoices of a month',
      cwd: SHOP,
      worktree: 'kio-12',
      gone: `${SHOP}/.claude/worktrees/kio-12`,
      branch: 'feature/csv',
    });
    const find = (query: string) =>
      resumeView([one], { kind: 'all' }, query).groups.flatMap((g) => g.sessions).length;
    for (const query of [
      'invoice',
      'CSV rows',
      'month export',
      'kio-12',
      'shop',
      'feature/csv',
      one.id,
      one.id.slice(0, 8),
    ]) {
      expect(find(query)).toBe(1);
    }
    expect(find('invoice coupon')).toBe(0);
  });

  test('cut at the limit, the rest counted', () => {
    const many = Array.from({ length: 7 }, () => session());
    const view = resumeView(many, { kind: 'project', id: 'p-shop' }, '', 5);
    expect(view.groups[0]?.sessions).toHaveLength(5);
    expect(view.more).toBe(2);
  });
});

describe('an id pasted', () => {
  test('whole or its start, any project, held back or not', () => {
    const one = session({ held: 'running' });
    const other = session();
    expect(byId([one, other], one.id)).toEqual([one]);
    expect(byId([one, other], one.id.slice(0, 8).toUpperCase())).toEqual([one]);
    expect(byId([one, other], 'kio-9')).toEqual([]);
    expect(idLike('0a1b2c3d')).toBe(true);
    expect(idLike('0a1b2c3')).toBe(false);
    expect(idLike('gift wrap')).toBe(false);
  });
});

describe('what Enter does on the one chosen', () => {
  test('resume where it resumes; open the terminal running it; nothing when it cannot', () => {
    expect(resumeAction(session({ resumeIn: SHOP }))).toEqual({ kind: 'resume', cwd: SHOP });
    // Its worktree is gone: in its repository's checkout.
    expect(
      resumeAction(session({ cwd: `${SHOP}/.claude/worktrees/kio-1`, resumeIn: SHOP })),
    ).toEqual({ kind: 'resume', cwd: SHOP });
    expect(resumeAction(session({ held: 'archived' }))).toEqual({ kind: 'resume', cwd: SHOP });
    expect(resumeAction(session({ held: 'hosted', hostedId: 'h1' }))).toEqual({
      kind: 'open',
      hostedId: 'h1',
    });
    expect(resumeAction(session({ held: 'running' }))).toEqual({ kind: 'none', why: 'running' });
    expect(resumeAction(session({ held: 'gone', resumeIn: null }))).toEqual({
      kind: 'none',
      why: 'gone',
    });
  });
});

describe('the title a session is listed by', () => {
  test('its fullest name, its ticket apart; else summary, else first prompt, else folder', () => {
    expect(
      resumableTitle(
        session({ names: ['KIO-7', 'KIO-7 [Deals] Gift wrap at the till'], ticket: 'KIO-7' }),
      ),
    ).toBe('[Deals] Gift wrap at the till');
    expect(resumableTitle(session({ summary: 'Invoices as CSV' }))).toBe('Invoices as CSV');
    expect(resumableTitle(session({ firstPrompt: 'Fix the  cart total' }))).toBe(
      'Fix the cart total',
    );
    expect(resumableTitle(session())).toBe('shop');
  });

  test('a name made from its folder’s is no title: the start of its first prompt is', () => {
    const prompt =
      'Look into why the nightly export to the partner portal stops after the first page of results and fix it';
    for (const name of ['shop-3f', 'shop-20', 'Shop', 'shop_3']) {
      expect(resumableTitle(session({ names: [name], firstPrompt: prompt }))).toBe(
        'Look into why the nightly export to the partner portal stops after the first…',
      );
    }
    expect(resumableTitle(session({ names: ['shop invoices export'] }))).toBe(
      'shop invoices export',
    );
    // Only its ticket's key, in its ticket's worktree: nothing to repeat beside the ticket.
    const keyOnly = session({
      names: ['KIO-4'],
      ticket: 'KIO-4',
      cwd: `${SHOP}/.claude/worktrees/kio-4`,
      worktree: 'kio-4',
    });
    expect(resumableTitle(keyOnly)).toBe('');
    // A worktree named otherwise says where it ran.
    expect(resumableTitle({ ...keyOnly, worktree: 'kio-4-retry' })).toBe('kio-4-retry');
  });
});

describe('the server’s search', () => {
  const hit = (s: HostedResumable, rank: number, source: HostedResumableMatch['source']) => ({
    id: s.id,
    rank,
    source,
    snippet: source === 'report' ? 'the zeppelin of a gift line' : null,
    highlights: [[4, 12]] as [number, number][],
  });

  test('orders the list best first, says where each was found, and counts what it did not send', () => {
    const titled = session({ names: ['Gift wrap'] });
    const reported = session({ names: ['Receipt printer'] });
    const other = session({ names: ['Coupons'], projectId: 'p-kiosk', project: 'kiosk' });
    const held = session({ names: ['Old gift idea'], held: 'archived' });
    const searched: HostedResumableSearchResponse = {
      query: 'gift',
      total: 6,
      matches: [hit(titled, 1, 'title'), hit(held, 1, 'title'), hit(reported, 2, 'report')],
      ms: 4,
    };
    const view = resumeView(
      [reported, titled, other, held],
      { kind: 'project', id: 'p-shop' },
      'gift',
      100,
      searched,
    );
    // The rows' own words would not find the report: the server's answer is what is listed.
    expect(view.groups[0]?.sessions.map((s) => s.names[0])).toEqual([
      'Gift wrap',
      'Receipt printer',
    ]);
    expect(view.found.get(reported.id)?.source).toBe('report');
    expect(view.held).toEqual([{ reason: 'archived', count: 1 }]);
    expect(view.more).toBe(3);
    // Until it answers for the words typed, the rows' own words.
    const local = resumeView([reported, titled], { kind: 'project', id: 'p-shop' }, 'gift');
    expect(local.groups[0]?.sessions.map((s) => s.names[0])).toEqual(['Gift wrap']);
    expect(local.found.size).toBe(0);
  });
});

describe('a session whose worktree is gone', () => {
  test('resumes in the checkout, or, chosen, in a new worktree on the branch its worktree had', () => {
    const s = session({
      cwd: `${SHOP}/.claude/worktrees/kio-1`,
      gone: `${SHOP}/.claude/worktrees/kio-1`,
      resumeIn: SHOP,
      resumeBranch: 'main',
      reopen: { branch: 'feat/kio-1', remote: false, folder: SHOP, name: 'kio-1' },
    });
    expect(resumeAction(s)).toEqual({ kind: 'resume', cwd: SHOP });
    expect(resumeAction(s, true)).toEqual({
      kind: 'reopen',
      cwd: `${SHOP}/.claude/worktrees/kio-1`,
      folder: SHOP,
      name: 'kio-1',
      branch: 'feat/kio-1',
    });
    // No branch left to take: the checkout, whatever was chosen.
    expect(resumeAction({ ...s, reopen: null }, true)).toEqual({ kind: 'resume', cwd: SHOP });
  });
});
