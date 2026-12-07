// `vitrine slot ...`: the heavy slot (src/core/slot.ts) from a shell. Every command works with
// no server running: the state is a file the hook, these commands and the server share.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../core/db.ts';
import { claudeDir } from '../core/paths.ts';
import {
  describeHold,
  REAP_EVERY_MS,
  Slot,
  type SlotState,
  span,
  type Who,
  whoIs,
} from '../core/slot.ts';
import { readConfig, writeConfig } from '../core/slot-config.ts';
import { slotNames, slotView, viewSessions } from '../core/slot-view.ts';
import { installedHooks } from '../hooks/settings.ts';
import type { SlotResponse } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';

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
  return slotView(state, slot.config(), known, slot.deps.now());
}

const say = (text: string) => console.log(`heavy slot: ${text}`);

function statusLines(v: SlotResponse): string[] {
  const lines = [
    `heavy slot: ${v.enabled ? 'on' : 'off (vitrine slot on, then vitrine hooks install)'}`,
  ];
  const h = v.holder;
  if (!h) lines.push('  free');
  else {
    let held = `  held by ${h.name} (session ${h.session.slice(0, 8)}) for ${span(v.now - h.since)}`;
    if (h.phrase) held += `, took it for ${h.phrase}`;
    if (h.processes > 0)
      held += `, ${h.processes} process${h.processes === 1 ? '' : 'es'} recorded`;
    if (h.server) held += `, dev server up, last active ${span(v.now - h.lastActive)} ago`;
    if (h.keptForever) held += ', kept until released';
    else if (h.keptUntil) {
      held += `, kept until ${new Date(h.keptUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    }
    lines.push(held);
  }
  v.queue.forEach((w, i) => {
    lines.push(
      `  queue ${i + 1}: ${w.name} (session ${w.session.slice(0, 8)}), waiting ${span(v.now - w.since)}`,
    );
  });
  return lines;
}

async function status(input: Input): Promise<void> {
  const slot = new Slot();
  try {
    await slot.reap({ force: true });
    const v = view(slot, slot.state());
    if (input.flag('json')) console.log(JSON.stringify(v, null, 2));
    else console.log(statusLines(v).join('\n'));
  } finally {
    slot.close();
  }
}

async function queue(input: Input): Promise<void> {
  const slot = new Slot();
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
  const slot = new Slot();
  let ticket: number | null = null;
  const leave = () => {
    if (ticket === null) return;
    try {
      slot.dequeue(ticket);
    } catch {
      // the next pass drops a waiter whose process is gone
    }
    ticket = null;
  };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(signal, () => {
      leave();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
  try {
    ticket = slot.enqueue(who, process.pid);
    let told = 0;
    for (;;) {
      if (slot.reapDue()) await slot.reap();
      const tried = slot.take(ticket, who);
      if (tried.take !== 'waiting') {
        ticket = null;
        say(tried.text);
        return;
      }
      if (input.flag('no-wait')) {
        leave();
        say(tried.text.replace(/^waiting; /, ''));
        process.exitCode = 3;
        return;
      }
      if (Date.now() - told >= 60_000) {
        say(tried.text);
        told = Date.now();
      }
      await Bun.sleep(pollMs());
    }
  } finally {
    leave();
    slot.close();
  }
}

async function release(input: Input): Promise<void> {
  const who = me(input);
  const force = input.flag('force');
  const slot = new Slot();
  try {
    const done = await slot.release(force ? null : who, force ? 'forced' : 'by its session');
    if (!done.released) {
      if (!done.holder) say('already free');
      else {
        say(
          `${describeHold(done.holder, slot.state().runs, slot.deps.now())}. It is not held by ` +
            'this session; nothing released (--force releases it whoever holds it).',
        );
        process.exitCode = 1;
      }
      return;
    }
    const n = done.stopped.length;
    say(n > 0 ? `released (${n} process${n === 1 ? '' : 'es'} stopped)` : 'released');
  } finally {
    slot.close();
  }
}

async function keep(input: Input): Promise<void> {
  const raw = input.str('minutes');
  const slot = new Slot();
  try {
    let minutes: number | null = slot.config().limits.keepMinutes;
    if (raw === 'forever') minutes = null;
    else if (raw !== undefined) {
      minutes = Number(raw);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60) {
        die('slot keep: whole minutes from 1 to 10080, or forever');
      }
    }
    const kept = slot.keep(minutes);
    if (!kept) {
      say('free, so there is nothing to keep. Start the dev server first.');
      process.exitCode = 1;
      return;
    }
    say(
      `${describeHold(kept, slot.state().runs, slot.deps.now())}. The reaper and the time cap ` +
        'are paused until then; `vitrine slot unkeep` resumes them.',
    );
  } finally {
    slot.close();
  }
}

function unkeep(): void {
  const slot = new Slot();
  try {
    const hold = slot.unkeep();
    say(`${describeHold(hold, slot.state().runs, slot.deps.now())}. The reaper is active again.`);
  } finally {
    slot.close();
  }
}

function toggle(on: boolean): void {
  const config = readConfig();
  if (config.enabled !== on) writeConfig({ ...config, enabled: on });
  const file = join(claudeDir(), 'settings.json');
  let hooked = false;
  try {
    hooked = installedHooks(readFileSync(file, 'utf8')).includes('PreToolUse');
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
    summary: 'Who holds the heavy slot, since when, kept or not, and who waits',
    details: [
      'One heavy process at a time on this machine: a dev server, an end-to-end run, a test run, ' +
        'a build or an install (the patterns are in Settings, or <data>/slot/config.json). While ' +
        '"Coordinate heavy commands" is on, a hook before every shell command of every Claude ' +
        'Code session grants the slot when it is free and refuses a heavy command while another ' +
        'session holds it. A pass of the reaper runs first.',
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
    summary: "Free the heavy slot and stop what was recorded for this session's hold",
    details: [
      'Run it as soon as the dev server or tests are no longer needed. It stops the process ' +
        'groups Vitrine recorded for the hold (the shells Claude Code started for its heavy ' +
        'commands and what they started), nothing else. Subagents never release: the hold is ' +
        "their session's. Another session's hold is left alone unless --force.",
    ],
    options: [
      SESSION_OPTION,
      { name: 'force', type: 'boolean', help: 'release it whoever holds it' },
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
        'number, for the keep time in the configuration (120 minutes unless changed).',
    ],
    args: [{ name: 'minutes', count: '?', help: 'minutes from now, or forever' }],
    examples: ['vitrine slot keep', 'vitrine slot keep 240', 'vitrine slot keep forever'],
    run: keep,
  },
  {
    name: 'slot unkeep',
    group: 'slot',
    summary: 'Let the reaper end the hold again',
    run: unkeep,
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
