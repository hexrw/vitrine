import { describe, expect, test } from 'bun:test';
import type { HostedAutoAccept, HostedSession, LongWord, Session, WakeUpView } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { FRESH, STOPPED_EARLY } from './glossary-terminal';
import { menuIn, modeContext } from './modes';
import { grouped, keyHint, MENU_GROUPS, type MenuEntry } from './row-menu';
import type { GroupChoices } from './session-groups';
import {
  type BarAction,
  barMenu,
  choiceMenu,
  flatEntries,
  headingMenu,
  pageMenu,
  type SessionMenuContext,
  sessionMenu,
  withMore,
} from './session-menu';
import type { TeamChoices } from './team';

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'h1',
  title: 'Notes',
  cwd: '/Users/me/Work/shop',
  claudeSessionId: 'c1',
  backing: 'terminal',
  state: 'running',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: 1,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  exitedAt: null,
  lastAttachedAt: null,
  status: 'idle',
  waitingFor: null,
  viewers: 0,
  project: { id: 'p1', name: 'shop', forge: null, forgeHost: null, repoPath: null },
  ...over,
});

const ctx = (over: Partial<SessionMenuContext> = {}): SessionMenuContext => ({
  daemon: true,
  open: false,
  chosen: false,
  unseen: false,
  ...over,
});

const ids = (entries: readonly MenuEntry[]) => entries.map((e) => e.id);
/** An entry by id, in the menu or one of its submenus. */
const entry = (entries: readonly MenuEntry[], id: string) =>
  entries.flatMap((e) => (e.sub ? [e, ...e.sub] : [e])).find((e) => e.id === id);

describe('the way to a session’s notices', () => {
  test('offered while the Inbox holds unread ones about it, with how many', () => {
    const entry = (notices?: number) =>
      sessionMenu(hosted(), ctx({ notices })).find((e) => e.id === 'notices')?.label;
    expect(entry(3)).toBe('Its notifications, 3 unread');
    expect(entry(0)).toBeUndefined();
    expect(entry()).toBeUndefined();
  });
});

describe('a row’s menu, by state', () => {
  test('running and idle: open and view, stop and Keep awake, organise with Copy, Remove last', () => {
    const menu = sessionMenu(hosted(), ctx());
    expect(ids(menu)).toEqual([
      'open',
      'showTerminal',
      'full',
      'activity',
      'openElsewhere',
      'stop',
      'compact',
      'keepAwake',
      'rename',
      'changeIcon',
      'remind',
      'makeRoutine',
      'newHere',
      'branch',
      'ask',
      'choose',
      'done',
      'copy',
      'remove',
    ]);
    // Copy sits in the organise group: one separator fewer in a menu near the window's height.
    expect(grouped(menu).map((g) => g[0]?.group)).toEqual(['open', 'state', 'organise', 'danger']);
  });

  test('working: as idle, with Interrupt after Stop; the open one types in it instead of opening', () => {
    const busy = ids(sessionMenu(hosted({ status: 'busy' }), ctx()));
    expect(busy.filter((id) => id !== 'interrupt')).toEqual(ids(sessionMenu(hosted(), ctx())));
    expect(busy.slice(busy.indexOf('stop'), busy.indexOf('stop') + 2)).toEqual([
      'stop',
      'interrupt',
    ]);
    const open = sessionMenu(hosted({ status: 'busy' }), ctx({ open: true }));
    expect(ids(open).slice(0, 4)).toEqual(['focus', 'showTerminal', 'find', 'full']);
  });

  test('Change icon… beside Rename, disabled with why until its Claude session is known', () => {
    expect(entry(sessionMenu(hosted(), ctx()), 'changeIcon')).toMatchObject({
      label: 'Change icon…',
      group: 'organise',
      disabled: null,
    });
    expect(
      entry(sessionMenu(hosted({ claudeSessionId: null }), ctx()), 'changeIcon')?.disabled,
    ).toBe('Its Claude session is not known yet');
  });

  test('Branch beside New session here in every state, disabled with why when it cannot run', () => {
    for (const s of [hosted(), hosted({ status: 'busy' }), hosted({ archivedAt: 1 })]) {
      const menu = sessionMenu(s, ctx());
      expect(ids(menu)[ids(menu).indexOf('newHere') + 1]).toBe('branch');
      expect(entry(menu, 'branch')).toMatchObject({ label: 'Branch', disabled: null });
    }
    const why = (s: HostedSession, over: Partial<SessionMenuContext> = {}) =>
      entry(sessionMenu(s, ctx(over)), 'branch')?.disabled;
    expect(why(hosted(), { daemon: false })).toBe('The session daemon is not running');
    expect(why(hosted({ claudeSessionId: null }))).toBe('Its Claude session is not known yet');
    // A paired device may branch, as it may start a session.
    expect(why(hosted(), { away: true })).toBeNull();
  });

  test('Ask beside Branch in every state, the daemon down included; not without a Claude session', () => {
    for (const s of [hosted(), hosted({ status: 'busy' }), hosted({ archivedAt: 1 })]) {
      const menu = sessionMenu(s, ctx({ daemon: false, away: true }));
      expect(ids(menu)[ids(menu).indexOf('branch') + 1]).toBe('ask');
      expect(entry(menu, 'ask')).toMatchObject({ label: 'Ask', disabled: null });
    }
    expect(entry(sessionMenu(hosted({ claudeSessionId: null }), ctx()), 'ask')?.disabled).toBe(
      'Its Claude session is not known yet',
    );
  });

  test('waiting on the owner: Answer comes right after the ways to open it', () => {
    const menu = sessionMenu(hosted({ status: 'waiting', waitingFor: 'permission prompt' }), ctx());
    expect(grouped(menu)[1]?.map((e) => e.id)).toEqual(['answer']);
    expect(entry(menu, 'answer')?.note).toBeTruthy();
  });

  test('answers waiting: Send answers now, disabled with the reason when they cannot go now', () => {
    const s = hosted({ answersWaiting: 2 });
    expect(entry(sessionMenu(s, ctx()), 'sendAnswers')?.disabled).toBeNull();
    expect(entry(sessionMenu(s, ctx({ sendNow: 'Not here' })), 'sendAnswers')?.disabled).toBe(
      'Not here',
    );
    expect(entry(sessionMenu(hosted(), ctx()), 'sendAnswers')).toBeUndefined();
  });

  test('sleeping or exited: Wake instead of Stop; without the daemon it says why', () => {
    for (const state of ['sleeping', 'exited'] as const) {
      const menu = sessionMenu(hosted({ state, status: null, pid: null }), ctx());
      expect(entry(menu, 'wake')?.disabled).toBeNull();
      expect(entry(menu, 'stop')).toBeUndefined();
      expect(entry(menu, 'copyReply')?.disabled).toBeNull();
    }
    const off = sessionMenu(hosted({ state: 'sleeping', status: null }), ctx({ daemon: false }));
    expect(entry(off, 'wake')?.disabled).toBe('The session daemon is not running');
  });

  test('running elsewhere: Wake disabled, saying to close it there first', () => {
    const menu = sessionMenu(
      hosted({ state: 'sleeping', status: null, liveElsewhere: true }),
      ctx(),
    );
    expect(entry(menu, 'wake')?.disabled).toBe('Running elsewhere: close it there first');
  });

  test('through the Agent SDK: its mode and model, each a submenu, then the way to a terminal', () => {
    const sdk = { turn: false, pending: 0, mode: 'plan', model: 'claude-opus-5-5' };
    const menu = sessionMenu(hosted({ backing: 'chat', sdk }), ctx({ sdkOn: true }));
    const from = ids(menu).indexOf('keepAwake') + 1;
    expect(ids(menu).slice(from, from + 4)).toEqual([
      'setMode',
      'setModel',
      'inTerminal',
      'rename',
    ]);
    // In the palette each choice stands alone, under the one name.
    const flat = flatEntries(menu).filter((e) => e.id === 'setMode');
    expect(flat.map((e) => [e.label, e.arg, e.checked])).toContainEqual([
      'Permission mode: Plan only',
      'plan',
      true,
    ]);
    expect(flat.some((e) => e.arg === 'bypassPermissions')).toBe(false);
    // The bar's menu leaves both out while the bar shows their button, not in a narrow pane.
    const bar = (controlsInBar: boolean) =>
      ids(
        barMenu(hosted({ backing: 'chat', sdk }), {
          ...ctx({ sdkOn: true }),
          selection: false,
          asShown: false,
          controlsInBar,
        }),
      );
    expect(bar(true)).not.toContain('setMode');
    expect(bar(true)).not.toContain('setModel');
    expect(bar(true)).toContain('inTerminal');
    expect(bar(false)).toEqual(expect.arrayContaining(['setMode', 'setModel']));
    // Asleep, both stay and say why.
    const asleep = sessionMenu(hosted({ backing: 'chat', state: 'sleeping', status: null }), ctx());
    expect(asleep.find((e) => e.id === 'setModel')?.disabled).toBeTruthy();
  });

  test('in a terminal: no mode or model of its own, and the way out of it, off with why', () => {
    const menu = sessionMenu(hosted(), ctx());
    for (const id of ['setMode', 'setModel', 'inTerminal']) expect(ids(menu)).not.toContain(id);
    // In Open elsewhere: a line of its own, with its reason, would take the menu past its height.
    expect(ids(menu)).not.toContain('withoutTerminal');
    expect(entry(menu, 'openElsewhere')?.sub?.at(-1)?.id).toBe('withoutTerminal');
    expect(entry(menu, 'withoutTerminal')?.disabled).toBeTruthy();
    expect(
      entry(sessionMenu(hosted(), ctx({ sdkOn: true })), 'withoutTerminal')?.disabled,
    ).toBeNull();
    const done = sessionMenu(hosted({ state: 'sleeping', archivedAt: 1 }), ctx({ sdkOn: true }));
    expect(entry(done, 'withoutTerminal')).toBeUndefined();
  });

  test('a wake-up pending: Wake now with its note and Cancel at its time, after Compact; disabled with the reason while it works', () => {
    const at = new Date(2026, 11, 16, 14, 0).getTime();
    const wakeUp = {
      id: 'w-3f2a9c1d',
      at,
      note: 'Check the deploy',
      as: 'same',
      by: 'rule' as const,
      state: 'active' as const,
      why: null,
      chain: 1,
      setAt: at - 7_200_000,
      setBy: 'session',
      sleeps: true,
    };
    const menu = sessionMenu(hosted({ wakeUps: [wakeUp] }), ctx({ now: at - 3_600_000 }));
    expect(ids(menu).slice(ids(menu).indexOf('compact'), ids(menu).indexOf('keepAwake'))).toEqual([
      'compact',
      'wakeUpNow',
      'cancelWakeUp',
    ]);
    expect(entry(menu, 'wakeUpNow')).toMatchObject({
      label: 'Wake now with its note',
      note: 'Types its note into the session now, whatever the caps',
      disabled: null,
    });
    expect(entry(menu, 'cancelWakeUp')?.label).toMatch(/^Cancel the wake-up at 2(:00 PM|:00)/);
    expect(entry(menu, 'cancelWakeUp')?.name).toBe('Cancel the wake-up');
    const busy = sessionMenu(hosted({ status: 'busy', wakeUps: [wakeUp] }), ctx());
    expect(entry(busy, 'wakeUpNow')?.disabled).toBe('it is working');
    // One that waits for something has no time to name.
    const waits = { for: 'run 77 to end', result: null } as WakeUpView['waits'];
    const waiting = sessionMenu(
      hosted({ wakeUps: [{ ...wakeUp, waits }] as WakeUpView[] }),
      ctx({ now: at - 3_600_000 }),
    );
    expect(entry(waiting, 'cancelWakeUp')).toMatchObject({
      label: 'Cancel what it waits for',
      name: 'Cancel the wake-up',
    });
    // One in a branch interrupts nothing.
    const branch = { ...wakeUp, as: 'branch' };
    const both = sessionMenu(hosted({ status: 'busy', wakeUps: [branch] }), ctx());
    expect(entry(both, 'wakeUpNow')).toMatchObject({
      label: 'Wake now with its note',
      note: 'Starts a branch of the session with its note now, whatever the caps',
      disabled: null,
    });
    expect(ids(sessionMenu(hosted(), ctx()))).not.toContain('cancelWakeUp');
  });

  test('a sleep or an archive it asked for itself: Cancel, named for which; else no entry', () => {
    const asked = { id: 's1', at: 1, why: 'Coupon form shipped' };
    const archives = sessionMenu(
      hosted({ status: 'busy', selfControl: { ...asked, action: 'archive' } }),
      ctx(),
    );
    expect(entry(archives, 'cancelSelf')).toMatchObject({
      label: 'Cancel archiving itself',
      note: 'Coupon form shipped',
      group: 'state',
    });
    const sleeps = sessionMenu(hosted({ selfControl: { ...asked, action: 'sleep' } }), ctx());
    expect(entry(sleeps, 'cancelSelf')?.label).toBe('Cancel going to sleep');
    expect(ids(sessionMenu(hosted({ selfControl: null }), ctx()))).not.toContain('cancelSelf');
  });

  test('Keep going, for one that may have stopped before the end, with the cost when cold', () => {
    const stopped = { status: 'idle' as const, stoppedEarly: { at: 1 } };
    const warm = sessionMenu(hosted(stopped), ctx());
    expect(entry(warm, 'keepGoing')).toMatchObject({
      label: STOPPED_EARLY.keepGoing,
      group: 'state',
      disabled: null,
    });
    const asleep = hosted({
      ...stopped,
      state: 'sleeping',
      context: { tokens: 600_000, window: 1_000_000, at: 1 },
    });
    expect(entry(sessionMenu(asleep, ctx()), 'keepGoing')?.note).toContain('600k tokens');
    expect(entry(sessionMenu(hosted(stopped), ctx({ daemon: false })), 'keepGoing')?.disabled).toBe(
      ROW_MENU.noDaemon,
    );
    expect(ids(sessionMenu(hosted({ status: 'idle' }), ctx()))).not.toContain('keepGoing');
    expect(ids(sessionMenu(hosted({ ...stopped, archivedAt: 1 }), ctx()))).not.toContain(
      'keepGoing',
    );
  });

  test('Start fresh from the handoff, for one that wrote one, archived too', () => {
    const now = 3 * 3_600_000;
    const wrote = { handoffAt: now - 2 * 3_600_000 };
    expect(entry(sessionMenu(hosted(wrote), ctx({ now })), 'startFresh')).toMatchObject({
      label: FRESH.action,
      group: 'state',
      note: 'A new session reads the handoff written 2 h ago',
      disabled: null,
    });
    expect(ids(sessionMenu(hosted({ ...wrote, archivedAt: 1 }), ctx()))).toContain('startFresh');
    expect(entry(sessionMenu(hosted(wrote), ctx({ daemon: false })), 'startFresh')?.disabled).toBe(
      ROW_MENU.noDaemon,
    );
    // None written, and an older server that does not say.
    expect(ids(sessionMenu(hosted({ handoffAt: null }), ctx()))).not.toContain('startFresh');
    expect(ids(sessionMenu(hosted(), ctx()))).not.toContain('startFresh');
  });

  test('its type: made long-living at the computer alone, short-living from a phone too', () => {
    const of = (over: Partial<HostedSession>, away = false) =>
      sessionMenu(hosted(over), ctx({ away })).filter((e) =>
        ['makeLong', 'backToNormal'].includes(e.id),
      );
    expect(of({ long: null })).toMatchObject([
      {
        id: 'makeLong',
        label: 'Make long-living…',
        note: 'Short-living now',
        group: 'state',
        disabled: null,
      },
    ]);
    expect(of({ long: null }, true)).toMatchObject([
      { id: 'makeLong', disabled: 'Only on the Mac.' },
    ]);
    const long = of({ long: { mode: 'long' } }, true);
    expect(long).toMatchObject([{ id: 'backToNormal', label: 'Make short-living' }]);
    expect(long[0]?.disabled ?? null).toBeNull();
    // A server that does not know them, and an archived session: neither.
    expect(of({})).toEqual([]);
    expect(of({ long: null, archivedAt: 1 })).toEqual([]);
  });

  test('a held carry-on: Carry on, after the wake-ups, refused where the route refuses', () => {
    const carryOn = {
      id: 'c-0123456789abcdef',
      state: 'held' as const,
      why: 'cache-gone',
      stoppedAt: 1_000,
      at: null,
      by: null,
      cache: null,
      tokens: 412_000,
      coldUsd: 3.3,
    };
    const held = { state: 'sleeping' as const, status: null, carryOn };
    const menu = sessionMenu(hosted(held), ctx());
    expect(entry(menu, 'carryOn')).toMatchObject({
      label: 'Carry on',
      note: 'Types one prompt so it carries on from where it stopped, whatever the cache',
      group: 'state',
      disabled: null,
    });
    expect(ids(menu).indexOf('carryOn')).toBeLessThan(ids(menu).indexOf('keepAwake'));
    const refused = (over: Partial<HostedSession>, daemon = true) =>
      entry(sessionMenu(hosted({ ...held, ...over }), ctx({ daemon })), 'carryOn')?.disabled;
    expect(refused({ liveElsewhere: true })).toBe('Running elsewhere: close it there first');
    expect(refused({ state: 'running', status: 'busy' })).toBe('it is working');
    expect(refused({}, false)).toBe('The session daemon is not running');
    // One typed already, or none: no entry.
    const done = hosted({ carryOn: { ...carryOn, state: 'done' } });
    expect(ids(sessionMenu(done, ctx()))).not.toContain('carryOn');
    expect(ids(sessionMenu(hosted(), ctx()))).not.toContain('carryOn');
  });

  test('archived: Remove terminal, then Delete its records for good… last, behind a separator', () => {
    const menu = sessionMenu(hosted({ state: 'sleeping', status: null, archivedAt: 5 }), ctx());
    expect(ids(menu).slice(-2)).toEqual(['remove', 'removeForGood']);
    // Two groups: the menu draws a separator between them.
    expect(
      grouped(menu)
        .slice(-2)
        .map((g) => g.map((e) => e.id)),
    ).toEqual([['remove'], ['removeForGood']]);
    expect(entry(menu, 'remove')?.label).toBe('Remove terminal');
    expect(entry(menu, 'removeForGood')).toMatchObject({
      label: 'Delete its records for good…',
      name: 'Remove for good…',
      group: 'erase',
      note: 'Deletes its page, records, activity and files; the transcript and usage totals stay',
    });
    // Plain, different words: neither name holds the other's verb.
    expect(entry(menu, 'remove')?.label).not.toMatch(/delete/i);
    expect(entry(menu, 'removeForGood')?.label).not.toMatch(/remove|terminal/i);
    // Not archived: no Delete its records for good…, Remove terminal last.
    expect(ids(sessionMenu(hosted(), ctx())).at(-1)).toBe('remove');
    expect(ids(sessionMenu(hosted(), ctx()))).not.toContain('removeForGood');
  });

  test('archived: Bring back instead of Done; no Wake and no Keep awake', () => {
    const menu = sessionMenu(hosted({ state: 'sleeping', status: null, archivedAt: 5 }), ctx());
    expect(ids(menu)).toContain('bringBack');
    for (const gone of ['done', 'wake', 'stop', 'keepAwake']) expect(ids(menu)).not.toContain(gone);
  });

  test('Done says that it archives, Remove what it deletes and what stays: never taken for each other', () => {
    const menu = sessionMenu(hosted(), ctx());
    expect(entry(menu, 'done')).toMatchObject({
      label: 'Done',
      note: 'Archives it: out of the list, nothing deleted. Bring back undoes it',
    });
    expect(entry(menu, 'remove')).toMatchObject({
      label: 'Remove terminal',
      group: 'danger',
      note: 'Ends it and takes its terminal off the list; Claude’s transcript stays. No undo',
    });
    // Through the Agent SDK it has no terminal: named for what the same act does there.
    expect(entry(sessionMenu(hosted({ backing: 'chat' }), ctx()), 'remove')).toMatchObject({
      label: 'End and take off the list',
      group: 'danger',
      note: 'Its record here goes too; Claude’s transcript stays. No undo',
    });
    const many = choiceMenu([hosted({ id: 'a' }), hosted({ id: 'b' })], { daemon: true });
    expect(many.find((e) => e.id === 'doneAll')?.note).toBe(
      'Archives them: out of the list, nothing deleted. Bring back undoes it',
    );
  });

  test('never run here: no full window; copying a reply says why it cannot yet', () => {
    const menu = sessionMenu(hosted({ state: 'sleeping', status: null, startedAt: null }), ctx());
    expect(ids(menu)).not.toContain('full');
    expect(entry(menu, 'copyReply')?.disabled).toBe('It never ran here: nothing to copy yet');
  });

  test('no Claude session yet: no session page, and no resume command to copy', () => {
    const menu = sessionMenu(hosted({ claudeSessionId: null, project: null }), ctx());
    expect(entry(menu, 'sessionPage')).toBeUndefined();
    expect(entry(menu, 'project')).toBeUndefined();
    expect(entry(menu, 'openElsewhere')?.sub?.map((e) => e.id)).toEqual([
      'openTab',
      'showOnMap',
      'withoutTerminal',
    ]);
    expect(entry(menu, 'copyResume')?.disabled).toBe('Its Claude session is not known yet');
  });

  test('interrupted by a restart: Continue; unseen: Mark as read; chosen: Leave out', () => {
    const menu = sessionMenu(
      hosted({ restartResumedAt: 1, cutBusy: true }),
      ctx({ unseen: true, chosen: true }),
    );
    expect(ids(menu)).toContain('continue');
    expect(ids(menu)).toContain('markRead');
    expect(entry(menu, 'choose')?.label).toBe('Leave out of the choice');
  });

  test('the open session’s switches say how they stand', () => {
    const menu = sessionMenu(
      hosted({ keepAwake: true }),
      ctx({ open: true, activityOpen: true, full: true }),
    );
    expect(entry(menu, 'activity')?.checked).toBe(true);
    expect(entry(menu, 'keepAwake')?.checked).toBe(true);
    // It says what it does, and that it is not the Mac's own sleep.
    expect(entry(menu, 'keepAwake')?.about).toContain('The Mac itself still sleeps');
    expect(entry(menu, 'full')?.label).toBe('Leave full window');
  });

  test('the list: hidden or shown again from every menu, with L, where the page has it beside', () => {
    const shown = sessionMenu(hosted(), ctx({ open: true, list: 'shown' }));
    expect(ids(shown).slice(0, 7)).toEqual([
      'focus',
      'showTerminal',
      'find',
      'full',
      'list',
      'activity',
      'openElsewhere',
    ]);
    expect(entry(shown, 'list')).toMatchObject({
      label: 'Hide the sidebar',
      name: 'Sidebar',
      shortcut: 'terminals.list',
    });
    const hidden = sessionMenu(hosted(), ctx({ open: true, list: 'hidden' }));
    expect(entry(hidden, 'list')?.label).toBe('Show the sidebar');
    // Another row's menu hides it as it opens that session; a phone has no list beside.
    expect(entry(sessionMenu(hosted(), ctx({ list: 'shown' })), 'list')?.label).toBe(
      'Hide the sidebar',
    );
    expect(entry(sessionMenu(hosted(), ctx()), 'list')).toBeUndefined();
    expect(
      ids(barMenu(hosted(), { ...ctx({ list: 'hidden' }), selection: false, asShown: false })),
    ).toContain('list');
  });
});

const auto = (over: Partial<HostedAutoAccept> = {}): HostedAutoAccept => ({
  switch: false,
  on: false,
  kinds: 'edits',
  scope: 'switched',
  count: 0,
  ...over,
});

describe('the chat view’s entries', () => {
  test('the other view of the pane, under the ways to open it, with T', () => {
    const chat = sessionMenu(hosted(), ctx({ view: 'chat' }));
    expect(entry(chat, 'showTerminal')).toMatchObject({
      label: 'Show the terminal',
      name: 'Chat or terminal',
      group: 'open',
    });
    expect(entry(chat, 'showChat')).toBeUndefined();
    const terminal = sessionMenu(hosted(), ctx({ view: 'terminal' }));
    expect(entry(terminal, 'showChat')?.label).toBe('Show the chat');
    expect(keyHint(entry(terminal, 'showChat') ?? { shortcut: undefined })).toBe('T');
  });

  test('through the Agent SDK: Show the terminal disabled with why, whatever the pane shows', () => {
    const why = 'Runs through the Agent SDK: it has no terminal';
    for (const view of ['chat', 'terminal'] as const) {
      const menu = sessionMenu(hosted({ backing: 'chat' }), ctx({ open: true, view }));
      expect(entry(menu, 'showTerminal')?.disabled).toBe(why);
      expect(entry(menu, 'showChat')).toBeUndefined();
      // Its mode, its model and the way to a terminal come after Keep awake; the rest of its menu
      // is a terminal's.
      const terminal = sessionMenu(hosted(), ctx({ open: true, view: 'chat' }));
      expect(ids(menu)).toEqual(
        ids(terminal).flatMap((id) =>
          id === 'keepAwake' ? [id, 'setMode', 'setModel', 'inTerminal'] : [id],
        ),
      );
    }
    const fitted = ctx({ open: true, view: 'terminal', phoneFit: { fitted: false } });
    expect(entry(sessionMenu(hosted({ backing: 'chat' }), fitted), 'fitPhone')).toBeUndefined();
    const bar = barMenu(hosted({ backing: 'chat' }), {
      ...ctx({ open: true, view: 'chat' }),
      selection: true,
      asShown: false,
    });
    for (const id of ['copyShown', 'asShown']) expect(entry(bar, id)?.disabled).toBe(why);
    // Copying a reply reads the conversation: as for any session.
    for (const id of ['copyReply', 'copyPlain'])
      expect(entry(bar, id)?.disabled ?? null).toBeNull();
  });

  test('the third view, Overview, is its session page, with V', () => {
    const open = entry(sessionMenu(hosted(), ctx()), 'openElsewhere');
    const page = open?.sub?.find((e) => e.id === 'sessionPage');
    expect(page?.shortcut).toBe('terminals.overview');
    expect(keyHint(page ?? { shortcut: undefined })).toBe('V');
  });

  test('Interrupt only while Claude works, with Esc; without the daemon it says why', () => {
    const busy = sessionMenu(hosted({ status: 'busy' }), ctx({ open: true }));
    expect(entry(busy, 'interrupt')).toMatchObject({ label: 'Interrupt', group: 'state' });
    expect(entry(busy, 'interrupt')?.disabled).toBeNull();
    expect(keyHint(entry(busy, 'interrupt') ?? { shortcut: undefined })).toBe('Esc');
    for (const s of [
      hosted(),
      hosted({ status: 'waiting', waitingFor: 'permission prompt' }),
      hosted({ state: 'sleeping', status: null }),
    ]) {
      expect(entry(sessionMenu(s, ctx()), 'interrupt')).toBeUndefined();
    }
    const off = sessionMenu(hosted({ status: 'busy' }), ctx({ daemon: false }));
    expect(entry(off, 'interrupt')?.disabled).toBe('The session daemon is not running');
  });

  test('Accept prompts by itself: right after Keep awake, a switch, or the way to its setting', () => {
    const at = (a: HostedAutoAccept) =>
      entry(sessionMenu(hosted({ autoAccept: a }), ctx()), 'autoAccept');
    const menu = ids(sessionMenu(hosted({ autoAccept: auto() }), ctx()));
    expect(menu[menu.indexOf('keepAwake') + 1]).toBe('autoAccept');
    expect(at(auto())).toMatchObject({
      label: 'Accept prompts by itself',
      group: 'state',
      checked: false,
      disabled: null,
    });
    expect(at(auto({ switch: true, on: true }))?.checked).toBe(true);
    // While the setting accepts nothing: no switch to store, the way to the setting, saying so.
    const off = at(auto({ kinds: 'nothing' }));
    expect(off).toMatchObject({
      label: 'Accept prompts by itself',
      note: 'Nothing is accepted yet: opens Settings, Permission prompts',
    });
    expect(off?.checked).toBeUndefined();
    expect(off?.disabled ?? null).toBeNull();
    expect(at(auto({ scope: 'hosted' }))).toMatchObject({
      checked: true,
      disabled: 'On for every session, in Settings',
    });
    // A paired device cannot turn it, whatever the setting: shown as it stands, with why.
    for (const a of [auto(), auto({ kinds: 'nothing' }), auto({ scope: 'hosted' })])
      expect(
        entry(sessionMenu(hosted({ autoAccept: a }), ctx({ away: true })), 'autoAccept')?.disabled,
      ).toBe('Only on the Mac.');
    // Absent from a server that does not send it, and on an archived session.
    expect(entry(sessionMenu(hosted(), ctx()), 'autoAccept')).toBeUndefined();
    const archived = hosted({ state: 'sleeping', status: null, archivedAt: 5, autoAccept: auto() });
    expect(entry(sessionMenu(archived, ctx()), 'autoAccept')).toBeUndefined();
  });

  test('declining its prompts while the owner is away: a switch, there while the setting is on', () => {
    const of = (declinedWhenAway: boolean | null | undefined, away = false) =>
      entry(sessionMenu(hosted({ declinedWhenAway }), ctx({ away })), 'declineAway');
    expect([of(undefined), of(null)]).toEqual([undefined, undefined]);
    expect(of(true)).toMatchObject({ checked: true, disabled: null, group: 'state' });
    expect(of(false)?.checked).toBe(false);
    expect(of(true, true)?.disabled).toBeTruthy();
  });

  test('the bar’s menu has them too', () => {
    const bar = barMenu(hosted({ status: 'busy', autoAccept: auto() }), {
      ...ctx({ open: true, view: 'terminal' }),
      selection: false,
      asShown: false,
    });
    for (const id of ['showChat', 'interrupt', 'autoAccept']) expect(ids(bar)).toContain(id);
  });
});

describe('Compact', () => {
  test('offered while it runs, disabled with the reason while it works, waits or sleeps', () => {
    expect(entry(sessionMenu(hosted(), ctx()), 'compact')?.disabled).toBeNull();
    expect(entry(sessionMenu(hosted({ status: 'busy' }), ctx()), 'compact')?.disabled).toBe(
      'It is working: compact it once it is idle',
    );
    expect(entry(sessionMenu(hosted({ status: 'waiting' }), ctx()), 'compact')?.disabled).toBe(
      'It waits on you: answer it first',
    );
    expect(
      entry(sessionMenu(hosted({ state: 'sleeping', status: null }), ctx()), 'compact')?.disabled,
    ).toBe('It does not run: wake it first');
  });

  test('not offered where it makes no sense: archived, or never run here', () => {
    const archived = hosted({ state: 'sleeping', status: null, archivedAt: 5 });
    expect(ids(sessionMenu(archived, ctx()))).not.toContain('compact');
    const never = hosted({ state: 'sleeping', status: null, startedAt: null });
    expect(ids(sessionMenu(never, ctx()))).not.toContain('compact');
  });
});

describe('several rows chosen', () => {
  test('says how many each reaches; Done for the live ones, Bring back and Remove for good for the archived', () => {
    const menu = choiceMenu(
      [
        hosted({ id: 'a' }),
        hosted({ id: 'b', state: 'sleeping', status: null }),
        hosted({ id: 'c', state: 'sleeping', status: null, archivedAt: 3 }),
      ],
      { daemon: true },
    );
    expect(menu.map((e) => e.label)).toEqual([
      'Wake 1',
      'Stop 1',
      'Keep 2 awake',
      'Done with 2',
      'Bring back 1',
      'Leave out of the choice',
      'Clear the choice',
      'Remove 1 for good…',
    ]);
  });
});

describe('Open elsewhere: one entry for the places it opens in that are not here', () => {
  test('a new tab, its session page, its project, each named in full for the palette; then the way out of its terminal', () => {
    const open = entry(sessionMenu(hosted(), ctx()), 'openElsewhere');
    expect(open).toMatchObject({ label: 'Open elsewhere', group: 'open' });
    expect(open?.sub?.map((e) => [e.id, e.label, e.name])).toEqual([
      ['openTab', 'In a new tab', 'Open in a new tab'],
      ['sessionPage', 'Its session page', 'Open the session page'],
      ['project', 'Its project', 'Open the project'],
      ['showOnMap', 'Map', 'Show on the map'],
      ['withoutTerminal', 'Continue without a terminal', undefined],
    ]);
    expect(
      flatEntries(sessionMenu(hosted(), ctx()))
        .filter((e) => e.label.startsWith('Open elsewhere: '))
        .map((e) => e.label),
    ).toEqual([
      'Open elsewhere: In a new tab',
      'Open elsewhere: Its session page',
      'Open elsewhere: Its project',
      'Open elsewhere: Map',
      'Open elsewhere: Continue without a terminal',
    ]);
  });

  test('in the desktop app its folder too, in the person’s own programs', () => {
    const openWith = { editor: 'Zed', terminal: 'Ghostty', files: 'Finder' };
    const open = entry(sessionMenu(hosted(), ctx({ openWith })), 'openElsewhere');
    expect(open?.sub?.map((e) => e.label).slice(4)).toEqual([
      'Open in Zed',
      'Open in terminal',
      'Show in Finder',
      'Continue without a terminal',
    ]);
  });
});

describe('Copy: one entry, its five ways in a submenu', () => {
  test('the row’s: the last reply first (its key Y), a piece of one, the id, the resume command, the path', () => {
    const copy = entry(sessionMenu(hosted(), ctx()), 'copy');
    expect(copy?.label).toBe('Copy');
    expect(copy?.sub?.map((e) => [e.id, e.label, e.name])).toEqual([
      ['copyReply', 'Last reply', 'Copy last reply'],
      ['copyPieces', 'From a reply', 'Copy from a reply'],
      ['copyId', 'The id', 'Copy the id'],
      ['copyResume', 'Resume command', 'Copy resume command'],
      ['copyPath', 'Folder path', 'Copy the path'],
    ]);
    expect(copy?.sub?.map((e) => e.shortcut ?? null)).toEqual([
      'terminals.copyReply',
      'terminals.copyPieces',
      null,
      null,
      null,
    ]);
  });

  test('the bar’s adds the reply as plain text, the selection as shown and how selections copy', () => {
    const bar = barMenu(hosted(), { ...ctx({ open: true }), selection: false, asShown: true });
    expect(ids(bar).filter((id) => id.startsWith('copy'))).toEqual(['copy']);
    const copy = entry(bar, 'copy');
    expect(copy?.sub?.map((e) => e.id)).toEqual([
      'copyReply',
      'copyPieces',
      'copyPlain',
      'copyShown',
      'asShown',
      'copyId',
      'copyResume',
      'copyPath',
    ]);
    expect(entry(bar, 'copyShown')?.disabled).toBe('Select text in the terminal first');
    expect(entry(bar, 'asShown')?.checked).toBe(true);
  });

  test('the palette lists them one by one under the submenu’s name, with their keys', () => {
    const flat = flatEntries(sessionMenu(hosted(), ctx()));
    expect(flat.filter((e) => e.label.startsWith('Copy: ')).map((e) => e.label)).toEqual([
      'Copy: Last reply',
      'Copy: From a reply',
      'Copy: The id',
      'Copy: Resume command',
      'Copy: Folder path',
    ]);
    expect(keyHint(flat.find((e) => e.id === 'copyReply') as MenuEntry)).toBe('Y');
  });
});

describe('moving rows between their project’s groups', () => {
  const choices = (over: Partial<GroupChoices> = {}): GroupChoices => ({
    shown: true,
    to: [
      { id: 'g1', name: 'Release' },
      { id: 'g2', name: 'Bugs' },
    ],
    inGroup: false,
    off: null,
    ...over,
  });

  test('Move to group: a submenu of the groups it may go to, then New group…', () => {
    const menu = sessionMenu(hosted(), ctx({ groups: choices() }));
    const at = ids(menu).indexOf('newHere');
    expect(ids(menu).slice(at, at + 5)).toEqual([
      'newHere',
      'branch',
      'ask',
      'moveToGroup',
      'choose',
    ]);
    const move = entry(menu, 'moveToGroup');
    expect(move?.group).toBe('organise');
    expect(move?.sub?.map((e) => [e.id, e.arg ?? null, e.label])).toEqual([
      ['moveToGroup', 'g1', 'Release'],
      ['moveToGroup', 'g2', 'Bugs'],
      ['newGroup', null, 'New group…'],
    ]);
  });

  test('in a group: Out of the group, last in the same submenu (one entry in the menu)', () => {
    const menu = sessionMenu(hosted(), ctx({ groups: choices({ inGroup: true }) }));
    expect(ids(menu).filter((id) => id === 'moveToGroup' || id === 'leaveGroup')).toEqual([
      'moveToGroup',
    ]);
    expect(entry(menu, 'moveToGroup')?.sub?.at(-1)).toMatchObject({
      id: 'leaveGroup',
      label: 'Out of the group',
    });
  });

  test('a project without groups yet: Move to group holds New group…, found from the row', () => {
    const menu = sessionMenu(hosted(), ctx({ groups: choices({ to: [] }) }));
    expect(entry(menu, 'moveToGroup')?.sub?.map((e) => e.id)).toEqual(['newGroup']);
  });

  test('several rows in different projects: shown, disabled, saying why', () => {
    const off = 'The chosen sessions are in different projects';
    const menu = choiceMenu([hosted(), hosted({ id: 'h2' })], {
      daemon: true,
      groups: choices({ off }),
    });
    expect(entry(menu, 'moveToGroup')?.disabled).toBe(off);
  });

  test('grouped other than by project, or a server without groups: not offered', () => {
    const hidden = choices({ shown: false });
    expect(ids(sessionMenu(hosted(), ctx({ groups: hidden })))).toEqual(
      ids(sessionMenu(hosted(), ctx())),
    );
    expect(ids(sessionMenu(hosted(), ctx()))).not.toContain('moveToGroup');
    expect(ids(choiceMenu([hosted()], { daemon: true, groups: hidden }))).not.toContain(
      'moveToGroup',
    );
  });

  test('the palette lists each group on its own, by its full name, with what it runs with', () => {
    const flat = flatEntries(sessionMenu(hosted(), ctx({ groups: choices({ inGroup: true }) })));
    expect(
      flat
        .filter((e) => e.id === 'moveToGroup' || e.id === 'newGroup' || e.id === 'leaveGroup')
        .map((e) => [e.label, e.arg ?? null]),
    ).toEqual([
      ['Move to group: Release', 'g1'],
      ['Move to group: Bugs', 'g2'],
      ['Move to group: New group…', null],
      ['Move to group: Out of the group', null],
    ]);
    expect(flat.some((e) => e.sub)).toBe(false);
  });

  test('several rows chosen: the same entries, for all of them', () => {
    const menu = choiceMenu([hosted(), hosted({ id: 'h2' })], {
      daemon: true,
      groups: choices({ inGroup: true }),
    });
    expect(ids(menu)).toEqual([
      'stopAll',
      'keepAwakeAll',
      'doneAll',
      'moveToGroup',
      'leaveOut',
      'clear',
    ]);
  });
});

describe('teams', () => {
  const teams = (over: Partial<TeamChoices> = {}): TeamChoices => ({
    to: [{ id: 't1', name: 'Checkout' }],
    in: null,
    inTeam: false,
    canLead: false,
    ...over,
  });
  /** What the row's one entry on teams holds, with its label. */
  const about = (entries: readonly MenuEntry[]) => {
    const own = entries.find((e) => e.id === 'team');
    return own ? [own.label, ...(own.sub ?? []).map((e) => e.arg ?? e.id)] : [];
  };

  test('Add to team: the teams it may go to, then New team…, in one submenu', () => {
    const add = sessionMenu(hosted(), ctx({ teams: teams() })).find((e) => e.id === 'team');
    expect(add?.label).toBe('Add to team');
    expect(add?.sub?.map((e) => [e.id, e.arg ?? null, e.label])).toEqual([
      ['addToTeam', 't1', 'Checkout'],
      ['newTeam', null, 'New team…'],
    ]);
  });

  test('in a team: Make lead unless it leads, Take out of team, and its team in Open elsewhere', () => {
    const mine = { in: 't2', inTeam: true };
    const menu = sessionMenu(hosted(), ctx({ teams: teams({ ...mine, canLead: true }) }));
    expect(about(menu)).toEqual(['Team', 't1', 'newTeam', 'makeLead', 'leaveTeam']);
    expect(entry(menu, 'openElsewhere')?.sub?.map((e) => e.id)).toContain('openTeam');
    const lead = sessionMenu(hosted(), ctx({ teams: teams(mine) }));
    expect(about(lead)).toEqual(['Team', 't1', 'newTeam', 'leaveTeam']);
    // Archived, it goes into none and leads none; out of one it can still be taken.
    const archived = hosted({ state: 'sleeping', archivedAt: 1 });
    expect(about(sessionMenu(archived, ctx({ teams: teams({ ...mine, canLead: true }) })))).toEqual(
      ['Team', 'leaveTeam'],
    );
    expect(about(sessionMenu(archived, ctx({ teams: teams() })))).toEqual([]);
  });

  test('with teams off nothing is offered: the menu is as it was', () => {
    expect(about(sessionMenu(hosted(), ctx()))).toEqual([]);
    expect(entry(sessionMenu(hosted(), ctx()), 'openTeam')).toBeUndefined();
    expect(about(choiceMenu([hosted()], { daemon: true }))).toEqual([]);
  });

  test('several rows: into a team or out of theirs; a lead is one session', () => {
    const menu = choiceMenu([hosted(), hosted({ id: 'h2' })], {
      daemon: true,
      teams: teams({ inTeam: true }),
    });
    expect(ids(menu)).toEqual(['stopAll', 'keepAwakeAll', 'doneAll', 'team', 'leaveOut', 'clear']);
  });

  test('a team’s heading: fold, its page, a new session in it, its name, End team last', () => {
    const menu = headingMenu({ kind: 'team', collapsed: false });
    expect(menu.map((e) => [e.id, e.label, e.group])).toEqual([
      ['fold', 'Collapse', 'open'],
      ['openTeam', 'Open the team', 'open'],
      ['newInTeam', 'New session in it', 'organise'],
      ['renameTeam', 'Rename team', 'organise'],
      ['endTeam', 'End team', 'danger'],
    ]);
    // A server that lets it be written to and paused says whether it is.
    const work = ids(headingMenu({ kind: 'team', collapsed: false, paused: null }));
    expect(work.slice(2, 4)).toEqual(['messageTeam', 'pauseTeam']);
  });

  test('a group’s heading makes a team of its sessions, where teams are on', () => {
    const group = { kind: 'group', collapsed: false, first: true, last: true } as const;
    expect(ids(headingMenu(group))).not.toContain('teamOfGroup');
    expect(entry(headingMenu({ ...group, team: true }), 'teamOfGroup')?.label).toBe(
      'Make a team of this group',
    );
  });
});

describe('a heading’s menu', () => {
  test('a project’s: fold it, its page, its tickets, a new session in it, a new group in it, its icon', () => {
    const menu = headingMenu({
      kind: 'project',
      label: 'shop',
      collapsed: false,
      project: true,
      groups: true,
    });
    expect(menu.map((e) => [e.id, e.label])).toEqual([
      ['fold', 'Collapse'],
      ['openProject', 'Open the project'],
      ['openTickets', 'Open its tickets'],
      ['newHere', 'New session in shop'],
      ['newGroup', 'New group…'],
      ['changeIcon', 'Change icon…'],
    ]);
    expect(entry(menu, 'changeIcon')?.group).toBe('organise');
    expect(keyHint(menu[0] as MenuEntry)).toBe('O');
    // A folder no project holds has no page and no icon; grouped otherwise, no group is made.
    const folder = headingMenu({
      kind: 'project',
      label: 'scratch',
      collapsed: true,
      project: false,
      groups: false,
    });
    expect(ids(folder)).toEqual(['fold', 'newHere']);
    expect(folder[0]?.label).toBe('Expand');
  });

  test('a group’s: fold, rename, move up and down (disabled at the ends), Remove last', () => {
    const menu = headingMenu({ kind: 'group', collapsed: false, first: true, last: false });
    expect(ids(menu)).toEqual(['fold', 'rename', 'moveUp', 'moveDown', 'remove']);
    expect(entry(menu, 'moveUp')?.disabled).toBe('It is the first group already');
    expect(entry(menu, 'moveDown')?.disabled).toBeNull();
    expect(entry(menu, 'remove')).toMatchObject({
      group: 'danger',
      label: 'Remove group',
      note: 'Its sessions go back to the project; nothing else changes',
    });
  });
});

describe('key hints', () => {
  test('come from the key map, as a keyboard prints them', () => {
    const menu = sessionMenu(hosted(), ctx());
    const hint = (id: string, mac = true) => {
      const e = entry(menu, id);
      return e ? keyHint(e, mac) : null;
    };
    expect(hint('done')).toBe('E');
    expect(hint('choose')).toBe('X');
    expect(hint('full')).toBe('F');
    expect(hint('activity')).toBe('A');
    expect(hint('copyReply')).toBe('Y');
    expect(hint('copyPieces')).toBe('C');
    expect(hint('open')).toBe('↵');
    expect(hint('remove')).toBeNull();
    expect(keyHint({ shortcut: 'palette' }, true)).toBe('⌘K');
    expect(keyHint({ shortcut: 'palette' }, false)).toBe('Ctrl+K');
    expect(keyHint({ shortcut: 'goBoard' })).toBe('G B');
  });

  test('groups keep their order, destructive last: deleting records for good after the rest', () => {
    expect(MENU_GROUPS.slice(-2)).toEqual(['danger', 'erase']);
  });
});

describe('the session page’s menu (/s/$id)', () => {
  const page: Pick<Session, 'archived' | 'prUrl'> = { archived: false, prUrl: null };
  const ids = (
    offer: { rename: boolean; resume: boolean } = { rename: true, resume: false },
    s = page,
  ) => pageMenu(s, offer).map((e) => e.id);

  test('Remind me… is the row’s own entry, after Change icon…', () => {
    const row = sessionMenu(hosted(), ctx()).find((e) => e.id === 'remind');
    const menu = pageMenu(page, { rename: true, resume: false });
    expect(row).toBeDefined();
    // One entry in both menus: compared as values, whichever menu's actions it is typed with.
    expect<unknown>(menu.find((e) => e.id === 'remind')).toEqual(row);
    expect(menu[menu.findIndex((e) => e.id === 'changeIcon') + 1]?.id).toBe('remind');
  });

  test('Make a routine from this… in both menus, disabled with why before its Claude session', () => {
    const row = (s: HostedSession) => sessionMenu(s, ctx()).find((e) => e.id === 'makeRoutine');
    expect(row(hosted())).toMatchObject({ label: 'Make a routine from this…', disabled: null });
    expect(row(hosted({ claudeSessionId: null }))?.disabled).toBe(
      'Its Claude session is not known yet',
    );
    const menu = pageMenu(page, { rename: false, resume: false });
    expect(menu.find((e) => e.id === 'makeRoutine')?.label).toBe('Make a routine from this…');
  });

  test('Carry on while a carry-on is held, before Archive, under the row’s name', () => {
    const menu = pageMenu(page, { rename: false, resume: false, carryOn: true });
    expect(menu.map((e) => e.id)).toEqual([
      'copyLink',
      'changeIcon',
      'remind',
      'makeRoutine',
      'carryOn',
      'archive',
    ]);
    expect(menu.find((e) => e.id === 'carryOn')).toMatchObject({
      label: 'Carry on',
      note: 'Types one prompt so it carries on from where it stopped, whatever the cache',
    });
  });

  test('Pause, or Go on once it is paused or stopped; neither before the clock looked at it', () => {
    const words = ['pauseLong', 'goOnLong'];
    const row = (state?: LongWord | null) =>
      sessionMenu(hosted({ long: { mode: 'long', state } }), ctx({ away: true }))
        .map((e) => e.id)
        .filter((id) => words.includes(id));
    const own = (longState?: LongWord | null) =>
      pageMenu(
        { ...page, archived: false },
        { rename: false, resume: false, long: true, longState },
      )
        .map((e) => e.id)
        .filter((id) => words.includes(id));
    for (const of of [row, own]) {
      expect(of('going')).toEqual(['pauseLong']);
      expect(of('waiting')).toEqual(['pauseLong']);
      expect(of('paused')).toEqual(['goOnLong']);
      expect(of('stopped')).toEqual(['goOnLong']);
      expect(of(null)).toEqual([]);
      expect(of(undefined)).toEqual([]);
    }
  });

  test('Make long-living… or Make short-living, once the server says which it is', () => {
    const long = (value: boolean, archived = false) =>
      pageMenu({ ...page, archived }, { rename: false, resume: false, long: value })
        .map((e) => e.id)
        .filter((id) => id === 'makeLong' || id === 'backToNormal');
    expect(long(false)).toEqual(['makeLong']);
    expect(long(true)).toEqual(['backToNormal']);
    expect(long(true, true)).toEqual([]);
  });

  test('Rename with its key where the page renames in place, the resume command where asked', () => {
    expect(ids()).toEqual(['rename', 'copyLink', 'changeIcon', 'remind', 'makeRoutine', 'archive']);
    expect(pageMenu(page, { rename: true, resume: false })[0]).toMatchObject({
      label: 'Rename',
      shortcut: 'session.rename',
    });
    expect(ids({ rename: false, resume: true })).toEqual([
      'copyResume',
      'copyLink',
      'changeIcon',
      'remind',
      'makeRoutine',
      'archive',
    ]);
  });

  test('its pull request only for a web address; an archived one is brought back (never shown archived)', () => {
    expect(ids(undefined, { archived: false, prUrl: 'https://example.com/pr/1' })).toContain(
      'openPr',
    );
    expect(ids(undefined, { archived: false, prUrl: 'javascript:alert(1)' })).not.toContain(
      'openPr',
    );
    // An archived session's page offers Bring back: Remove for good lives on the lists.
    expect(ids(undefined, { archived: true, prUrl: null }).at(-1)).toBe('bringBack');
    expect(ids(undefined, { archived: true, prUrl: null })).not.toContain('removeForGood');
  });
});

describe('More, what is rarely needed', () => {
  const rare = ['list', 'changeIcon', 'remind', 'makeRoutine', 'newHere', 'choose'];
  // All that a server says of a session, so every switch it brings to the menu is there.
  const full = (over: Partial<HostedSession> = {}) =>
    hosted({
      limitCarryOn: false,
      declinedWhenAway: true,
      long: null,
      autoAccept: auto(),
      ...over,
    });
  const lists: Partial<SessionMenuContext> = {
    groups: { shown: true, to: [], inGroup: false, off: null },
    teams: { to: [{ id: 't1', name: 'Checkout' }], in: null, inTeam: false, canLead: false },
  };
  const running = sessionMenu(full(), ctx(lists));
  const long = sessionMenu(full({ long: { mode: 'long', state: 'going' } }), ctx());
  const states: [string, MenuEntry<BarAction>[]][] = [
    ['running', running],
    ['open', sessionMenu(full({ status: 'busy' }), ctx({ open: true, list: 'shown' }))],
    ['long-living', long],
    ['asleep', sessionMenu(full({ state: 'sleeping', status: null }), ctx())],
    ['archived', sessionMenu(full({ state: 'sleeping', archivedAt: 1 }), ctx())],
  ];
  const under = (drawn: readonly MenuEntry[]) => ids(drawn.find((e) => e.id === 'more')?.sub ?? []);

  test('holds them in every state, last before the destructive ones, as they are', () => {
    for (const [state, entries] of states) {
      const drawn = withMore(entries);
      const more = drawn.find((e) => e.id === 'more');
      expect([state, more?.label]).toEqual([state, 'More']);
      expect(more?.sub).toEqual(entries.filter((e) => rare.includes(e.id)));
      expect(drawn.filter((e) => rare.includes(e.id))).toEqual([]);
      expect(drawn[drawn.findIndex((e) => e.id === 'more') + 1]?.id).toBe('remove');
      // Nothing is lost, and nothing else moves but what is under On its own.
      const own = ids(drawn.find((e) => e.id === 'byItself')?.sub ?? []);
      expect(ids(drawn).filter((id) => id !== 'more' && id !== 'byItself')).toEqual(
        ids(entries).filter((id) => !rare.includes(id) && !own.includes(id)),
      );
    }
  });

  test('how it goes on by itself is one submenu, where the first of it stood', () => {
    const s = hosted({
      limitCarryOn: false,
      autoAccept: { kinds: 'edits', scope: 'switched', switch: true, on: true, count: 0 },
      declinedWhenAway: true,
      long: null,
    });
    const entries = sessionMenu(s, ctx());
    const drawn = withMore(entries);
    const own = drawn.find((e) => e.id === 'byItself');
    expect(own?.label).toBe('On its own');
    expect(ids(own?.sub ?? [])).toEqual(['limitCarryOn', 'autoAccept', 'declineAway', 'makeLong']);
    expect(own?.sub?.map((e) => e.checked)).toEqual([false, true, true, undefined]);
    expect(ids(drawn)[ids(drawn).indexOf('byItself') - 1]).toBe('keepAwake');
    // What stops a long-living one now is a press away.
    const long = withMore(
      sessionMenu(hosted({ ...s, long: { mode: 'long', state: 'going' } }), ctx()),
    );
    expect(ids(long)).toContain('pauseLong');
    expect(ids(long.find((e) => e.id === 'byItself')?.sub ?? [])).toContain('backToNormal');
    // One alone needs no submenu.
    const one = entries.filter((e) => ['open', 'makeLong'].includes(e.id));
    expect(withMore(one)).toEqual(one);
  });

  test('a running session’s menu holds what is done often, in both modes', () => {
    const drawn = (mode: 'simple' | 'advanced') =>
      withMore(menuIn(running, 'session', modeContext(mode, true, false)));
    expect(ids(drawn('advanced'))).toEqual([
      'open',
      'showTerminal',
      'full',
      'activity',
      'openElsewhere',
      'stop',
      'compact',
      'keepAwake',
      'byItself',
      'rename',
      'branch',
      'ask',
      'moveToGroup',
      'team',
      'done',
      'copy',
      'more',
      'remove',
    ]);
    expect(under(drawn('advanced'))).toEqual([
      'changeIcon',
      'remind',
      'makeRoutine',
      'newHere',
      'choose',
    ]);
    // What the simple mode leaves out is not under its More either.
    expect(ids(drawn('simple'))).toEqual([
      'open',
      'showTerminal',
      'full',
      'openElsewhere',
      'stop',
      'keepAwake',
      'byItself',
      'rename',
      'branch',
      'done',
      'copy',
      'more',
      'remove',
    ]);
    expect(under(drawn('simple'))).toEqual(['changeIcon', 'newHere', 'choose']);
  });

  test('a long-living session keeps Pause in sight; what makes it short-living again is under On its own', () => {
    const drawn = withMore(long);
    expect(ids(drawn)).toContain('pauseLong');
    expect(ids(drawn)).not.toContain('backToNormal');
    const own = drawn.find((e) => e.id === 'byItself');
    expect(ids(own?.sub ?? [])).toContain('backToNormal');
  });

  test('a submenu is one level deep, and one entry makes none', () => {
    for (const [, entries] of states) {
      for (const e of entries.filter((x) => rare.includes(x.id))) expect(e.sub).toBeUndefined();
    }
    const few = sessionMenu(hosted(), ctx()).filter((e) => ['open', 'choose'].includes(e.id));
    expect(withMore(few)).toEqual(few);
  });
});

describe('a phone’s sheet, the views listed over it', () => {
  test('repeats none of them, and keeps everything else', () => {
    const s = hosted({ claudeSessionId: 'claude-1' });
    for (const view of ['chat', 'terminal'] as const) {
      const at = { ...ctx({ open: true, view }), selection: false, asShown: false };
      const flat = (entries: MenuEntry<BarAction>[]) => flatEntries(entries).map((e) => e.id);
      const desk = flat(barMenu(s, at));
      const sheet = flat(barMenu(s, { ...at, viewsAbove: true }));
      const views = ['showChat', 'showTerminal', 'sessionPage'];
      expect(desk.filter((id) => views.includes(id))).toHaveLength(2);
      expect(sheet).toEqual(desk.filter((id) => !views.includes(id)));
    }
  });
});
