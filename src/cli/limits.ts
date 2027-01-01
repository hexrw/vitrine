// `vitrine limits` (docs/usage.md, "The Limits screen"): every Claude subscription known here, a line
// each: how it stands in a word, the share used of its windows and when they reset, how old that is.
// From the readings Vitrine keeps and the account switcher's file: it asks nobody and changes
// nothing, so a session may run it too. `vitrine usage` has the forecasts and what waits.
import { open } from '../core/db.ts';
import { timePrefs } from '../core/reminders.ts';
import { getSettings } from '../core/settings.ts';
import {
  agoText,
  type LimitsNow,
  planLimitsLine,
  readLimitsNow,
  resetClock,
  WARN_AT,
} from '../server/limits.ts';
import {
  activeNow,
  activeWord,
  HOW_TO_READ,
  limitStateOf,
  limitsOverviewOf,
  overviewWords,
  stateWhy,
  stateWord,
} from '../shared/limit-state.ts';
import { hasReset } from '../shared/plan-accounts.ts';
import type { TimePrefs } from '../shared/time-format.ts';
import type { PlanLimitsAccount, PlanLimitWindow } from '../shared/types.ts';
import type { CommandSpec, Input } from './args.ts';

type Read = Pick<LimitsNow, 'accounts' | 'unread' | 'activeReadAt' | 'from'>;
interface Opts {
  warnAt: number;
  now: number;
  prefs?: TimePrefs;
}

const NAMES: Partial<Record<PlanLimitWindow['kind'], string>> = {
  'five-hour': '5-hour window',
  weekly: 'week',
};

/** "5-hour window 41%, resets at 15:00". */
function windowText(w: PlanLimitWindow, time: (at: number) => string, now: number): string {
  const name = NAMES[w.kind] ?? (w.kind === 'weekly-model' ? `week of ${w.label}` : w.label);
  if (hasReset(w, now)) return `${name} 0%, has reset since`;
  const resets = w.resetsAt === null ? '' : `, resets at ${time(w.resetsAt)}`;
  return `${name} ${Math.round(w.usedPercent)}%${resets}`;
}

const sourceText = (a: PlanLimitsAccount, now: number): string =>
  a.source === 'file'
    ? `from the account switcher’s file, ${agoText(a.readAt, now)}`
    : `read ${agoText(a.readAt, now)} by Claude Code`;

/** The lines `vitrine limits` prints: all of them in one, then one per subscription. */
export function limitLines(d: Read, o: Opts): string[] {
  const time = (at: number) => resetClock(at, o.now, o.prefs);
  const overview = limitsOverviewOf(d.accounts, d.unread.length, o);
  return [
    overviewWords(overview, time),
    ...d.accounts.map((a) => {
      const state = limitStateOf(a, o);
      const active = a.active ? ` (${activeWord(d.activeReadAt, o.now)})` : '';
      const why = stateWhy(state);
      const said = [
        why ? `${stateWord(state, time)}, ${why}` : stateWord(state, time),
        ...a.windows.map((w) => windowText(w, time, o.now)),
        sourceText(a, o.now),
      ];
      return `${a.label ?? 'an unnamed account'}${active}: ${said.join('; ')}`;
    }),
    ...d.unread.map(
      (u) =>
        `${u.label ?? 'an unnamed account'}: ${stateWord(limitStateOf(null, o), time)}. ${HOW_TO_READ}`,
    ),
  ];
}

/** The same as one object; an account goes by its label, since its key is the whole e-mail. */
export function limitsObject(d: Read, o: Opts) {
  return {
    ...limitsOverviewOf(d.accounts, d.unread.length, o),
    accounts: [
      ...d.accounts.map(({ key: _key, ...a }) => {
        const { name, until, window } = limitStateOf(a, o);
        return {
          ...a,
          activeNow: a.active && activeNow(d.activeReadAt, o.now),
          state: name,
          until,
          about: window?.key ?? null,
        };
      }),
      ...d.unread.map((u) => ({
        label: u.label,
        active: false,
        activeNow: false,
        state: 'never' as const,
        until: null,
        about: null,
        readAt: null,
        windows: [],
      })),
    ],
    from: d.from,
  };
}

async function run(input: Input): Promise<void> {
  const db = open();
  try {
    const now = Date.now();
    const settings = getSettings(db);
    const on = settings.planLimits !== false;
    const read = await readLimitsNow(db, now);
    const shown = on ? read : { ...read, accounts: [], unread: [], from: null };
    const o = { now, warnAt: settings.planLimitsWarnAt ?? WARN_AT, prefs: timePrefs(settings) };
    if (input.flag('json')) {
      console.log(JSON.stringify(limitsObject(shown, o), null, 2));
      return;
    }
    if (shown.accounts.length + shown.unread.length === 0) {
      console.log(`plan limits: ${planLimitsLine(db, now)}`);
      return;
    }
    for (const line of limitLines(shown, o)) console.log(line);
  } finally {
    db.sqlite.close();
  }
}

export const LIMITS: CommandSpec[] = [
  {
    name: 'limits',
    group: 'look',
    summary: 'Every Claude subscription known here: usable now or not, its shares and its resets',
    details: [
      'One line for all of them, then one per subscription, the active one first. Its state is one ' +
        'of: Fine; Ahead of pace; Nearly spent; Spent until its reset; Reset (since it was read); ' +
        'Old reading (too old to say how it is now); Never read. Then the share used of its 5-hour ' +
        'window, its week and each model’s week, when each resets, and where the figures come ' +
        'from and how old they are.',
      'It asks Claude Code nothing. Read now on the page (Usage, Limits) reads them anew. ' +
        '`vitrine usage` says when each window runs out at this rate and what waits for it.',
    ],
    examples: ['vitrine limits', 'vitrine limits --json'],
    options: [{ name: 'json', type: 'boolean', help: 'one JSON object' }],
    run,
  },
];
