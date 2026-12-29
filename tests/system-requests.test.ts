// What a session may ask the desktop app to do (src/core/system-requests.ts): the arguments and
// what is refused before anyone is asked; the allow list's grain, matched on whole values; what the
// owner's presence changes, as a table; lapsing; and the work, handed out once.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import { addSaved, listSaved, PROPOSED_LINES } from '../src/core/saved-actions.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import {
  type AskContext,
  answerRequest,
  askSystem,
  cancelRequest,
  check,
  checkAddress,
  claimWork,
  endWork,
  fileInside,
  hostOf,
  LAPSES_MS,
  listRules,
  mayDo,
  NO_ACTIONS,
  NO_APP,
  NO_LASTS_MS,
  NO_SCREEN,
  PACE_MS,
  PROPOSAL_LAPSES_MS,
  RECORD_EACH,
  RULE_UNUSED_MS,
  requestById,
  revokeRule,
  SAID_NO,
  SILENT_MS,
  settle,
  systemAskCounts,
  WAITING_MAX,
  waitingRequests,
  workCount,
} from '../src/core/system-requests.ts';
import type { PresenceWord, SystemAction, SystemRequest } from '../src/shared/types.ts';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vsys-')));
process.env.VITRINE_HOME = join(dir, 'data');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const shop = join(dir, 'shop');
mkdirSync(join(shop, 'src'), { recursive: true });
writeFileSync(join(shop, 'src/cart.ts'), '');
writeFileSync(join(dir, 'secret'), '');
symlinkSync(join(dir, 'secret'), join(shop, 'out'));
symlinkSync(dir, join(shop, 'up'));

const OWN = { port: 4747, names: ['mac.tail1.ts.net'] };
const NOW = 1_800_000_000_000;
const A = { sessionId: 'sys-a', projectId: 'p-shop', root: shop };
const B = { sessionId: 'sys-b', projectId: 'p-shop', root: shop };
const C = { sessionId: 'sys-c', projectId: null, root: shop };
const at = (
  now = NOW,
  word: PresenceWord = 'here',
  more: Partial<AskContext> = {},
): AskContext => ({
  word,
  installed: true,
  own: OWN,
  folder: shop,
  now,
  ...more,
});
const url = (target: string) => ({ action: 'open-url' as const, target, why: 'the page is ready' });
const ask = (
  from: typeof A | typeof C,
  what: { action: SystemAction; place?: string; target?: string; why?: string },
  context = at(),
) => askSystem(db, from, what, context) as SystemRequest;
const AUTO = { editor: 'auto', terminal: 'auto' };
const DEV = 'http://localhost:5173/cart';

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM sessions; DELETE FROM system_actions;',
  );
  for (const id of ['sys-a', 'sys-b', 'sys-c']) {
    ensureSession(db, id, { cwd: shop });
    db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, id)).run();
  }
});

describe('what is refused before anyone is asked', () => {
  test('only a whole http or https address, with nothing hidden in it', () => {
    for (const bad of [
      '',
      'localhost:5173',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'vitrine://open',
      'x-apple.systempreferences:com.apple.preference.security',
      'https://user@example.com/',
      'https://user:pass@example.com/',
      'https://example.com/\u202Egnp.exe',
      'https://example.com/a\nb',
      `https://example.com/${'a'.repeat(2000)}`,
    ]) {
      expect(typeof checkAddress(bad, OWN)).toBe('string');
    }
    expect(String(checkAddress('https://example.com', OWN))).toBe('https://example.com/');
  });

  test('Vitrine’s own address, under every name', () => {
    for (const own of [
      'http://localhost:4747/',
      'http://127.0.0.1:4747/s/x',
      'http://[::1]:4747',
      'http://2130706433:4747/',
      'http://0.0.0.0:4747',
      'http://my-mac.local:4747/',
      'http://a.name.that.leads.here.example:4747/',
      'https://mac.tail1.ts.net/',
      'https://MAC.tail1.ts.net./inbox',
    ]) {
      expect(checkAddress(own, OWN)).toContain('own address');
    }
    expect(checkAddress('http://localhost:47470/', OWN)).toBeInstanceOf(URL);
  });

  test('a file outside the session’s folder, by any way there', () => {
    expect(fileInside(shop, 'src/cart.ts')).toBe('src/cart.ts');
    expect(fileInside(shop, join(shop, 'src/cart.ts'))).toBe('src/cart.ts');
    for (const file of ['out', 'up/secret', '../secret', join(dir, 'secret'), 'src', 'gone', '.']) {
      expect(fileInside(shop, file)).toBeNull();
    }
  });

  test('a place or an argument the action does not have', () => {
    const no = (asked: Parameters<typeof check>[0]) =>
      expect(typeof check(asked, shop, OWN)).toBe('string');
    no({ action: 'show-file', place: 'terminal', target: 'src/cart.ts' });
    no({ action: 'open-folder', place: '/bin/sh' });
    no({ action: 'open-folder', place: 'editor', target: '/' });
    expect(typeof check({ action: 'open-folder' }, null, OWN)).toBe('string');
  });

  test('a refused one is on record, without what it held of a password', () => {
    const r = ask(A, url('https://me:hunter2hunter2@example.com/'));
    expect(r).toMatchObject({ state: 'refused', decidedBy: 'vitrine' });
    expect(r.target).not.toContain('hunter2');
    expect(waitingRequests(db, NOW)).toEqual([]);
  });

  test('at a server, and without the app', () => {
    expect(ask(A, url(DEV), at(NOW, 'nobody'))).toMatchObject({ state: 'refused', say: NO_SCREEN });
    expect(ask(A, url(DEV), at(NOW, 'here', { installed: false }))).toMatchObject({
      state: 'refused',
      say: NO_APP,
    });
  });
});

describe('what presence changes', () => {
  // word, what, covered by a rule: what becomes of it
  const TABLE: [PresenceWord, 'opens' | 'reads' | 'saved', boolean, string][] = [
    ['here', 'opens', true, 'pace'],
    ['near', 'opens', true, 'pace'],
    ['unknown', 'opens', true, 'pace'],
    ['away', 'opens', true, 'do'],
    ['nobody', 'opens', true, 'refuse'],
    ['here', 'opens', false, 'ask'],
    ['near', 'opens', false, 'ask'],
    ['unknown', 'opens', false, 'ask'],
    ['away', 'opens', false, 'ask'],
    ['nobody', 'opens', false, 'refuse'],
    ['here', 'reads', true, 'ask'],
    ['near', 'reads', true, 'ask'],
    ['unknown', 'reads', true, 'ask'],
    ['away', 'reads', true, 'ask'],
    ['nobody', 'reads', true, 'refuse'],
    ['here', 'reads', false, 'ask'],
    ['away', 'reads', false, 'ask'],
    ['nobody', 'reads', false, 'refuse'],
    ['here', 'saved', true, 'pace'],
    ['near', 'saved', true, 'pace'],
    ['unknown', 'saved', true, 'pace'],
    ['away', 'saved', true, 'ask'],
    ['nobody', 'saved', true, 'refuse'],
    ['here', 'saved', false, 'ask'],
    ['away', 'saved', false, 'ask'],
    ['nobody', 'saved', false, 'refuse'],
  ];
  test.each(TABLE)('%s, %s, covered %p: %s', (word, what, covered, becomes) => {
    expect<string>(mayDo(word, what, { covered })).toBe(becomes);
  });

  test('a saved action runs while they are away only when they said so', () => {
    expect(mayDo('away', 'saved', { covered: true, whileAway: true })).toBe('pace');
    expect(mayDo('away', 'saved', { covered: false, whileAway: true })).toBe('ask');
    expect(mayDo('away', 'reads', { covered: true, whileAway: true })).toBe('ask');
  });
});

describe('a request', () => {
  test('waits, counts for its session, and is the same one asked again', () => {
    const r = ask(A, { ...url(DEV), why: 'look\nat \u202Ethe   cart' });
    expect(r).toMatchObject({
      state: 'waiting',
      target: DEV,
      fixed: 'localhost:5173',
      why: 'look at the cart',
      decidedBy: null,
      ready: false,
      lapsesAt: NOW + LAPSES_MS,
    });
    expect(ask(A, url(DEV), at(NOW + 5)).id).toBe(r.id);
    expect(ask(B, url(DEV), at(NOW + 5)).id).not.toBe(r.id);
    expect([...systemAskCounts(db, NOW + 9)]).toEqual([
      ['sys-a', 1],
      ['sys-b', 1],
    ]);
  });

  test('asked again while it waits for the app, it is that request too, and opens once', () => {
    const r = ask(A, url(DEV));
    answerRequest(db, r.id, { allow: true, remember: 'session' }, NOW);
    expect(ask(A, url(DEV), at(NOW + PACE_MS)).id).toBe(r.id);
    expect(workCount(db, NOW + PACE_MS)).toBe(1);
    claimWork(db, 'here', AUTO, NOW + PACE_MS);
    expect(ask(A, url(DEV), at(NOW + 2 * PACE_MS)).id).not.toBe(r.id);
  });

  test('no more than a few of a session wait at once', () => {
    for (let i = 0; i < WAITING_MAX; i++) ask(A, url(`${DEV}/${i}`));
    expect(askSystem(db, A, url(DEV), at())).toBeNull();
    expect(ask(B, url(DEV)).state).toBe('waiting');
  });

  test('lapses after twelve hours, or when its session ends, and cannot be allowed after', () => {
    const old = ask(A, url(DEV));
    const ended = ask(B, url(DEV));
    db.update(t.sessions).set({ status: 'ended' }).where(eq(t.sessions.id, 'sys-b')).run();
    // Told by the reads and the answer already, before anything is written down.
    expect(waitingRequests(db, NOW).map((r) => r.id)).toEqual([old.id]);
    expect(waitingRequests(db, NOW + LAPSES_MS)).toEqual([]);
    expect(answerRequest(db, ended.id, { allow: true }, NOW)).toBe('gone');
    expect(answerRequest(db, old.id, { allow: true }, NOW + LAPSES_MS)).toBe('gone');
    expect(settle(db, NOW + LAPSES_MS)).toBe(true);
    expect(requestById(db, old.id)?.state).toBe('lapsed');
    expect(requestById(db, ended.id)?.state).toBe('lapsed');
    expect(settle(db, NOW + LAPSES_MS)).toBe(false);
  });

  test('asked again soon after a no, it is refused without a question', () => {
    const r = ask(A, url(DEV));
    answerRequest(db, r.id, { allow: false }, NOW);
    expect(ask(A, url(DEV), at(NOW + 5))).toMatchObject({ state: 'refused', say: SAID_NO });
    expect(ask(A, url(`${DEV}/2`), at(NOW + 5)).state).toBe('waiting');
    expect(ask(B, url(DEV), at(NOW + 5)).state).toBe('waiting');
    expect(ask(A, url(DEV), at(NOW + NO_LASTS_MS)).state).toBe('waiting');
  });

  test('a session’s many push none of another’s off the record', () => {
    const other = ask(B, url(DEV));
    answerRequest(db, other.id, { allow: false }, NOW);
    for (let i = 1; i <= RECORD_EACH + 20; i++) ask(A, url('file:///x'), at(NOW + i));
    settle(db, NOW + 1000);
    expect(requestById(db, other.id)?.state).toBe('denied');
    const left = db.select().from(t.systemRequests).all();
    expect(left).toHaveLength(RECORD_EACH + 1);
  });

  test('allowed but not taken lapses too', () => {
    const r = ask(A, url(DEV));
    answerRequest(db, r.id, { allow: true }, NOW);
    expect(workCount(db, NOW)).toBe(1);
    expect(workCount(db, NOW + LAPSES_MS)).toBe(0);
    expect(claimWork(db, 'here', AUTO, NOW + LAPSES_MS)).toBeNull();
  });

  test('is decided once, and only its own session takes it back', () => {
    const r = ask(A, url(DEV));
    expect(cancelRequest(db, r.id, 'sys-b', NOW)).toBeNull();
    expect(answerRequest(db, r.id, { allow: false }, NOW)).toMatchObject({ state: 'denied' });
    expect(answerRequest(db, r.id, { allow: true }, NOW)).toBe('gone');
    expect(cancelRequest(db, r.id, 'sys-a', NOW)).toBeNull();
    expect(claimWork(db, 'here', AUTO, NOW)).toBeNull();
    const other = ask(A, url(`${DEV}/2`));
    expect(cancelRequest(db, other.id, 'sys-a', NOW)).toMatchObject({ state: 'cancelled' });
  });
});

describe('the allow list', () => {
  /** The owner's yes; the app takes it at once. */
  const allow = (r: SystemRequest, remember: 'once' | 'session' | 'project', now = NOW) => {
    const answered = answerRequest(db, r.id, { allow: true, remember }, now) as SystemRequest;
    claimWork(db, 'here', AUTO, now);
    return answered;
  };
  const LATER = NOW + PACE_MS;
  /** Whether it goes through without a question. */
  const passes = (...asked: Parameters<typeof ask>) => ask(...asked).state === 'allowed';

  test('once leaves no rule', () => {
    allow(ask(A, url(DEV)), 'once');
    expect(listRules(db, () => null, NOW)).toEqual([]);
    expect(passes(A, url(DEV), at(LATER))).toBe(false);
  });

  test('a session’s rule is that session’s, on that host and port, for that action', () => {
    allow(ask(A, url(DEV)), 'session');
    expect(passes(B, url(DEV), at(LATER))).toBe(false);
    for (const other of [
      'http://localhost:5174/cart',
      'http://localhost/cart',
      'http://localhost.example.com:5173/cart',
      'http://127.0.0.1:5173/cart',
      'http://xlocalhost:5173/',
    ]) {
      expect(passes(A, url(other), at(LATER))).toBe(false);
      settleAll();
    }
    expect(passes(A, { action: 'open-folder', place: 'editor' }, at(LATER))).toBe(false);
    expect(ask(A, url('http://localhost:5173/other?x=1'), at(LATER))).toMatchObject({
      state: 'allowed',
      decidedBy: 'rule',
      reach: 'session',
    });
  });
  const settleAll = () => db.sqlite.exec("DELETE FROM system_requests WHERE state = 'waiting'");

  test('http and https on their own ports are two', () => {
    expect(hostOf(new URL('https://github.com/a'))).toBe('github.com');
    expect(hostOf(new URL('https://github.com:443/a'))).toBe('github.com');
    expect(hostOf(new URL('http://github.com/a'))).toBe('github.com:80');
    expect(hostOf(new URL('http://github.com:443/a'))).toBe('github.com:443');
  });

  test('a project’s rule holds for its sessions; a session without one cannot leave it', () => {
    allow(ask(A, { action: 'open-folder', place: 'terminal' }), 'project');
    expect(passes(B, { action: 'open-folder', place: 'terminal' }, at(LATER))).toBe(true);
    expect(passes(B, { action: 'open-folder', place: 'editor' }, at(LATER))).toBe(false);
    expect(passes(C, { action: 'open-folder', place: 'terminal' }, at(LATER))).toBe(false);
    // Another checkout of the project is another folder.
    settleAll();
    const copy = { sessionId: 'sys-c', projectId: 'p-shop', root: `${shop}-2` };
    expect(passes(copy, { action: 'open-folder', place: 'terminal' }, at(LATER))).toBe(false);
    const none = ask(C, url(DEV));
    expect(answerRequest(db, none.id, { allow: true, remember: 'project' }, NOW)).toBe(
      'no-project',
    );
    expect(requestById(db, none.id)?.state).toBe('waiting');
  });

  test('a rule for a folder is for that folder, wherever a link in its place leads', () => {
    const other = join(dir, 'other');
    const link = join(dir, 'link');
    mkdirSync(join(other, 'src'), { recursive: true });
    writeFileSync(join(other, 'src/cart.ts'), '');
    symlinkSync(shop, link);
    for (const what of [
      { action: 'open-folder', place: 'editor' },
      { action: 'show-file', place: 'editor', target: 'src/cart.ts' },
    ] as const) {
      const first = ask(A, what, at(NOW, 'here', { folder: link }));
      expect(first.folder).toBe(shop);
      allow(first, 'session');
      expect(passes(A, what, at(LATER, 'away', { folder: shop }))).toBe(true);
      claimWork(db, 'away', AUTO, LATER);
      expect(passes(A, what, at(LATER, 'away', { folder: other }))).toBe(false);
      rmSync(link);
      symlinkSync(other, link);
      expect(passes(A, what, at(LATER, 'away', { folder: link }))).toBe(false);
      settleAll();
      rmSync(link);
      symlinkSync(shop, link);
    }
    rmSync(link);
  });

  test('revoked, the next ask is a question again; unused for thirty days, too', () => {
    allow(ask(A, url(DEV)), 'session');
    const [rule] = listRules(db, () => 'Cart', NOW);
    expect(rule).toMatchObject({
      fixed: 'localhost:5173',
      reach: 'session',
      name: 'Cart',
      uses: 1,
    });
    expect(revokeRule(db, rule?.id ?? '')).toBe(true);
    expect(revokeRule(db, rule?.id ?? '')).toBe(false);
    expect(passes(A, url(DEV), at(LATER))).toBe(false);
    settleAll();

    allow(ask(A, url(DEV)), 'session');
    const day = 24 * 60 * 60_000;
    expect(passes(A, url(DEV), at(NOW + 20 * day))).toBe(true);
    // Counted from the last use.
    expect(passes(A, url(DEV), at(NOW + 45 * day))).toBe(true);
    const gone = NOW + 45 * day + RULE_UNUSED_MS;
    expect(listRules(db, () => null, gone)).toEqual([]);
    expect(passes(A, url(DEV), at(gone))).toBe(false);
    settle(db, gone);
    expect(db.select().from(t.systemRules).all()).toEqual([]);
  });

  test('with the owner there one a minute opens; the rest wait, ready, and away none does', () => {
    allow(ask(A, url(DEV)), 'session');
    expect(passes(A, url(`${DEV}/1`), at(LATER))).toBe(true);
    const second = ask(A, url(`${DEV}/2`), at(LATER + 5));
    expect(second).toMatchObject({ state: 'waiting', ready: true });
    expect(passes(A, url(`${DEV}/3`), at(LATER + 6, 'away'))).toBe(true);
    expect(passes(A, url(`${DEV}/4`), at(LATER + 7 + PACE_MS))).toBe(true);
    // Pressed, it is allowed as any other.
    expect(allow(second, 'once', LATER + 9)).toMatchObject({ state: 'allowed', ready: false });
  });
});

describe('the work', () => {
  const allowed = (what: Parameters<typeof ask>[1], from = A) => {
    const r = ask(from, what);
    answerRequest(db, r.id, { allow: true }, NOW);
    return r.id;
  };

  test('is handed out once, the oldest first, with what was allowed and nothing else', () => {
    const first = allowed(url(DEV));
    const second = allowed({ action: 'open-folder', place: 'terminal' });
    const third = allowed({ action: 'show-file', place: 'editor', target: './src/cart.ts' });
    ask(B, url(DEV)); // waits
    const programs = { editor: 'zed', terminal: 'auto' };
    expect(claimWork(db, 'here', programs, NOW)).toEqual({
      id: first,
      action: 'open-url',
      address: DEV,
    });
    expect(claimWork(db, 'here', programs, NOW)).toEqual({
      id: second,
      action: 'open-folder',
      place: 'terminal',
      folder: shop,
      ...programs,
    });
    expect(claimWork(db, 'here', programs, NOW)).toEqual({
      id: third,
      action: 'show-file',
      place: 'editor',
      file: 'src/cart.ts',
      folder: shop,
      ...programs,
    });
    expect(claimWork(db, 'here', programs, NOW)).toBeNull();
    expect(workCount(db, NOW)).toBe(0);
  });

  test('is refused when another folder or file came in the place of what was allowed', () => {
    const cart = join(dir, 'cart');
    mkdirSync(cart);
    writeFileSync(join(cart, 'a.ts'), '');
    const yes = (what: Parameters<typeof ask>[1]) => {
      const r = ask(A, what, at(NOW, 'here', { folder: cart }));
      answerRequest(db, r.id, { allow: true }, NOW);
      return r.id;
    };
    const ids = [
      yes({ action: 'open-folder', place: 'files' }),
      yes({ action: 'show-file', place: 'files', target: 'a.ts' }),
    ];
    renameSync(cart, `${cart}-was`);
    symlinkSync(shop, cart);
    expect(claimWork(db, 'here', AUTO, NOW)).toBeNull();
    for (const id of ids) expect(requestById(db, id)).toMatchObject({ state: 'refused' });
  });

  test('ends once, by the app’s word or its silence', () => {
    const one = allowed(url(DEV));
    expect(endWork(db, one, { outcome: 'done' }, NOW)).toBe(false); // not taken yet
    claimWork(db, 'here', AUTO, NOW);
    expect(endWork(db, one, { outcome: 'failed', say: `No.\n${'x'.repeat(400)}` }, NOW)).toBe(true);
    expect(endWork(db, one, { outcome: 'done' }, NOW)).toBe(false);
    expect(requestById(db, one)).toMatchObject({ outcome: 'failed' });
    expect(requestById(db, one)?.say?.length).toBeLessThanOrEqual(200);
    const two = allowed(url(`${DEV}/2`));
    claimWork(db, 'here', AUTO, NOW);
    settle(db, NOW + SILENT_MS);
    expect(requestById(db, two)).toMatchObject({ state: 'allowed', outcome: 'failed' });
    expect(claimWork(db, 'here', AUTO, NOW + SILENT_MS)).toBeNull();
  });

  test('of a rule is held against the rule and the presence again as it is taken', () => {
    const r = ask(A, url(DEV));
    answerRequest(db, r.id, { allow: true, remember: 'session' }, NOW);
    claimWork(db, 'here', AUTO, NOW);
    const later = NOW + PACE_MS;
    // Let through while away, the app closed; the owner is back when it opens.
    const ids = [1, 2].map((n) => ask(A, url(`${DEV}/${n}`), at(later, 'away')).id);
    expect(claimWork(db, 'here', AUTO, later)?.id).toBe(ids[0] ?? '');
    expect(claimWork(db, 'here', AUTO, later + 1)).toBeNull();
    expect(requestById(db, ids[1] ?? '')).toMatchObject({ state: 'waiting', ready: true });
    // Its rule taken away meanwhile: a question again.
    const third = ask(A, url(`${DEV}/3`), at(later + PACE_MS + 1, 'away'));
    expect(third.state).toBe('allowed');
    revokeRule(db, listRules(db, () => null, later)[0]?.id ?? '');
    expect(claimWork(db, 'away', AUTO, later + PACE_MS + 2)).toBeNull();
    expect(requestById(db, third.id)).toMatchObject({ state: 'waiting', ready: false });
  });

  test('is refused when nobody is at the screen any more', () => {
    const r = allowed(url(DEV));
    expect(claimWork(db, 'nobody', AUTO, NOW)).toBeNull();
    expect(requestById(db, r)).toMatchObject({ state: 'refused', say: NO_SCREEN });
  });
});

describe('an action a session proposes', () => {
  const COMMAND = {
    action: 'propose' as const,
    target: 'Say it',
    kind: 'command',
    text: '/bin/echo\n{words}',
    args: [{ name: 'words', type: 'text' }],
    why: 'twice today',
  };
  const propose = (over: object = {}, context = at(), from: typeof A | typeof C = A) =>
    askSystem(db, from, { ...COMMAND, ...over }, context) as SystemRequest;

  test('waits with its whole text, and Save keeps it for no session', () => {
    // What it says of its own rights is not heard.
    const r = propose({ sessions: true, whileAway: true });
    expect(r).toMatchObject({ state: 'waiting', why: 'twice today' });
    const { action: _, target, why: __, ...runs } = COMMAND;
    expect(JSON.parse(r.target)).toEqual({ name: target, ...runs });
    expect(listSaved(db)).toEqual([]);
    const done = answerRequest(db, r.id, { allow: true, remember: 'project' }, NOW);
    expect(done).toMatchObject({ state: 'allowed', outcome: 'done', reach: 'once' });
    expect(done).toMatchObject({ say: 'Saved as “Say it”' });
    expect(listSaved(db)).toMatchObject([
      { name: 'Say it', ...runs, sessions: false, whileAway: false },
    ]);
    // Nothing for the app to do, and no rule.
    expect(workCount(db, NOW)).toBe(0);
    expect(claimWork(db, 'here', AUTO, NOW)).toBeNull();
    expect(listRules(db, () => null, NOW)).toEqual([]);
    expect(answerRequest(db, r.id, { allow: true }, NOW)).toBe('gone');
  });

  test('of a name another has is kept under one of its own', () => {
    addSaved(db, {
      name: 'say IT',
      kind: 'command',
      about: '',
      text: '/bin/date',
      args: [],
      sessions: true,
      whileAway: false,
    });
    answerRequest(db, propose().id, { allow: true }, NOW);
    expect(listSaved(db).map((one) => [one.name, one.sessions])).toEqual([
      ['say IT', true],
      ['Say it (2)', false],
    ]);
  });

  test('is refused before anyone is asked when it cannot be read, run or passed on', () => {
    const script = { kind: process.platform === 'darwin' ? 'applescript' : 'command', args: [] };
    const elsewhere = process.platform === 'darwin' ? 'dbus' : 'jxa';
    const call = 'session\na.b\n/a\na.b.C';
    for (const over of [
      { target: '' },
      { target: 'a\nb' },
      { kind: 'python' },
      { kind: elsewhere, args: [], text: elsewhere === 'dbus' ? call : '1' },
      { text: '/bin/echo' },
      { ...script, text: `/bin/echo\n${'a\n'.repeat(PROPOSED_LINES)}a` },
      { ...script, text: `/bin/echo\n${'a'.repeat(8000)}` },
      { ...script, text: '/bin/echo\n\u202Etxt' },
      { ...script, text: '/usr/bin/security\ndump-keychain' },
      { ...script, text: '/usr/bin/x\nkeystroke "a"' },
    ]) {
      expect(propose(over)).toMatchObject({ state: 'refused', decidedBy: 'vitrine' });
    }
    expect(propose({}, at(NOW, 'nobody')).say).toBe(NO_ACTIONS);
    expect(propose({}, at(NOW, 'here', { installed: false })).say).toBe(NO_ACTIONS);
    expect(waitingRequests(db, NOW)).toEqual([]);
  });

  test('has the limits of any other ask', () => {
    const first = propose();
    expect(propose().id).toBe(first.id);
    answerRequest(db, first.id, { allow: false }, NOW);
    expect(propose()).toMatchObject({ state: 'refused', say: SAID_NO });
    for (let n = 1; n <= WAITING_MAX; n++) expect(propose({ target: `More ${n}` })).not.toBeNull();
    expect(propose({ target: 'One too many' })).toBeNull();
    expect(ask(A, url(DEV))).toBeNull();
  });

  test('waits a week, and when its session has ended', () => {
    const r = propose();
    const page = ask(A, url(DEV));
    db.update(t.sessions).set({ status: 'ended' }).where(eq(t.sessions.id, 'sys-a')).run();
    settle(db, NOW + LAPSES_MS);
    expect(requestById(db, page.id)?.state).toBe('lapsed');
    expect(waitingRequests(db, NOW + LAPSES_MS).map((one) => one.id)).toEqual([r.id]);
    expect(systemAskCounts(db, NOW + LAPSES_MS).get('sys-a')).toBe(1);
    expect(r.lapsesAt).toBe(NOW + PROPOSAL_LAPSES_MS);
    settle(db, NOW + PROPOSAL_LAPSES_MS);
    expect(requestById(db, r.id)?.state).toBe('lapsed');
    // With its session's page removed there is nothing to say whose it was.
    const other = propose({}, at(), C);
    db.delete(t.sessions).where(eq(t.sessions.id, 'sys-c')).run();
    expect(waitingRequests(db, NOW).map((one) => one.id)).not.toContain(other.id);
  });
});
