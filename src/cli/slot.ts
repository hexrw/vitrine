// `vitrine slot ...`: the heavy slot (src/core/slot.ts) from a shell. Every command works with
// no server running: the state is a file the hook, these commands and the server share.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../core/db.ts';
import { lastLoad } from '../core/load-file.ts';
import { claudeDir, dbPath } from '../core/paths.ts';
import { rest } from '../core/rest.ts';
import { getSettings } from '../core/settings.ts';
import {
  commandDeps,
  describeHold,
  describeSlots,
  REAP_EVERY_MS,
  runsOf,
  Slot,
  type SlotState,
  span,
  type Who,
  whoIs,
} from '../core/slot.ts';
import { MAX_COUNT, parseCount, readConfig, writeConfig } from '../core/slot-config.ts';
import { countReason, RULE } from '../core/slot-count.ts';
import { slotNames, slotView, viewSessions } from '../core/slot-view.ts';
import { waitTurn } from '../core/slot-wait.ts';
import { tellHeld } from '../core/start-held.ts';
import { followSlot } from '../hooks/follow-settings.ts';
import { slotHooked } from '../hooks/settings.ts';
import { LEVEL_WORD, loadNumbers } from '../shared/load-words.ts';
import type { MachineLoad, SlotHistoryEvent, SlotHolder, SlotResponse } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { refuseInSession } from './common.ts';

/** How often a waiting `acquire` tries again; tests make it short. */
const pollMs = () => Number(process.env.VITRINE_SLOT_POLL_MS) || 2000;

/**
 * Who runs the command: --session, else the Claude session it runs in, else the shell it was
 * typed in (manual-<pid>), whose end ends a hold it took.
 */
function me(input: Input): Who {
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (sid && (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid))) {
    die(`not a usable session id: ${JSON.stringify(sid)} (letters, digits, - _ and . only)`);
  }
  const session = sid || `manual-${process.ppid}`;
  return whoIs(session, process.cwd(), sid ? null : process.ppid);
}

/** The slot as the page shows it, names from the store when it opens. */
function view(slot: Slot, state: SlotState): SlotResponse {
  let sqlite = null;
  try {
    sqlite = open().sqlite;
  } catch {
    sqlite = null;
  }
  const known = slotNames(sqlite, viewSessions(state));
  sqlite?.close();
  return slotView(state, slot.config(), known, slot.deps.now(), slot.count());
}

const say = (text: string) => console.log(`heavy slot: ${text}`);

/** "held by api (session 1a2b3c4d) for 12m, took it for a build, kept until 14:30". */
function heldLine(h: SlotHolder, now: number): string {
  let held = `held by ${h.name} (session ${h.session.slice(0, 8)}) for ${span(now - h.since)}`;
  if (h.phrase) held += `, took it for ${h.phrase}`;
  if (h.processes > 0) held += `, ${h.processes} process${h.processes === 1 ? '' : 'es'} recorded`;
  if (h.server) held += `, dev server up, last active ${span(now - h.lastActive)} ago`;
  if (h.keptForever) held += ', kept until released';
  else if (h.keptUntil) {
    held += `, kept until ${new Date(h.keptUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return held;
}

/** "1 slot (automatic: ...)"; with more: "2 of 3 slots held (automatic: ...)". */
function countLine(v: SlotResponse): string {
  const count = v.count;
  const n = count?.value ?? 1;
  const why = count ? ` (${countReason(count)})` : '';
  const holders = v.holders ?? (v.holder ? [v.holder] : []);
  if (n <= 1 && holders.length <= 1) return `1 slot${why}`;
  const over = holders.length > n ? `; no new hold until fewer than ${n} hold` : '';
  return `${holders.length} of ${n} slots held${why}${over}`;
}

export function statusLines(v: SlotResponse): string[] {
  const lines = [
    `heavy slot: ${v.enabled ? 'on' : 'off (vitrine slot on, then vitrine hooks install)'}; ${countLine(v)}`,
  ];
  const n = v.count?.value ?? 1;
  const holders = v.holders ?? (v.holder ? [v.holder] : []);
  if (n <= 1 && holders.length <= 1) {
    const [h] = holders;
    lines.push(h ? `  ${heldLine(h, v.now)}` : '  free');
  } else {
    const last = Math.max(n, ...holders.map((h) => h.slot ?? 1));
    for (let slot = 1; slot <= last; slot++) {
      const h = holders.find((x) => (x.slot ?? 1) === slot);
      if (h || slot <= n) lines.push(`  slot ${slot}: ${h ? heldLine(h, v.now) : 'free'}`);
    }
  }
  v.queue.forEach((w, i) => {
    lines.push(
      `  queue ${i + 1}: ${w.name} (session ${w.session.slice(0, 8)}), waiting ${span(v.now - w.since)}`,
    );
  });
  for (const e of droppedLately(v)) {
    lines.push(
      `  dropped: ${e.name} (session ${e.session?.slice(0, 8)}), stopped asking ${span(v.now - e.at)} ago`,
    );
  }
  return lines;
}

/** The sessions dropped from the queue in the last hour that neither wait again nor hold a slot. */
export function droppedLately(v: SlotResponse): SlotHistoryEvent[] {
  const seen = new Set([...v.queue, ...(v.holders ?? [])].map((x) => x.session));
  return v.history.filter((e) => {
    if (e.what !== 'dropped' || !e.session || seen.has(e.session)) return false;
    seen.add(e.session);
    return v.now - e.at < 3600_000;
  });
}

/** "the machine is critical: load 31 over 1 min ..."; nothing while no server says. */
export function machineLines(load: MachineLoad | null): string[] {
  if (!load?.level) return [];
  const held = load.heldSince === null ? '' : '; no new hold is given and nothing starts by itself';
  return [`  the machine is ${LEVEL_WORD[load.level]}: ${loadNumbers(load)}${held}`];
}

async function status(input: Input): Promise<void> {
  const slot = new Slot({ deps: commandDeps() });
  try {
    await slot.measure({ fresh: true });
    await slot.reap({ force: true });
    const v = view(slot, slot.state());
    const load = lastLoad();
    if (input.flag('json')) console.log(JSON.stringify(load ? { ...v, load } : v, null, 2));
    else console.log([...statusLines(v), ...machineLines(load)].join('\n'));
  } finally {
    slot.close();
  }
}

async function queue(input: Input): Promise<void> {
  const slot = new Slot({ deps: commandDeps() });
  try {
    await slot.reap();
    const v = view(slot, slot.state());
    if (input.flag('json')) {
      console.log(JSON.stringify(v.queue, null, 2));
      return;
    }
    if (v.queue.length === 0) console.log('nobody waits for the heavy slot');
    v.queue.forEach((w, i) => {
      console.log(
        `${i + 1}. ${w.name} (session ${w.session.slice(0, 8)}), waiting ${span(v.now - w.since)}`,
      );
    });
  } finally {
    slot.close();
  }
}

async function acquire(input: Input): Promise<void> {
  const who = me(input);
  const slot = new Slot({ deps: commandDeps() });
  if (slot.config().count === 'auto') await slot.measure();
  const place: { ticket: number | null } = { ticket: null };
  const leave = () => {
    if (place.ticket === null) return;
    try {
      slot.dequeue(place.ticket);
    } catch {
      // the next pass drops a waiter whose process is gone
    }
    place.ticket = null;
  };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(signal, () => {
      leave();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
  try {
    place.ticket = slot.enqueue(who, process.pid);
    const got = await waitTurn({
      slot,
      who,
      pid: process.pid,
      place,
      once: input.flag('no-wait'),
      pollMs: pollMs(),
      now: Date.now,
      rest,
      say,
      held: (gate) => {
        if (gate.why === 'load') tellHeld(open(), gate, `the heavy slot, for ${who.label}`);
      },
    });
    if (got.take !== 'waiting') {
      say(got.text);
      return;
    }
    leave();
    say(got.text.replace(/^waiting; /, ''));
    process.exitCode = 3;
  } finally {
    leave();
    slot.close();
  }
}

async function release(input: Input): Promise<void> {
  const who = me(input);
  const force = input.flag('force');
  const slot = new Slot({ deps: commandDeps() });
  try {
    const done = await slot.release(
      force ? { all: true } : { session: who.session },
      force ? 'forced' : 'by its session',
    );
    if (!done.released) {
      if (!done.holder) say('already free');
      else {
        const state = slot.state();
        const count = slot.count().value;
        say(
          count <= 1 && state.holds.length <= 1
            ? `${describeHold(done.holder, runsOf(state.runs, done.holder), slot.deps.now())}. It ` +
                'is not held by this session; nothing released (--force releases it whoever holds it).'
            : `${describeSlots(state.holds, state.runs, count, slot.deps.now())}. None is held by ` +
                'this session; nothing released (--force releases every hold).',
        );
        process.exitCode = 1;
      }
      return;
    }
    const n = done.stopped.length;
    const stopped = n > 0 ? ` (${n} process${n === 1 ? '' : 'es'} stopped)` : '';
    const holds = done.holders.length;
    say(holds > 1 ? `released ${holds} holds${stopped}` : `released${stopped}`);
  } finally {
    slot.close();
  }
}

async function keep(input: Input): Promise<void> {
  const raw = input.str('minutes');
  const who = me(input);
  const slot = new Slot({ deps: commandDeps() });
  try {
    let minutes: number | null = slot.config().limits.keepMinutes;
    if (raw === 'forever') minutes = null;
    else if (raw !== undefined) {
      minutes = Number(raw);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60) {
        die('slot keep: whole minutes from 1 to 10080, or forever');
      }
    }
    const kept = slot.keep(minutes, { session: who.session, orOnly: true });
    if (!kept) {
      say(
        slot.state().holds.length === 0
          ? 'free, so there is nothing to keep. Start the dev server first.'
          : 'this session holds none of the slots, so there is nothing of its own to keep. Run ' +
              'it in the session whose dev server should stay up, or with --session <its id>.',
      );
      process.exitCode = 1;
      return;
    }
    say(
      `${describeHold(kept, runsOf(slot.state().runs, kept), slot.deps.now())}. The reaper and ` +
        'the time cap are paused until then; `vitrine slot unkeep` resumes them.',
    );
  } finally {
    slot.close();
  }
}

function unkeep(input: Input): void {
  const who = me(input);
  const slot = new Slot({ deps: commandDeps() });
  try {
    const hold = slot.unkeep({ session: who.session, orOnly: true });
    const runs = hold ? runsOf(slot.state().runs, hold) : [];
    say(`${describeHold(hold, runs, slot.deps.now())}. The reaper is active again.`);
  } finally {
    slot.close();
  }
}

/** The slot's settings are the owner's, as its routes are; a session takes and frees its own hold. */
const ownersSlot = (what: string) =>
  refuseInSession(`${what} is a setting`, 'Settings, Heavy commands', 'vitrine slot');

/** `vitrine slot count [auto|N]`: how many may hold a slot at once; set it, or show it. */
async function count(input: Input): Promise<void> {
  const raw = input.str('count');
  if (raw !== undefined) ownersSlot('the number of heavy slots');
  const slot = new Slot({ deps: commandDeps() });
  try {
    if (raw !== undefined) {
      const setting = parseCount(raw);
      if (setting === null) die(`slot count: auto, or a whole number from 1 to ${MAX_COUNT}`);
      const config = readConfig();
      if (config.count !== setting) writeConfig({ ...config, count: setting });
    }
    await slot.measure({ fresh: true });
    const now = slot.count();
    if (input.flag('json')) {
      console.log(JSON.stringify(now, null, 2));
      return;
    }
    const holds = slot.state().holds.length;
    const lines = [
      `${now.value} at a time (${countReason(now)})`,
      ...(now.setting === 'auto' ? [`the rule: ${RULE}`] : []),
      ...(now.auto && now.setting !== 'auto'
        ? [`automatic would give ${now.auto.value} on this machine`]
        : []),
      ...(holds > now.value
        ? [
            `${holds} hold one now: nobody is stopped, and no new hold is granted until fewer than ${now.value} hold`,
          ]
        : []),
    ];
    say(lines.join('\n  '));
  } finally {
    slot.close();
  }
}

function toggle(on: boolean): void {
  ownersSlot('“Coordinate heavy commands”');
  const config = readConfig();
  if (config.enabled !== on) {
    writeConfig({ ...config, enabled: on });
    // The instructions' line about the slot follows (src/hooks/follow-settings.ts).
    const settings = existsSync(dbPath()) ? getSettings(open()) : {};
    for (const line of followSlot(on, settings)) console.error(line);
  }
  const file = join(claudeDir(), 'settings.json');
  let hooked = false;
  try {
    hooked = slotHooked(readFileSync(file, 'utf8'));
  } catch {
    hooked = false;
  }
  if (on) {
    say(
      hooked
        ? 'on'
        : 'on. Run `vitrine hooks install` to add its hooks to Claude Code (until then nothing is coordinated).',
    );
  } else {
    say(hooked ? 'off. Run `vitrine hooks install` to take its hooks out of Claude Code.' : 'off');
  }
}

const SESSION_OPTION = {
  name: 'session',
  type: 'string' as const,
  metavar: 'ID',
  help: 'the session (default: $CLAUDE_CODE_SESSION_ID, else this shell)',
};

export const SLOT: CommandSpec[] = [
  {
    name: 'slot status',
    group: 'slot',
    summary: 'How many heavy slots, who holds each, since when, kept or not, and who waits',
    details: [
      'A limited number of heavy processes at a time on this machine (one unless `vitrine slot ' +
        'count` says more): a dev server, an end-to-end run, a test run, a build or an install ' +
        '(the patterns are in Settings, or <data>/slot/config.json). While "Coordinate heavy ' +
        'commands" is on, a hook before every shell command of every Claude Code session grants ' +
        'a slot while one is free and refuses a heavy command once every slot is held by other ' +
        'sessions. A pass of the reaper runs first. The last line says how loaded this machine is: ' +
        'while it is critical no session is given a slot it does not hold yet.',
    ],
    options: [{ name: 'json', type: 'boolean', help: 'the state as JSON' }],
    examples: ['vitrine slot status', 'vitrine slot status --json'],
    run: status,
  },
  {
    name: 'slot queue',
    group: 'slot',
    summary: 'The sessions waiting for the heavy slot, in the order they get it',
    options: [{ name: 'json', type: 'boolean', help: 'the queue as JSON' }],
    run: queue,
  },
  {
    name: 'slot acquire',
    group: 'slot',
    summary:
      'Wait for the heavy slot (run it in the background); exit 0 once this session holds it',
    details: [
      'Joins the queue and waits for its turn, then holds the slot for this session (subagents ' +
        'share it). Run it with run_in_background: true after the hook refused a heavy command, ' +
        `carry on with light work, and rerun the command once it exits. Tries every ${pollMs() / 1000} s; ` +
        `a reaper pass runs at most every ${REAP_EVERY_MS / 1000} s. Exit 3 with --no-wait when ` +
        'the slot is not free now.',
    ],
    options: [
      SESSION_OPTION,
      { name: 'no-wait', type: 'boolean', help: 'take it only if free now; exit 3 otherwise' },
    ],
    examples: ['vitrine slot acquire', 'vitrine slot acquire --no-wait'],
    run: acquire,
  },
  {
    name: 'slot release',
    group: 'slot',
    summary: "Free this session's heavy slot and stop what was recorded for its hold",
    details: [
      'Run it as soon as the dev server or tests are no longer needed. It stops the process ' +
        'groups Vitrine recorded for the hold (the shells Claude Code started for its heavy ' +
        'commands and what they started), nothing else. Subagents never release: the hold is ' +
        "their session's. Other sessions' holds are left alone unless --force, which releases " +
        "every hold (--session <id> releases that session's only).",
    ],
    options: [
      SESSION_OPTION,
      { name: 'force', type: 'boolean', help: 'release every hold, whoever holds it' },
    ],
    examples: ['vitrine slot release'],
    run: release,
  },
  {
    name: 'slot keep',
    group: 'slot',
    summary: 'Keep the hold and its dev server up: pauses the reaper and the time cap',
    details: [
      'For when the owner wants to look at or click through something on the server. Without a ' +
        'number, for the keep time in the configuration (120 minutes unless changed). Keeps this ' +
        "session's hold, or the only hold there is.",
    ],
    args: [{ name: 'minutes', count: '?', help: 'minutes from now, or forever' }],
    options: [SESSION_OPTION],
    examples: ['vitrine slot keep', 'vitrine slot keep 240', 'vitrine slot keep forever'],
    run: keep,
  },
  {
    name: 'slot unkeep',
    group: 'slot',
    summary: 'Let the reaper end the hold again',
    options: [SESSION_OPTION],
    run: unkeep,
  },
  {
    name: 'slot count',
    group: 'slot',
    summary: 'How many heavy commands may run at once: show it, or set it (auto or a number)',
    details: [
      `auto (the default) works it out from the machine: ${RULE}. A number from 1 to ` +
        `${MAX_COUNT} sets it by hand. More slots let heavy commands run side by side; on a ` +
        'small machine that is how memory runs out and everything slows down. Lowering it ' +
        'stops nobody: no new hold is granted until fewer hold than the count.',
    ],
    args: [{ name: 'count', count: '?', help: 'auto, or a number' }],
    options: [{ name: 'json', type: 'boolean', help: 'the count and the machine as JSON' }],
    examples: ['vitrine slot count', 'vitrine slot count 2', 'vitrine slot count auto'],
    run: count,
  },
  {
    name: 'slot on',
    group: 'slot',
    summary: 'Turn on "Coordinate heavy commands" (then: vitrine hooks install)',
    run: () => toggle(true),
  },
  {
    name: 'slot off',
    group: 'slot',
    summary: 'Turn it off (then: vitrine hooks install takes its hooks out)',
    run: () => toggle(false),
  },
];
