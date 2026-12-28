import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import {
  askingCount,
  automaticTitle,
  endedLabel,
  folderName,
  folderSuggestions,
  HERDR_TITLE_CUT,
  herdrTitle,
  hostedFor,
  hostedLook,
  hostedTitle,
  noticesBetween,
  SHORT_NAME,
  screenAsk,
  shortName,
  shortPath,
  startProblem,
  stoppable,
  waitingWords,
} from './hosted';
import { laterView } from './later-view';

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'h1',
  title: null,
  cwd: '/Users/me/Work/shop',
  claudeSessionId: null,
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: 10,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  exitedAt: null,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  ...over,
});

describe('startProblem', () => {
  test('a shell that found no claude says how to get it; any other end, and one that runs, nothing', () => {
    const missing = { state: 'exited', exitReason: 'crashed', exitCode: 127 } as const;
    expect(startProblem(missing)).toContain('no claude command was found');
    expect(startProblem(missing)).toContain('https://claude.com/claude-code');
    expect(startProblem({ ...missing, state: 'running' })).toBeNull();
    expect(startProblem({ ...missing, exitCode: 3 })).toBeNull();
    expect(startProblem({ ...missing, exitReason: 'stopped' })).toBeNull();
    expect(startProblem({ ...missing, exitReason: null, exitCode: null })).toBeNull();
  });
});

describe('laterView', () => {
  const asleep = hosted({ state: 'exited', exitReason: 'stopped', startedAt: 1, exitedAt: 2 });
  const runs = hosted({ startedAt: 5 });
  const ended = hosted({
    state: 'exited',
    exitReason: 'crashed',
    exitCode: 127,
    startedAt: 5,
    exitedAt: 6,
  });

  test('an end already heard of stays when the answer to its Wake says that it runs', () => {
    expect(laterView(asleep, runs)).toBe(runs);
    expect(laterView(runs, ended)).toBe(ended);
    expect(laterView(ended, runs)).toBe(ended);
  });

  test('a later start is later, whichever arrives first', () => {
    const again = hosted({ startedAt: 9 });
    expect(laterView(ended, again)).toBe(again);
    expect(laterView(again, ended)).toBe(again);
    expect(laterView(again, asleep)).toBe(again);
  });

  test('nothing known, or another session: what is heard', () => {
    expect(laterView(null, runs)).toBe(runs);
    expect(laterView(ended, hosted({ id: 'h2', startedAt: null })).id).toBe('h2');
    expect(laterView(hosted({ startedAt: null, state: 'sleeping' }), runs)).toBe(runs);
  });

  test('one that runs hears its newer status', () => {
    const busy = hosted({ startedAt: 5, status: 'busy' });
    expect(laterView(runs, busy)).toBe(busy);
  });
});

describe('names and paths', () => {
  test('the title, else the folder name', () => {
    expect(hostedTitle(hosted())).toBe('shop');
    expect(hostedTitle(hosted({ title: 'Coupon fix' }))).toBe('Coupon fix');
    expect(hostedTitle(hosted({ title: '  ' }))).toBe('shop');
    expect(folderName('/a/b/')).toBe('b');
    expect(folderName('/')).toBe('/');
  });

  test('the name given with Rename: after the record’s own title, before Claude’s; emptied, Claude’s', () => {
    const claude = { claudeTitle: 'Fix the cart total', claudeSessionId: 'c1' };
    // A record without a title of its own (its folder's name) shows the owner's name for its session.
    expect(hostedTitle(hosted({ ...claude, title: 'shop', boardTitle: 'Cart, by hand' }))).toBe(
      'Cart, by hand',
    );
    expect(
      hostedTitle(hosted({ ...claude, title: 'Coupon fix', boardTitle: 'Cart, by hand' })),
    ).toBe('Coupon fix');
    expect(hostedTitle(hosted({ ...claude, title: null, boardTitle: '  ' }))).toBe(
      'Fix the cart total',
    );
    // What the field says an empty name brings back: never the name being replaced.
    expect(
      automaticTitle(hosted({ ...claude, title: 'Cart, by hand', boardTitle: 'Cart, by hand' })),
    ).toBe('Fix the cart total');
    expect(automaticTitle(hosted({ title: 'Cart, by hand' }))).toBe('shop');
  });

  test('with no title yet, the first words of its first prompt; any title takes their place', () => {
    const asked = { title: 'shop', firstPrompt: 'Fix the coupon total in the cart' };
    expect(hostedTitle(hosted(asked))).toBe('Fix the coupon total in the cart');
    expect(hostedTitle(hosted({ ...asked, title: null }))).toBe('Fix the coupon total in the cart');
    expect(hostedTitle(hosted({ ...asked, claudeTitle: 'Coupon total' }))).toBe('Coupon total');
    expect(hostedTitle(hosted({ ...asked, boardTitle: 'Cart, by hand' }))).toBe('Cart, by hand');
    expect(hostedTitle(hosted({ ...asked, title: 'Coupons' }))).toBe('Coupons');
    expect(automaticTitle(hosted({ ...asked, title: 'Coupons' }))).toBe(asked.firstPrompt);
    const long = hostedTitle(hosted({ firstPrompt: 'Look at the cart '.repeat(8) }));
    expect([...long].length).toBeLessThanOrEqual(SHORT_NAME);
    expect(long.endsWith('…')).toBe(true);
    // An older server sends none, a new session has none: its folder.
    expect(hostedTitle(hosted({ firstPrompt: null }))).toBe('shop');
  });

  test('a title from herdr: no "(multiline)" marker at either end, its cut marked once', () => {
    const herdr = (title: string, claudeTitle: string | null = null) =>
      hostedTitle(hosted({ origin: 'herdr', title, claudeTitle }));
    expect(herdr('(multiline) Fix the cart total')).toBe('Fix the cart total');
    expect(herdr('Fix the cart total (multiline)')).toBe('Fix the cart total');
    expect(herdr('  (Multiline)   Fix the cart total ')).toBe('Fix the cart total');
    // Only at an end: inside the words it stays.
    expect(herdr('Fix (multiline) titles')).toBe('Fix (multiline) titles');
    // Cut at herdr's length, the marker in front: one ellipsis, after the words.
    const cut = `(multiline) ${'Fix the cart total when a coupon expires on '.slice(0, HERDR_TITLE_CUT - 12)}`;
    expect(cut).toHaveLength(HERDR_TITLE_CUT);
    expect(herdr(cut)).toBe(`${cut.slice('(multiline) '.length)}…`);
    expect(herdrTitle(`${'a'.repeat(HERDR_TITLE_CUT - 1)}…`)).toBe(
      `${'a'.repeat(HERDR_TITLE_CUT - 1)}…`,
    );
    // Only the marker: the other names take over, the folder's last.
    expect(herdr('(multiline)')).toBe('shop');
    expect(herdr(' (multiline) ', 'Fix the cart total')).toBe('Fix the cart total');
    // A title of Vitrine's own keeps the words as typed.
    expect(hostedTitle(hosted({ title: '(multiline) notes' }))).toBe('(multiline) notes');
  });

  test('home folders read as ~', () => {
    expect(shortPath('/Users/me/Work/shop')).toBe('~/Work/shop');
    expect(shortPath('/home/me')).toBe('~');
    expect(shortPath('/srv/app')).toBe('/srv/app');
    expect(shortPath('/Users/meg-x/a')).toBe('~/a');
  });
});

describe('Stop and its toast', () => {
  test('only the ones that run by what the list says now, whatever the menu knew', () => {
    const asked = [hosted({ id: 'a' }), hosted({ id: 'b' }), hosted({ id: 'gone' })];
    const now = [
      hosted({ id: 'a', status: 'idle' }),
      hosted({ id: 'b', state: 'sleeping' }),
      hosted({ id: 'c' }),
    ];
    expect(stoppable(asked, now).map((s) => s.id)).toEqual(['a']);
    expect(stoppable([], now)).toEqual([]);
  });

  test('a long name is cut at a word, within the toast’s room; a short one is whole', () => {
    expect(shortName('  Coupon fix ')).toBe('Coupon fix');
    const long = 'Make the checkout keep the coupon when the cart changes, and say so on the page';
    const cut = shortName(long);
    expect(cut).toBe('Make the checkout keep the coupon when the cart changes…');
    expect([...cut].length).toBeLessThanOrEqual(SHORT_NAME);
    // One long word: cut where the room ends.
    expect([...shortName('x'.repeat(137))]).toHaveLength(SHORT_NAME);
  });
});

describe('screenAsk', () => {
  test('the folder’s trust in the list’s words, the shell’s question as it stands there', () => {
    expect(screenAsk(hosted({ status: null, dialog: 'trust' }))).toBe('Asks to trust this folder');
    expect(
      screenAsk(hosted({ status: null, dialog: 'shell', dialogText: 'Update now? [y/n]' })),
    ).toBe('Update now? [y/n]');
    expect(screenAsk(hosted({ status: null, dialog: 'shell' }))).toBe(
      'Waiting in the shell before Claude starts',
    );
  });
});

describe('hostedLook', () => {
  test("while running, Claude's own status", () => {
    expect(hostedLook(hosted({ status: 'busy' }))).toEqual({
      dot: 'busy',
      label: 'Working',
      needsYou: false,
    });
    expect(hostedLook(hosted({ status: 'waiting' }))).toEqual({
      dot: 'waiting',
      label: 'Asking now',
      needsYou: true,
    });
    expect(hostedLook(hosted({ status: 'idle' })).label).toBe('Idle');
    expect(hostedLook(hosted()).label).toBe('Starting');
  });

  test('before Claude has a status, its folder trust dialog waits on the owner', () => {
    expect(hostedLook(hosted({ dialog: 'trust' }))).toEqual({
      dot: 'waiting',
      label: 'Asks to trust this folder',
      needsYou: true,
    });
    // Claude's own status wins once it has one.
    expect(hostedLook(hosted({ dialog: 'trust', status: 'idle' })).label).toBe('Idle');
  });

  test('a login shell that waits before Claude starts waits on the owner, its line quoted', () => {
    const shell = hosted({ dialog: 'shell', dialogText: 'Would you like to update? [Y/n]' });
    expect(hostedLook(shell)).toEqual({
      dot: 'waiting',
      label: 'Waiting in the shell before Claude starts',
      needsYou: true,
    });
    expect(waitingWords(shell)).toBe('“Would you like to update? [Y/n]”');
    expect(waitingWords(hosted({ dialog: 'shell' }))).toBeNull();
    expect(hostedLook(hosted({ dialog: 'shell', status: 'idle' })).label).toBe('Idle');
    expect(waitingWords(hosted({ dialog: 'shell', dialogText: 'x', status: 'idle' }))).toBeNull();
    expect(waitingWords(hosted({ status: 'waiting', waitingFor: 'permission prompt' }))).toBe(
      'permission prompt',
    );
  });

  test('a record from an older daemon, without dialog or its words, reads as before', () => {
    const old = hosted();
    expect('dialog' in old || 'dialogText' in old).toBe(false);
    expect(hostedLook(old)).toEqual({ dot: 'busy', label: 'Starting', needsYou: false });
    expect(waitingWords(old)).toBeNull();
    expect(askingCount([old, hosted({ id: 'b', dialog: 'trust' })])).toBe(1);
  });

  test('after it ends it sleeps, however it ended; a wake asked for says so', () => {
    expect(hostedLook(hosted({ state: 'sleeping' })).label).toBe('Sleeping');
    expect(
      hostedLook(hosted({ state: 'exited', exitReason: 'stopped', exitCode: 129 })).label,
    ).toBe('Sleeping');
    expect(hostedLook(hosted({ state: 'sleeping', wakeAhead: 2 }))).toEqual({
      dot: 'busy',
      label: 'Waking, 2 ahead',
      needsYou: false,
    });
    expect(hostedLook(hosted({ state: 'exited', wakeAhead: 0 })).label).toBe('Waking');
    // Archived: named so, as the Terminal view's bar and the session's page name it.
    expect(hostedLook(hosted({ state: 'sleeping', archivedAt: 5 }))).toEqual({
      dot: 'ended',
      label: 'Archived',
      needsYou: false,
    });
    expect(endedLabel({ exitReason: 'crashed', exitCode: 3 })).toBe('Crashed, code 3');
    expect(endedLabel({ exitReason: 'crashed', exitCode: null })).toBe('Ended by a signal');
    expect(endedLabel({ exitReason: 'exited', exitCode: 0 })).toBe('Exited');
    expect(endedLabel({ exitReason: 'untrusted', exitCode: 1 })).toBe('Folder not trusted');
    expect(endedLabel({ exitReason: null, exitCode: null })).toBe('Exited');
  });
});

test('hostedFor finds the record of a Claude session', () => {
  const list = [
    hosted({ id: 'a', claudeSessionId: 's1' }),
    hosted({ id: 'b', claudeSessionId: 's2' }),
  ];
  expect(hostedFor(list, 's2')?.id).toBe('b');
  expect(hostedFor(list, 's3')).toBeUndefined();
});

describe('folderSuggestions', () => {
  const board = [
    { cwd: '/Users/me/Work/catalog', updatedAt: 50, startedAt: 1 },
    { cwd: '/Users/me/Work/shop/', updatedAt: 10, startedAt: 1 },
    { cwd: null, updatedAt: 99, startedAt: 1 },
  ];

  test('each folder once, the most recently used first, roots last', () => {
    const list = folderSuggestions(
      [hosted({ cwd: '/Users/me/Work/shop', lastAttachedAt: 100 })],
      board,
      ['/Users/me/Work/infra', null, 'relative/path'],
    );
    expect(list).toEqual(['/Users/me/Work/shop', '/Users/me/Work/catalog', '/Users/me/Work/infra']);
  });

  test('narrowed to what is typed, ~ or not', () => {
    expect(folderSuggestions([], board, [], 'CAT')).toEqual(['/Users/me/Work/catalog']);
    expect(folderSuggestions([], board, [], '~/Work/sh')).toEqual(['/Users/me/Work/shop']);
  });
});

describe('noticesBetween', () => {
  test('a session that starts waiting, or ends a turn, is news; anything else is not', () => {
    const before = [
      hosted({ id: 'a', status: 'busy' }),
      hosted({ id: 'b', status: 'busy', title: 'Shop' }),
      hosted({ id: 'c', status: 'idle' }),
      hosted({ id: 'd', status: 'waiting' }),
    ];
    const after = [
      hosted({ id: 'a', status: 'waiting', waitingFor: 'permission to run Bash' }),
      hosted({ id: 'b', status: 'idle', title: 'Shop' }),
      hosted({ id: 'c', status: 'busy' }),
      hosted({ id: 'd', status: 'waiting' }),
      hosted({ id: 'e', status: 'waiting' }),
    ];
    expect(noticesBetween(before, after)).toEqual([
      { id: 'a', kind: 'waiting', title: 'shop needs you', body: 'permission to run Bash' },
      { id: 'b', kind: 'finished', title: 'Shop finished its turn', body: '~/Work/shop' },
    ]);
  });

  test('the folder trust dialog showing is news too, once', () => {
    const starting = hosted({ id: 'f' });
    const asking = hosted({ id: 'f', dialog: 'trust' });
    expect(noticesBetween([starting], [asking])).toEqual([
      { id: 'f', kind: 'waiting', title: 'shop needs you', body: 'Asks to trust this folder' },
    ]);
    expect(noticesBetween([asking], [asking])).toEqual([]);
  });

  test('a login shell waiting is news, with its line', () => {
    const waits = hosted({ id: 'g', dialog: 'shell', dialogText: 'Continue? [y/N]' });
    expect(noticesBetween([hosted({ id: 'g' })], [waits])).toEqual([
      { id: 'g', kind: 'waiting', title: 'shop needs you', body: '“Continue? [y/N]”' },
    ]);
  });

  test('the first look and a session that stopped running say nothing', () => {
    expect(noticesBetween(null, [hosted({ status: 'waiting' })])).toEqual([]);
    expect(
      noticesBetween([hosted({ status: 'busy' })], [hosted({ state: 'exited', status: null })]),
    ).toEqual([]);
  });
});
