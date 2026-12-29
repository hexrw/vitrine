// The owner's saved actions (src/core/saved-actions.ts): what is saved and what is not, and why; the
// values, which never become part of a text; what is never offered to a session; the examples; and
// what a change takes away from sessions, which were allowed one text and no other.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { checkStatement } from '../src/core/data.ts';
import { open } from '../src/core/db.ts';
import {
  addSaved,
  CHANGED,
  changeSaved,
  checkDraft,
  checkWhatRuns,
  fixedOf,
  hashOf,
  kindsOn,
  listSaved,
  NAME_TAKEN,
  NOT_OFFERED,
  neverForSessions,
  offeredActions,
  readValues,
  removeSaved,
  savedById,
  testWork,
  workFor,
} from '../src/core/saved-actions.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession } from '../src/core/store.ts';
import {
  type AskContext,
  answerRequest,
  askSystem,
  claimWork,
  endWork,
  listRules,
  PACE_MS,
  RUNS_A_MINUTE,
  requestById,
  WAITING_MAX,
  YES_LASTS_MS,
} from '../src/core/system-requests.ts';
import { runsShell, SAVED_STARTERS } from '../src/shared/saved-actions.ts';
import { ruleWords, systemReach, systemTarget } from '../src/shared/system-words.ts';
import type { PresenceWord, SavedAction, SavedDraft, SystemRequest } from '../src/shared/types.ts';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vsaved-')));
process.env.VITRINE_HOME = join(dir, 'data');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = 1_800_000_000_000;
const A = { sessionId: 'saved-a', projectId: 'p-shop', root: dir };
const HELLO: SavedDraft = {
  name: 'Say hello',
  kind: 'applescript',
  about: 'Greets someone.',
  text: 'on run argv\n\treturn "Hello " & item 1 of argv\nend run',
  args: [{ name: 'to', type: 'text' }],
  sessions: true,
  whileAway: false,
};
const command = (text: string, args: SavedDraft['args'] = []) =>
  checkWhatRuns({ kind: 'command', text, args });
const dbus = (values: string, args: SavedDraft['args'] = []) =>
  checkWhatRuns({ kind: 'dbus', text: `session\na.b\n/a/b\na.b.C\n${values}`, args });
const X: SavedDraft['args'] = [{ name: 'x', type: 'text' }];

const save = (more: Partial<SavedDraft> = {}): SavedAction => {
  const action = addSaved(db, { ...HELLO, ...more }, NOW);
  if (typeof action === 'string') throw new Error(action);
  return action;
};
const context = (word: PresenceWord, now = NOW): AskContext => ({
  word,
  installed: true,
  own: { port: 4747, names: [] },
  folder: null,
  now,
});
const asks = (
  target = 'Say hello',
  values: unknown = { to: 'World' },
  { word = 'here' as PresenceWord, now = NOW } = {},
): SystemRequest => {
  const asked = { action: 'run' as const, target, values, why: 'x' };
  const request = askSystem(db, A, asked, context(word, now));
  if (!request) throw new Error('too many wait');
  return request;
};
const PROGRAMS = { editor: 'auto', terminal: 'auto' };

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM system_requests; DELETE FROM system_rules; DELETE FROM system_actions',
  );
  ensureSession(db, A.sessionId, { cwd: dir });
  db.update(t.sessions).set({ status: 'busy' }).where(eq(t.sessions.id, A.sessionId)).run();
});

describe('what is saved', () => {
  test('a name, a kind, a text and at most three inputs, and nothing for sessions unless ticked', () => {
    const { sessions: _, whileAway: __, ...bare } = HELLO;
    expect(checkDraft(bare)).toEqual({ ...HELLO, sessions: false });
    expect(checkDraft({ ...HELLO, sessions: 'yes' })).toMatchObject({ sessions: false });
    // Only what sessions may ask for can run for one while the owner is away.
    expect(checkDraft({ ...HELLO, sessions: false, whileAway: true })).toMatchObject({
      whileAway: false,
    });
    for (const [more, why] of [
      [{ name: ' ' }, 'needs a name'],
      [{ name: 'a\nb' }, 'one line'],
      [{ name: 'pay\u202Elairt' }, 'one line'],
      [{ name: '--help' }, 'minus'],
      [{ name: 'x'.repeat(61) }, 'at most 60'],
      [{ kind: 'shell' }, 'one of: applescript'],
      [{ kind: 'constructor' }, 'one of: applescript'],
      [{ text: ' \n' }, 'no text'],
      [{ text: 'x'.repeat(16_001) }, 'at most 16000'],
      [{ args: [1, 2, 3, 4].map((n) => ({ name: `a${n}`, type: 'text' })) }, 'at most 3'],
      [{ args: [{ name: 'to' }] }, 'What is to?'],
      [{ args: [{ name: 'a b', type: 'text' }] }, 'one word'],
      [{ args: [...HELLO.args, ...HELLO.args] }, 'Two inputs are named to'],
      [{ text: 'return 1' }, 'on run argv'],
      [{ kind: 'jxa', text: 'return 1' }, 'function run(argv)'],
      [{ kind: 'shortcut', text: 'a\nb' }, 'one line'],
      [{ kind: 'shortcut', text: '-h' }, 'minus'],
    ] as const) {
      expect([more, checkDraft({ ...HELLO, ...more })]).toEqual([
        more,
        expect.stringContaining(why),
      ]);
    }
    for (const none of [null, 7, 'x', []]) expect(typeof checkDraft(none)).toBe('string');
  });

  test('a command is a program and its arguments, one to a line, and an input is one of them', () => {
    expect(command('/usr/bin/say\n--rate\n{x}\n', X)).toMatchObject({
      text: '/usr/bin/say\n--rate\n{x}',
    });
    expect(command('{x}\nb', X)).toContain('program is written out');
    expect(command('echo\n\nb')).toContain('line is empty');
    expect(command('echo\n[{x}]', X)).toContain('without brackets');
    // A line that only holds an input is no input: it is handed on as it stands, and the input is
    // then used nowhere.
    expect(command('echo\nhello {x}', X)).toBe('No line is {x}, one of its inputs.');
    expect(command('echo\n{y}', X)).toBe('{y} is not one of its inputs.');
  });

  test('an input never becomes the text a program runs', () => {
    for (const text of [
      'sh\n-c\n{x}',
      '/bin/bash\n-lc\n{x}',
      '/usr/bin/env\nzsh\n-c\n{x}',
      'python3\n-c\n{x}',
      'perl\n-e\n{x}',
      'node\n--eval\n{x}',
      'osascript\n-e\n{x}',
      'sh\n-c\n--\n{x}',
      'bash\n-c\n-e\n{x}',
      'env\n-S\n{x}',
      '/usr/bin/env\n-S\nsh -c\n{x}',
      'awk\n{x}',
      '/usr/bin/awk\n-F\n,\n{x}\n/tmp/a',
      'env\nawk\n{x}',
    ]) {
      expect([text, command(text, X)]).toEqual([text, expect.stringContaining('program’s text')]);
    }
    expect(command('sh\n-c\necho "$1"\nsh\n{x}', X)).toMatchObject({ kind: 'command' });
    expect(command('ping\n-c\n{x}', X)).toMatchObject({ kind: 'command' });
    expect(command('awk\n{print $1}\n{x}', X)).toMatchObject({ kind: 'command' });
    expect(command('awk\n-f\n/tmp/a.awk\n{x}', X)).toMatchObject({ kind: 'command' });
  });

  test('a D-Bus call names all it calls, and its values are written or inputs', () => {
    expect(dbus('{x}\n[{x}]\n@a{sv} {}\nint32 -1', X)).toMatchObject({ kind: 'dbus' });
    expect(dbus('-1')).toContain('int32 -1');
    expect(dbus('{y}', X)).toContain('{y}');
    const call = (text: string) => checkWhatRuns({ kind: 'dbus', text, args: X });
    expect(call('starter\na.b\n/a\na.b.C\n{x}')).toContain('session or system');
    expect(call('session\n--help\n/a\na.b.C\n{x}')).toContain('name on the bus');
    expect(call('session\na.b\na\na.b.C\n{x}')).toContain('path');
    expect(call('session\na.b\n/a\n--dest=x\n{x}')).toContain('method');
    expect(call('session\n{x}\n/a\na.b.C')).toContain('written out');
  });

  test('two have two names, whatever their case; what runs decides the hash', () => {
    const one = save();
    expect(addSaved(db, { ...HELLO, name: 'SAY hello' })).toBe(NAME_TAKEN);
    const other = save({ name: 'Another' });
    expect(changeSaved(db, other.id, { ...HELLO, name: 'say Hello' })).toBe(NAME_TAKEN);
    expect(other.hash).toBe(one.hash);
    for (const more of [
      { text: `${HELLO.text}\n-- x` },
      { kind: 'jxa' as const },
      { args: [{ name: 'to', type: 'path' as const }] },
      { args: [{ name: 'too', type: 'text' as const }] },
    ]) {
      expect(hashOf({ ...HELLO, ...more })).not.toBe(one.hash);
    }
    expect(listSaved(db).map((action) => action.name)).toEqual(['Another', 'Say hello']);
    expect(changeSaved(db, 'gone', HELLO)).toBeNull();
    expect([removeSaved(db, one.id), removeSaved(db, one.id)]).toEqual([true, false]);
  });

  test('each kind runs where it can', () => {
    expect(kindsOn('darwin')).toEqual(['applescript', 'jxa', 'shortcut', 'command']);
    expect(kindsOn('linux')).toEqual(['dbus', 'command']);
  });
});

describe('the values', () => {
  const of = (type: string, value: unknown, kind = 'applescript') =>
    readValues({ kind, args: [{ name: 'x', type }] } as never, { x: value });

  test('are held to their types', () => {
    for (const [type, good, bad] of [
      ['text', ['', '-x', 'a\n"b"\\', "it's"], [7, null, undefined, 'a\0b', 'x'.repeat(2001)]],
      ['number', ['0', '-12'], ['', '1.5', '1e3', 'x', '0x1', ' 1']],
      ['yes-no', ['yes', 'no'], ['', 'maybe', 'y']],
      ['path', ['/', '/tmp/a b'], ['', 'a', '~/a', './a', '/a\nb']],
      ['file-url', ['/tmp'], ['file:///tmp', 'tmp']],
    ] as const) {
      for (const value of good) expect(of(type, value)).toEqual([['x', value]]);
      for (const value of bad)
        expect([type, value, typeof of(type, value)]).toEqual([type, value, 'string']);
    }
    expect(of('yes-no', 'TRUE')).toEqual([['x', 'yes']]);
  });

  test('cannot pass for an option of a command', () => {
    for (const type of ['text', 'number']) expect(typeof of(type, '-1', 'command')).toBe('string');
    expect(typeof of('number', '-1', 'dbus')).toBe('string');
    expect(of('text', '-1', 'dbus')).toEqual([['x', '-1']]);
  });

  test('are all there, and no others', () => {
    expect(readValues(HELLO, {})).toBe('It needs to: a text.');
    expect(readValues(HELLO, { to: 'a', cc: 'b' })).toBe('It takes: to.');
    expect(readValues({ ...HELLO, args: [] }, { to: 'a' })).toBe('It takes no input.');
  });

  test('stand beside the text, which is the same whatever they are', () => {
    const value = '" & (do shell script "id") & "';
    expect(workFor(HELLO, [['to', value]], true)).toEqual({
      kind: 'applescript',
      text: HELLO.text,
      args: [{ name: 'to', type: 'text', value }],
      session: true,
    });
  });

  test('are made up for a try, and only then', () => {
    const { kind, text, args } = HELLO;
    expect(testWork({ kind, text, args })).toMatchObject({
      session: false,
      args: [{ name: 'to', value: 'Example "text", with quotes' }],
    });
    expect(testWork({ kind, text, args, values: { to: 'me' } })).toMatchObject({
      args: [{ value: 'me' }],
    });
    expect(testWork({ kind, text: '', args })).toBe('It has no text yet.');
  });
});

describe('the examples', () => {
  test('each can be saved as it is, runs where it says, and is offered to no session', () => {
    expect(listSaved(db)).toEqual([]);
    for (const { on, ...draft } of SAVED_STARTERS) {
      expect(checkDraft(draft)).toEqual(draft);
      expect(kindsOn(on === 'mac' ? 'darwin' : 'linux')).toContain(draft.kind);
      expect([draft.sessions, draft.whileAway]).toEqual([false, false]);
      // The owner may tick it.
      expect(neverForSessions(draft)).toBeNull();
      expect(typeof testWork(draft)).toBe('object');
    }
    const on = (system: string) => SAVED_STARTERS.filter((one) => one.on === system).length;
    expect([on('mac'), on('linux')]).toEqual([3, 2]);
  });

  test('each script closes what it opens', () => {
    for (const { text } of SAVED_STARTERS.filter((one) => one.kind === 'applescript')) {
      const open: string[] = [];
      for (const line of text.split('\n').map((each) => each.trim())) {
        if (line.startsWith('end ')) expect(open.pop()).toBe(line.slice(4));
        else if (/^(on|tell) /.test(line)) open.push(line.startsWith('on ') ? 'run' : 'tell');
      }
      expect(open).toEqual([]);
    }
  });
});

describe('a session', () => {
  test('hears the names of those marked for it, and what they take', () => {
    save();
    save({ name: 'Private', sessions: false });
    expect(offeredActions(db)).toEqual([{ name: 'Say hello', args: HELLO.args }]);
    expect(JSON.stringify(offeredActions(db))).not.toContain('Hello "');
  });

  test('cannot read their table', () => {
    for (const sql of ['SELECT text FROM system_actions', 'select * from "SYSTEM_ACTIONS"']) {
      expect(checkStatement(sql, undefined, true)).toEqual({
        error: expect.stringContaining('vitrine system list'),
      });
      expect(checkStatement(sql)).not.toHaveProperty('error');
    }
  });

  test('is told the same of one that is not marked and one that is not there', () => {
    save({ name: 'Private', sessions: false });
    for (const name of ['Private', 'Nothing', '']) {
      expect(asks(name)).toMatchObject({ state: 'refused', say: NOT_OFFERED });
    }
  });

  test('never asks for one that types, clicks or is about passwords', () => {
    for (const text of [
      'tell application "System Events" to keystroke "a"',
      'tell application "System Events" to key code 36',
      'tell application "system events"\nclick button 1\nend tell',
      "Application('System Events').keyCode(36)",
      'xdotool\nkey\nReturn',
      'do shell script "x" with administrator privileges',
      'sudo\nreboot',
      '/usr/bin/security\nfind-generic-password',
      'tell application "System Settings" to activate',
      'run script (item 1 of argv)',
      'function run(argv) { return eval(argv[0]) }',
    ]) {
      expect([text, neverForSessions({ text })]).toEqual([
        text,
        expect.stringContaining('You can still run it.'),
      ]);
    }
    expect(neverForSessions({ text: 'display dialog "click OK"' })).toBeNull();
    const typing = { ...HELLO, text: `${HELLO.text}\n-- keystroke` };
    expect(checkDraft(typing)).toContain('types or clicks');
    expect(checkDraft({ ...typing, sessions: false })).toMatchObject({ sessions: false });
    // Marked by other means, it is still not there for one.
    addSaved(db, typing);
    expect(offeredActions(db)).toEqual([]);
    expect(asks()).toMatchObject({ state: 'refused', say: NOT_OFFERED });
  });

  test('never asks for a script that hands what it is given to a shell as it is', () => {
    const text = (rest: string) => `on run argv\n\tdo shell script "open " & ${rest}\nend run`;
    const raw = { ...HELLO, text: text('item 1 of argv') };
    expect(checkDraft(raw)).toContain('quoted form of');
    expect(checkDraft({ ...raw, sessions: false })).toMatchObject({ text: raw.text });
    expect(checkDraft({ ...raw, text: raw.text.replace('do shell', 'do  shell ¬\n') })).toContain(
      'quoted form of',
    );
    const quoted = text('quoted form of (item 1 of argv)');
    expect(checkDraft({ ...raw, text: quoted })).toMatchObject({ sessions: true });
    // With no input there is nothing to hand on.
    expect(checkDraft({ ...raw, text: text('"x"'), args: [] })).toMatchObject({ sessions: true });
    const jxa = 'function run(argv) { app.doShellScript("open " + argv[0]) }';
    expect(checkDraft({ ...raw, kind: 'jxa', text: jxa })).toContain('quoted form of');
    expect([quoted, jxa, HELLO.text].map(runsShell)).toEqual([true, true, false]);
  });

  test('asks for a command only when that names its program by its whole path', () => {
    const say = { ...HELLO, kind: 'command' as const, text: 'say\n{to}' };
    expect(checkDraft(say)).toContain('whole path');
    expect(checkDraft({ ...say, sessions: false })).toMatchObject({ text: say.text });
    expect(checkDraft({ ...say, text: '/usr/bin/env\nsay\n{to}' })).toContain('whole path');
    expect(checkDraft({ ...say, text: '/usr/bin/say\n{to}' })).toMatchObject({ sessions: true });
    addSaved(db, say);
    expect(offeredActions(db)).toEqual([]);
  });

  test('asks with values the owner reads whole', () => {
    const action = save();
    const request = asks('say HELLO', { to: 'a "b"\n-c' });
    expect(request).toMatchObject({ state: 'waiting', place: null, folder: '' });
    expect(request.fixed).toBe(fixedOf(action));
    expect(systemTarget(request)).toBe('Say hello (to: "a \\"b\\"\\n-c")');
    expect(asks('Say hello', {})).toMatchObject({ state: 'refused', say: 'It needs to: a text.' });
    for (const hidden of ['a\u202Eb', 'a\u200Bb', 'a\u2028b', 'a\rb']) {
      expect(asks('Say hello', { to: hidden }).say).toContain('cannot be seen');
    }
  });

  test('gets one run, with the values it asked for and the text that was there', () => {
    save();
    const { id } = asks();
    answerRequest(db, id, { allow: true }, NOW);
    expect(claimWork(db, 'here', PROGRAMS, NOW)).toEqual({
      id,
      action: 'run',
      kind: 'applescript',
      text: HELLO.text,
      args: [{ name: 'to', type: 'text', value: 'World' }],
      session: true,
    });
    expect(claimWork(db, 'here', PROGRAMS, NOW)).toBeNull();
    const output = `Hello World ${'x'.repeat(500)}`;
    expect(endWork(db, id, { outcome: 'done', output }, NOW + 5)).toBe(true);
    expect(requestById(db, id)?.say).toHaveLength(200);
    expect(listSaved(db)[0]?.lastRun).toMatchObject({ at: NOW + 5, outcome: 'done' });
    expect(endWork(db, id, { outcome: 'done', output }, NOW + 6)).toBe(false);
  });
});

describe('what was allowed of a saved action', () => {
  const allow = (remember: 'session' | 'project') => {
    const request = asks();
    answerRequest(db, request.id, { allow: true, remember }, NOW);
    claimWork(db, 'here', PROGRAMS, NOW);
    return request;
  };
  const rules = () => listRules(db, () => 'Shop', NOW);

  test('holds for its present text, with any values', () => {
    save();
    const request = allow('project');
    expect(systemReach(request)).toBe('run “Say hello”, with any input');
    expect(rules().map(ruleWords)).toEqual([
      'Sessions of Shop may run “Say hello”, with any input',
    ]);
    expect(asks('Say hello', { to: 'you' })).toMatchObject({ state: 'allowed', decidedBy: 'rule' });
  });

  test('is gone with a change to the text, and what waits of the old one with it', () => {
    const action = save();
    allow('session');
    const waits = asks('Say hello', { to: 'you' }, { word: 'away' });
    expect(waits.state).toBe('waiting');
    // Another name or another line about it runs the same.
    changeSaved(db, action.id, { ...HELLO, name: 'Greet', about: 'x' }, NOW);
    expect(rules().map(ruleWords)).toEqual(['The session “Shop” may run “Greet”, with any input']);
    changeSaved(db, action.id, { ...HELLO, text: `${HELLO.text}\n-- 2` }, NOW);
    expect(rules()).toEqual([]);
    expect(requestById(db, waits.id)).toMatchObject({ state: 'refused', say: CHANGED });
    expect(asks()).toMatchObject({ state: 'waiting', ready: false });
  });

  test('holds for the files it names as they are, and not once one is changed', () => {
    const script = join(dir, 'deploy.sh');
    const made = join(dir, 'made-later.sh');
    for (const draft of [
      { kind: 'command', text: `${script}\n{to}` },
      { kind: 'command', text: `/bin/sh\n${script}\n--with=${made}\n{to}` },
      {
        kind: 'applescript',
        text: `on run argv\n\tdo shell script "${script} " & quoted form of (item 1 of argv)\nend run`,
      },
    ] as const) {
      writeFileSync(script, 'echo 1');
      const action = save(draft);
      allow('session');
      expect(asks('Say hello', { to: 'you' })).toMatchObject({ state: 'allowed' });
      writeFileSync(script, 'echo 2');
      // What was let through and not taken yet goes with it.
      expect(claimWork(db, 'here', PROGRAMS, NOW)).toBeNull();
      expect(asks('Say hello', { to: 'me' })).toMatchObject({ state: 'waiting', ready: false });
      expect(rules().map(ruleWords)[0]).toContain('gone or was changed');
      writeFileSync(script, 'echo 1');
      expect(asks('Say hello', { to: 'all' })).toMatchObject({ state: 'allowed' });
      if (draft.text.includes(made)) {
        writeFileSync(made, '');
        expect(asks('Say hello', { to: 'none' })).toMatchObject({ state: 'waiting' });
      }
      removeSaved(db, action.id, NOW);
      db.sqlite.exec('DELETE FROM system_requests');
    }
  });

  test('is gone when it is no longer offered, or removed', () => {
    const action = save();
    allow('session');
    changeSaved(db, action.id, { ...HELLO, sessions: false }, NOW);
    expect(rules()).toEqual([]);
    changeSaved(db, action.id, HELLO, NOW);
    allow('session');
    removeSaved(db, action.id, NOW);
    expect(rules()).toEqual([]);
    expect(asks()).toMatchObject({ state: 'refused', say: NOT_OFFERED });
  });

  test('is not run in another text, however that came into the store', () => {
    const action = save();
    const { id } = asks();
    answerRequest(db, id, { allow: true }, NOW);
    db.update(t.systemActions)
      .set({ text: 'on run argv\nend run' })
      .where(eq(t.systemActions.id, action.id))
      .run();
    expect(claimWork(db, 'here', PROGRAMS, NOW)).toBeNull();
    expect(requestById(db, id)).toMatchObject({ state: 'refused', say: CHANGED });
  });

  test('runs at once while they are there, and while they are away only where they said so', () => {
    const action = save();
    allow('session');
    const at = (word: PresenceWord, to: string) => asks('Say hello', { to }, { word }).state;
    expect([at('here', '1'), at('unknown', '2'), at('away', '3')]).toEqual([
      'allowed',
      'allowed',
      'waiting',
    ]);
    changeSaved(db, action.id, { ...HELLO, whileAway: true }, NOW);
    expect(at('away', '4')).toBe('allowed');
    expect(at('nobody', '5')).toBe('refused');
    // Allowed while they were there and taken after they left.
    changeSaved(db, action.id, HELLO, NOW);
    expect(claimWork(db, 'away', PROGRAMS, NOW)).toBeNull();
    expect(savedById(db, action.id)?.lastRun).toBeNull();
  });

  test('a yes to one run lasts a while once they left, and as long as they are there', () => {
    save();
    const said = () => {
      const { id } = asks();
      answerRequest(db, id, { allow: true }, NOW);
      return id;
    };
    const late = NOW + YES_LASTS_MS;
    const id = said();
    expect(claimWork(db, 'away', PROGRAMS, late)).toBeNull();
    expect(requestById(db, id)).toMatchObject({ state: 'waiting', ready: false, decidedBy: null });
    said();
    expect(claimWork(db, 'away', PROGRAMS, late - 1)?.id).toBe(id);
    const again = said();
    expect(claimWork(db, 'here', PROGRAMS, late)?.id).toBe(again);
  });

  test('runs a few times a minute, and what comes after that waits, ready', () => {
    save();
    allow('session');
    const states = Array.from({ length: RUNS_A_MINUTE }, (_, i) => {
      const { state } = asks('Say hello', { to: `${i}` });
      claimWork(db, 'here', PROGRAMS, NOW);
      return state;
    });
    expect(states).toEqual(states.map(() => 'allowed'));
    const more = asks('Say hello', { to: 'more' });
    expect(more).toMatchObject({ state: 'waiting', ready: true });
    const later = { now: NOW + PACE_MS };
    expect(asks('Say hello', { to: 'later' }, later).state).toBe('allowed');
  });

  test('no more than a few of a session wait at once', () => {
    save();
    for (let i = 0; i < WAITING_MAX; i++) asks('Say hello', { to: `${i}` });
    expect(() => asks('Say hello', { to: 'one more' })).toThrow('too many wait');
  });
});
