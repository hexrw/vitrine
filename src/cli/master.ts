// `vitrine master`: the master's stop switch from a terminal (docs/master.md, "Acting on events").
//   master status [--json]     master off     master on
// Off and On go through the server's one function (src/server/master/switch.ts) on the store, so
// they work with or without the server running; a running server stops an answer being written
// within seconds of Off (its events read). On brings back what Master acts was before Off. Inside
// a Claude Code session On is refused: turning the master on is the owner's alone. Exit codes: 0
// done, 2 refused, 1 otherwise.
import { open } from '../core/db.ts';
import { getSettings } from '../core/settings.ts';
import { checkInLine, checkInStatus } from '../server/master/checkin-log.ts';
import {
  actsOf,
  EVENTS_PER_DAY,
  EVENTS_PER_HOUR,
  eventsSince,
  switchActs,
} from '../server/master/switch.ts';
import { settingOf } from '../shared/settings-registry.ts';
import { clockText } from '../shared/time-format.ts';
import type { MasterActs } from '../shared/types.ts';
import { CliError, type CommandSpec, type Input } from './args.ts';

const insideSession = () => !!(process.env.CLAUDE_CODE_SESSION_ID || process.env.VITRINE_TERMINAL);

/** A level's name, as Settings shows it. */
function actsLabel(acts: MasterActs): string {
  const def = settingOf('masterActs');
  const options = def?.type === 'choice' ? def.options : [];
  return options.find((o) => o.value === acts)?.label ?? acts;
}

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

function status(input: Input): void {
  const db = open();
  try {
    const settings = getSettings(db);
    const now = Date.now();
    const out = {
      master: settings.master !== false,
      acts: actsOf(db),
      events: {
        hour: eventsSince(db, now - 3_600_000),
        perHour: settings.masterEventsPerHour ?? EVENTS_PER_HOUR,
        today: eventsSince(db, startOfDay(now)),
        perDay: settings.masterEventsPerDay ?? EVENTS_PER_DAY,
      },
      checkIns: checkInStatus(db, now),
    };
    if (input.flag('json')) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    console.log(`Master acts: ${actsLabel(out.acts)}`);
    if (!out.master) console.log('The master itself is off (Settings, Master).');
    if (out.acts === 'events') {
      const e = out.events;
      console.log(
        `Entries on events: ${e.hour} of ${e.perHour} this hour, ${e.today} of ${e.perDay} today`,
      );
    }
    const prefs = { timeFormat: settings.timeFormat ?? null };
    console.log(checkInLine(out.checkIns, (ms) => clockText(ms, prefs)));
  } finally {
    db.sqlite.close();
  }
}

function toggle(on: boolean): void {
  if (on && insideSession()) {
    throw new CliError(
      'only the owner turns the master on: with the switch in the Master page’s header, or with vitrine master on outside a Claude Code session',
      2,
    );
  }
  const db = open();
  try {
    const done = switchActs(db, on, Date.now());
    if (!on) {
      const stale =
        done.staled === 1 ? '1 open card went stale' : `${done.staled} open cards went stale`;
      console.log(
        done.was === 'off'
          ? `Master acts was off already; ${stale}.`
          : `Master acts: Off (it was ${actsLabel(done.was)}); ${stale}. vitrine master on brings it back.`,
      );
      return;
    }
    console.log(
      done.was === 'off'
        ? `Master acts: ${actsLabel(done.acts)}`
        : `Master acts is on already: ${actsLabel(done.acts)}`,
    );
  } finally {
    db.sqlite.close();
  }
}

export const MASTER: CommandSpec[] = [
  {
    name: 'master status',
    group: 'run',
    summary: 'Show Master acts (Off, When spoken to, Also on events) and its entries on events',
    options: [{ name: 'json', type: 'boolean', help: 'as JSON' }],
    examples: ['vitrine master status', 'vitrine master status --json'],
    run: status,
  },
  {
    name: 'master off',
    group: 'run',
    summary: 'The stop switch: the master answers nothing, its open cards go stale',
    details: [
      'A running server stops the answer being written within seconds. Send as mine still types ' +
        'your own words. vitrine master on brings back what it was.',
    ],
    run: () => toggle(false),
  },
  {
    name: 'master on',
    group: 'run',
    summary: 'Master acts back to what it was before Off (When spoken to when nothing says)',
    details: ['Refused inside a Claude Code session: turning the master on is the owner’s alone.'],
    run: () => toggle(true),
  },
];
