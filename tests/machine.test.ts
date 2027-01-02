// What this computer is and whether its person is at it (docs/machine.md): the rules
// (src/core/machine.ts), what the system's tools print, the reads on fake runners
// (src/core/machine-reads.ts; no real ioreg, pmset or loginctl), the route and `vitrine presence`.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import {
  ADVICE,
  computerChoice,
  detectComputer,
  HERE_SECONDS,
  type MachineReads,
  machineDoctorLine,
  machineState,
  NEAR_SECONDS,
  NOTHING_READ,
  parseClamshell,
  parseConsole,
  parseHidIdle,
  parseInternalBattery,
  parseLidFile,
  parseLinger,
  parseLoginSessions,
  presenceLines,
  presenceWord,
  screenSession,
  sessionIdle,
} from '../src/core/machine.ts';
import {
  accountName,
  MachineReader,
  READS_KEPT_MS,
  readLinger,
  readMachine,
} from '../src/core/machine-reads.ts';
import type { Ran } from '../src/core/run.ts';
import { setSettings } from '../src/core/settings.ts';
import { machineRoutes } from '../src/server/machine-routes.ts';
import { inputAgo } from '../src/shared/machine-words.ts';
import type { MachineResponse, MachineState } from '../src/shared/types.ts';
import { forRuns, makeCli } from './run-cli.ts';

const reads = (r: Partial<MachineReads>): MachineReads => ({ ...NOTHING_READ, ...r });
/** Read, and has nothing: no battery, no lid, nobody at a screen. */
const BARE = reads({ battery: false, lid: 'none', screen: false });
const LAPTOP = reads({
  battery: true,
  lid: 'open',
  screen: true,
  idleSeconds: 12,
  locked: false,
  power: 'mains',
  batteryPercent: 81,
});

const ran = (out: string, code: number | null = 0): Ran => ({
  code,
  signal: null,
  out,
  err: '',
  stdout: Buffer.from(out),
  timedOut: false,
  failed: null,
});

// ------------------------------------------------------------------------------- the rules

describe('what this computer is, decided by itself', () => {
  test('a battery, a lid or a person logged in at its screen: their own', () => {
    expect(detectComputer(LAPTOP)).toEqual({ kind: 'own', why: 'battery' });
    expect(detectComputer({ ...BARE, lid: 'closed' })).toEqual({ kind: 'own', why: 'lid' });
    // A Mac mini or a desktop PC.
    expect(detectComputer({ ...BARE, screen: true })).toEqual({ kind: 'own', why: 'screen' });
  });

  test('none of them, or a container: a server', () => {
    expect(detectComputer(BARE)).toEqual({ kind: 'server', why: 'none' });
    expect(detectComputer({ ...LAPTOP, container: true })).toEqual({
      kind: 'server',
      why: 'container',
    });
  });

  test('what could not be read counts as their own, never as a server', () => {
    expect(detectComputer(NOTHING_READ)).toEqual({ kind: 'own', why: 'unread' });
    expect(detectComputer({ ...BARE, screen: null })).toEqual({ kind: 'own', why: 'unread' });
  });

  test('the setting decides over what was detected; anything else is auto', () => {
    expect(computerChoice({})).toBe('auto');
    expect(computerChoice({ thisComputer: 'server' })).toBe('server');
    expect(computerChoice({ thisComputer: 'desk' as 'own' })).toBe('auto');
    const at = { keptAwake: null, at: 1 };
    expect(machineState('server', LAPTOP, at)).toMatchObject({
      kind: 'server',
      detected: 'own',
      word: 'nobody',
      advice: ADVICE.nobody,
    });
    expect(machineState('own', BARE, at)).toMatchObject({
      kind: 'own',
      detected: 'server',
      word: 'unknown',
    });
  });
});

describe('the one word', () => {
  const word = (r: Partial<MachineReads>) => presenceWord('own', { ...LAPTOP, ...r });

  test('by the last input: here, near, away, each up to its limit', () => {
    expect(word({ idleSeconds: 0 })).toBe('here');
    expect(word({ idleSeconds: HERE_SECONDS })).toBe('here');
    expect(word({ idleSeconds: HERE_SECONDS + 1 })).toBe('near');
    expect(word({ idleSeconds: NEAR_SECONDS })).toBe('near');
    expect(word({ idleSeconds: NEAR_SECONDS + 1 })).toBe('away');
  });

  test('the screen locked: away at once, whatever was typed before', () => {
    expect(word({ locked: true, idleSeconds: 1 })).toBe('away');
    expect(word({ locked: true, idleSeconds: null })).toBe('away');
    expect(word({ locked: true, lid: 'closed', idleSeconds: 1 })).toBe('away');
  });

  test('the lid closed: here while somebody types at an outside keyboard, else away', () => {
    expect(word({ lid: 'closed', idleSeconds: 10 })).toBe('here');
    expect(word({ lid: 'closed', idleSeconds: HERE_SECONDS })).toBe('here');
    expect(word({ lid: 'closed', idleSeconds: HERE_SECONDS + 1 })).toBe('away');
    expect(word({ lid: 'closed', idleSeconds: 5 * 60 })).toBe('away');
    expect(word({ lid: 'open', idleSeconds: 5 * 60 })).toBe('near');
    // No time known, whatever the desktop says of itself.
    expect(word({ lid: 'closed', idleSeconds: null, idleHint: null })).toBe('away');
    expect(word({ lid: 'closed', idleSeconds: null, idleHint: false })).toBe('away');
  });

  test('a lid or a lock that is not known changes nothing', () => {
    expect(word({ lid: 'unknown', locked: null })).toBe('here');
    expect(word({ lid: 'none', locked: null, idleSeconds: 300 })).toBe('near');
  });

  test('with no time known, the desktop’s own word; with neither, unknown', () => {
    expect(word({ idleSeconds: null, idleHint: false })).toBe('here');
    expect(word({ idleSeconds: null, idleHint: true })).toBe('away');
    expect(word({ idleSeconds: null, idleHint: null })).toBe('unknown');
  });

  test('a server: nobody, whatever was read', () => {
    expect(presenceWord('server', LAPTOP)).toBe('nobody');
    expect(presenceWord('server', NOTHING_READ)).toBe('nobody');
  });
});

describe('the words printed', () => {
  const at = 1_800_000_000_000;

  test('vitrine presence: what it is, the person, the machine, the advice', () => {
    expect(presenceLines(machineState('auto', LAPTOP, { keptAwake: true, at }))).toEqual([
      "This computer: the person's own, detected: it has a battery",
      'The person: here, last input 12 s ago',
      'The machine: lid open, screen not locked, on power, battery 81%, kept awake by Vitrine',
      ADVICE.here,
    ]);
    // Nothing read: no line of the machine, and no time.
    expect(presenceLines(machineState('server', NOTHING_READ, { keptAwake: null, at }))).toEqual([
      'This computer: a server, set in Settings',
      'The person: nobody',
      ADVICE.nobody,
    ]);
  });

  test("the doctor's line has the same facts", () => {
    expect(machineDoctorLine(machineState('auto', LAPTOP, { keptAwake: null, at }))).toBe(
      "the person's own, detected: it has a battery; here, last input 12 s ago; lid open, screen not locked, on power, battery 81%",
    );
  });

  test('how long ago', () => {
    expect([0, 59, 60, 3599, 3600, 47 * 3600, 48 * 3600].map(inputAgo)).toEqual([
      '0 s ago',
      '59 s ago',
      '1 min ago',
      '59 min ago',
      '1 h ago',
      '47 h ago',
      '2 days ago',
    ]);
  });
});

// ------------------------------------------------------------- what the system's tools print

const HID = `+-o IOHIDSystem  <class IOHIDSystem, id 0x100000001, registered, matched, active, busy 0>
    {
      "HIDIdleTime" = 12381829458
    }
`;
const POWER_DOMAIN = (closed: 'Yes' | 'No') => `+-o IOPMrootDomain  <class IOPMrootDomain>
    {
      "AppleClamshellCausesSleep" = No
      "AppleClamshellState" = ${closed}
    }
`;
/** The registry's root with these login sessions at the console. */
const ROOT = (users: string, locked: 'Yes' | 'No' = 'No') => `+-o Root  <class IORegistryEntry>
    {
      "IOConsoleLocked" = ${locked}
      "IOConsoleUsers" = (${users})
    }
`;
const ME =
  '{"kCGSSessionOnConsoleKey"=Yes,"kCGSSessionUserNameKey"="me","kCGSessionLoginDoneKey"=Yes}';
const BATT = `Now drawing from 'AC Power'
 -InternalBattery-0 (id=1234)\t81%; charged; 0:00 remaining present: true
`;

describe("macOS's words", () => {
  test('the last input, from nanoseconds to whole seconds', () => {
    expect(parseHidIdle(HID)).toBe(12);
    expect(parseHidIdle('')).toBeNull();
  });

  test('the lid: open, closed, none on a Mac without one, unknown unread', () => {
    expect(parseClamshell(POWER_DOMAIN('No'))).toBe('open');
    expect(parseClamshell(POWER_DOMAIN('Yes'))).toBe('closed');
    expect(parseClamshell('+-o IOPMrootDomain  <class IOPMrootDomain>\n')).toBe('none');
    expect(parseClamshell('')).toBe('unknown');
  });

  test('who is at the screen, and whether it is locked', () => {
    expect(parseConsole(ROOT(ME))).toEqual({ screen: true, locked: false });
    expect(parseConsole(ROOT(ME, 'Yes'))).toEqual({ screen: true, locked: true });
    const locked = ME.replace('}', ',"CGSSessionScreenIsLocked"=Yes}');
    expect(parseConsole(ROOT(locked))).toEqual({ screen: true, locked: true });
    // Another account's session, locked behind the one on the screen, says nothing of it.
    const behind = locked.replace('OnConsoleKey"=Yes', 'OnConsoleKey"=No');
    expect(parseConsole(ROOT(`${behind},${ME}`))).toEqual({ screen: true, locked: false });
    // The login window: nobody.
    const loginWindow = '{"kCGSSessionOnConsoleKey"=Yes,"kCGSessionLoginDoneKey"=No}';
    expect(parseConsole(ROOT(loginWindow))).toEqual({ screen: false, locked: false });
    expect(parseConsole('+-o Root  <class IORegistryEntry>\n')).toEqual({
      screen: false,
      locked: null,
    });
    expect(parseConsole('')).toEqual({ screen: null, locked: null });
  });

  test('the built-in battery, not a UPS', () => {
    expect(parseInternalBattery(BATT)).toEqual({ battery: true, percent: 81 });
    expect(parseInternalBattery("Now drawing from 'AC Power'\n")).toEqual({
      battery: false,
      percent: null,
    });
    expect(
      parseInternalBattery("Now drawing from 'AC Power'\n -Back-UPS 700 (id=1)\t100%; charged\n"),
    ).toEqual({ battery: false, percent: null });
  });
});

const SESSIONS = `Remote=yes
Type=tty
Class=user
Active=yes
IdleHint=no
IdleSinceHint=0
LockedHint=no

Remote=no
Type=wayland
Class=user
Active=yes
IdleHint=yes
IdleSinceHint=1799999400000000
LockedHint=no
`;

describe("Linux's words", () => {
  test('the lid file', () => {
    expect(parseLidFile('state:      open\n')).toBe('open');
    expect(parseLidFile('state:      closed\n')).toBe('closed');
    expect(parseLidFile('')).toBe('unknown');
  });

  test('the session at the screen: not one over SSH, not the greeter', () => {
    const sessions = parseLoginSessions(SESSIONS);
    expect(sessions).toHaveLength(2);
    expect(screenSession(sessions)?.Type).toBe('wayland');
    expect(screenSession(sessions.slice(0, 1))).toBeNull();
    expect(screenSession([{ Class: 'greeter', Type: 'x11', Remote: 'no' }])).toBeNull();
  });

  test('idle since: at least that long; not idle: no time, only the desktop’s word', () => {
    const now = 1_800_000_000_000;
    const [, desk = {}] = parseLoginSessions(SESSIONS);
    expect(sessionIdle(desk, now)).toEqual({ idleSeconds: 600, idleHint: true, locked: false });
    expect(sessionIdle({ ...desk, IdleHint: 'no', LockedHint: 'yes' }, now)).toEqual({
      idleSeconds: null,
      idleHint: false,
      locked: true,
    });
    expect(sessionIdle({}, now)).toEqual({ idleSeconds: null, idleHint: null, locked: null });
  });
});

// ------------------------------------------------------------------------------- the reads

describe('lingering, without which the services stop at logout', () => {
  /** What `loginctl show-user` answers, on standard output or, failing, on standard error. */
  const asked = (out: string, err = '', platform = 'linux') => {
    const calls: string[][] = [];
    const run = async (argv: string[]): Promise<Ran> => {
      calls.push(argv);
      return { ...ran(out, err ? 1 : 0), err };
    };
    return { calls, read: () => readLinger({ run, platform, user: 'me' }) };
  };

  test('on, off, and not said', () => {
    expect(parseLinger('Linger=yes\n')).toBe(true);
    expect(parseLinger('Linger=no\n')).toBe(false);
    // An older logind's words and a newer one's, for an account with no session.
    for (const words of [
      'Failed to get user: User ID 1000 is not logged in or lingering',
      'Failed to get user: No user 1000 known or logged in',
    ]) {
      expect(parseLinger(words)).toBe(false);
    }
    expect(parseLinger('')).toBe(null);
    expect(parseLinger('Failed to connect to bus: No such file or directory')).toBe(null);
  });

  test('asked for the account by its name, or by its number where no name is known', () => {
    expect(accountName(() => ({ username: 'me', uid: 1000 }))).toBe('me');
    expect(accountName(() => ({ username: 'unknown', uid: 1000 }))).toBe('1000');
    const none = () => {
      throw new Error('no such user');
    };
    expect(accountName(none)).toBe(String(process.getuid?.()));
  });

  test("the doctor's line: what it means, and the one command where it is off", async () => {
    const on = asked('Linger=yes\n');
    expect(await on.read()).toBe(
      'on: the services of me keep running with nobody logged in, and start with the computer',
    );
    expect(on.calls[0]?.slice(1)).toEqual(['show-user', 'me', '-p', 'Linger']);
    const gone = asked('', 'Failed to get user: User ID 1000 is not logged in or lingering\n');
    for (const off of [asked('Linger=no\n'), gone]) {
      expect(await off.read()).toEndWith('sudo loginctl enable-linger me');
    }
  });

  test('no line without logind, and none on a Mac, where nothing is asked', async () => {
    expect(await asked('', 'Failed to connect to bus: No such file or directory').read()).toBe(
      null,
    );
    const mac = asked('Linger=no\n', '', 'darwin');
    expect(await mac.read()).toBe(null);
    expect(mac.calls).toEqual([]);
  });
});

describe('the reads', () => {
  /** A runner that answers by the first of these words its command line holds, and counts. */
  const runner = (answers: readonly (readonly [string, Ran])[]) => {
    const calls: string[][] = [];
    const run = async (argv: string[]): Promise<Ran> => {
      calls.push(argv);
      return answers.find(([word]) => argv.includes(word))?.[1] ?? ran('', 1);
    };
    return { calls, run };
  };

  test('macOS: three ioreg and one pmset, reading only', async () => {
    const { calls, run } = runner([
      ['IOHIDSystem', ran(HID)],
      ['IOPMrootDomain', ran(POWER_DOMAIN('No'))],
      ['Root', ran(ROOT(ME))],
      ['batt', ran(BATT)],
    ]);
    const mac = { platform: 'darwin', run, ioreg: '/fake/ioreg', pmset: '/fake/pmset' };
    expect(await readMachine(mac)).toEqual(LAPTOP);
    expect(calls.map((argv) => argv[0]).sort()).toEqual([
      '/fake/ioreg',
      '/fake/ioreg',
      '/fake/ioreg',
      '/fake/pmset',
    ]);
    expect(calls).toContainEqual(['/fake/pmset', '-g', 'batt']);
  });

  test('macOS: commands that fail leave everything unread, and nothing throws', async () => {
    const read = await readMachine({ platform: 'darwin', run: runner([]).run });
    expect(read).toEqual(NOTHING_READ);
    expect(presenceWord(detectComputer(read).kind, read)).toBe('unknown');
  });

  const linux = {
    platform: 'linux',
    now: () => 1_800_000_000_000,
    env: {},
    supplies: () => [],
    lid: () => 'none' as const,
    container: () => false,
    xprintidle: null,
  };

  test('Linux: a desktop PC is its person’s own, a machine reached over SSH a server', async () => {
    const list = ran('  3 1000 me   -     pts/0\n  5 1000 me   seat0 tty2\n');
    const desk = runner([
      ['list-sessions', list],
      ['show-session', ran(SESSIONS)],
    ]);
    const read = await readMachine({ ...linux, run: desk.run });
    expect(read).toMatchObject({ battery: false, screen: true, idleSeconds: 600, power: 'mains' });
    expect(detectComputer(read)).toEqual({ kind: 'own', why: 'screen' });
    expect(desk.calls[1]?.slice(1, 4)).toEqual(['show-session', '3', '5']);
    const ssh = runner([
      ['list-sessions', list],
      ['show-session', ran(SESSIONS.split('\n\n')[0] ?? '')],
    ]);
    expect(detectComputer(await readMachine({ ...linux, run: ssh.run })).kind).toBe('server');
    // No session at all.
    const none = runner([['list-sessions', ran('')]]);
    expect(detectComputer(await readMachine({ ...linux, run: none.run })).kind).toBe('server');
  });

  test('Linux: a laptop’s battery counts, a wireless mouse’s does not', async () => {
    const run = runner([['list-sessions', ran('')]]).run;
    const laptop = await readMachine({
      ...linux,
      run,
      supplies: () => [{ type: 'Battery\n', status: 'Discharging\n', capacity: '64\n' }],
    });
    expect(laptop).toMatchObject({ battery: true, batteryPercent: 64, power: 'battery' });
    const mouse = await readMachine({
      ...linux,
      run,
      supplies: () => [{ type: 'Battery\n', status: 'Discharging\n', scope: 'Device\n' }],
    });
    expect(mouse).toMatchObject({ battery: false, batteryPercent: null, power: 'mains' });
  });

  test('Linux: on X11 xprintidle knows the last input, where it is installed', async () => {
    const { run } = runner([
      ['list-sessions', ran('5 1000 me seat0 tty2\n')],
      ['show-session', ran('Remote=no\nType=x11\nClass=user\nActive=yes\nIdleHint=no\n')],
      ['/fake/xprintidle', ran('45210\n')],
    ]);
    const x11 = { ...linux, run, env: { DISPLAY: ':0' } };
    expect((await readMachine({ ...x11, xprintidle: '/fake/xprintidle' })).idleSeconds).toBe(45);
    expect(await readMachine(x11)).toMatchObject({ idleSeconds: null, idleHint: false });
  });

  test('without logind, or on another system, nothing is claimed', async () => {
    const linuxRead = await readMachine({ ...linux, run: runner([]).run });
    expect(detectComputer(linuxRead)).toEqual({ kind: 'own', why: 'unread' });
    expect(await readMachine({ platform: 'win32', run: runner([]).run })).toEqual(NOTHING_READ);
  });

  test("the server's reader: asked by many at once it reads once, again after five seconds", async () => {
    let now = 1_000;
    let count = 0;
    const reader = new MachineReader(
      async () => {
        count += 1;
        return LAPTOP;
      },
      () => now,
    );
    const [one, two] = await Promise.all([reader.read(), reader.read()]);
    expect(one).toEqual({ at: 1_000, reads: LAPTOP });
    expect(two).toEqual(one);
    now += READS_KEPT_MS - 1;
    await reader.read();
    expect(count).toBe(1);
    now += 1;
    expect((await reader.read()).at).toBe(now);
    expect(count).toBe(2);
    const failing = new MachineReader(() => Promise.reject(new Error('no')));
    expect((await failing.read()).reads).toEqual(NOTHING_READ);
  });
});

// ----------------------------------------------------------------- the route and the command

describe('GET /api/machine', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-machine-'));
  process.env.VITRINE_HOME = join(dir, 'data');
  const db = open();
  afterAll(() => {
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('answers what was read, by the setting as it is now', async () => {
    const app = new Hono();
    machineRoutes(app, db, {
      reader: new MachineReader(
        async () => LAPTOP,
        () => 7,
      ),
    });
    const ask = async (): Promise<MachineState> => {
      const res = await app.request('/api/machine');
      expect(res.status).toBe(200);
      return ((await res.json()) as MachineResponse).machine;
    };
    expect(await ask()).toEqual({
      choice: 'auto',
      kind: 'own',
      detected: 'own',
      why: 'battery',
      word: 'here',
      idleSeconds: 12,
      lid: 'open',
      locked: false,
      power: 'mains',
      batteryPercent: 81,
      keptAwake: false,
      advice: ADVICE.here,
      at: 7,
    });
    setSettings(db, { thisComputer: 'server' });
    expect(await ask()).toMatchObject({ kind: 'server', detected: 'own', word: 'nobody' });
  });
});

describe('vitrine presence', () => {
  const cli = makeCli('vitrine-presence-', 'presence-session');
  afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
  // On a Mac the command reads this fake; on Linux the machine the test runs on, which the
  // setting below overrides.
  const ioreg = join(cli.home, 'fake-ioreg');
  writeFileSync(ioreg, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // No server answers on this port: what keeps the computer awake is not known then.
  const env = { VITRINE_IOREG_BIN: ioreg, VITRINE_PMSET_BIN: ioreg, VITRINE_PORT: '9' };

  test(
    'inside a session: the lines, --word, --json, and both at once refused',
    async () => {
      const word = await cli.run(['presence', '--word'], { env });
      expect(word.code).toBe(0);
      expect(['here', 'near', 'away', 'nobody', 'unknown']).toContain(word.out.trim());
      const from = await cli.run(['presence', '--from'], { env });
      expect([from.code, from.out]).toEqual([0, 'unknown\n']);
      expect((await cli.run(['presence', '--from', '--json'], { env })).code).toBe(2);
      const set = await cli.run(['settings', 'set', 'thisComputer', 'server'], {
        env: { CLAUDE_CODE_SESSION_ID: '' },
      });
      expect(set.code).toBe(0);
      const lines = await cli.run(['presence'], { env });
      expect(lines.code).toBe(0);
      expect(lines.out).toStartWith('This computer: a server, set in Settings\nThe person: nobody');
      expect(lines.out.trimEnd()).toEndWith(ADVICE.nobody);
      const json = await cli.run(['presence', '--json'], { env });
      expect(JSON.parse(json.out)).toMatchObject({
        choice: 'server',
        word: 'nobody',
        keptAwake: null,
      });
      expect((await cli.run(['presence', '--json', '--word'], { env })).code).toBe(2);
    },
    forRuns(5),
  );
});
