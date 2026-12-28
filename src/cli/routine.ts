// `vitrine routine`: what Vitrine runs by itself (docs/scheduling.md, "Routines").
//   routine list [--json]          routine show NAME [--json]       routine history NAME [--json]
//   routine run NAME               routine pause NAME               routine resume NAME
//   routine skip NAME
//   routine add NAME [--at WHEN [--repeat RULE]] [--cwd DIR] (--command LINE | --prompt-file FILE|-)
//   routine edit NAME [the same options]
//   routine propose NAME [--at WHEN [--repeat RULE]] [--cwd DIR] [--prompt-file FILE|-]
// It writes its rows itself, as `vitrine remind` does; the server's clock runs them (Run now is an
// entry the next tick takes). Inside a Claude Code session ($CLAUDE_CODE_SESSION_ID or
// $VITRINE_TERMINAL) only list, show, history and propose are allowed: a session may propose a
// routine, never make, change, run or resume one, and never one that runs a command. Exit codes:
// 0 done, 2 refused (inside a session, a cap), 1 otherwise.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { open } from '../core/db.ts';
import { projectHolding } from '../core/hosted-rows.ts';
import { raiseNotification } from '../core/inbox.ts';
import { timePrefs } from '../core/reminders.ts';
import {
  createRoutine,
  editRoutine,
  findRoutine,
  listRoutines,
  type NewRoutine,
  NOTIFY,
  openRoutineRuns,
  pauseRoutine,
  proposalRefusal,
  queueRunNow,
  ROUTINE_MODES,
  type RoutineRow,
  resumeRoutine,
  routineProblem,
  routineView,
  runsOf,
  runView,
  skipNext,
} from '../core/routines.ts';
import { getSettings } from '../core/settings.ts';
import { homeRelative } from '../core/start.ts';
import { parseRepeat, parseTimePhrase, type Repeat } from '../shared/repeat.ts';
import {
  CLAUDE_DEFAULT,
  EFFORTS,
  lenientStartOptions,
  startDefaults,
  startSummary,
} from '../shared/start-options.ts';
import { whenText } from '../shared/time-format.ts';
import type {
  RoutineMissed,
  RoutineNotify,
  RoutinePermissionMode,
  RoutineWhen,
  StartEffort,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { fileWithin, insideSession } from './common.ts';
import { readStdin } from './compact.ts';

const EXIT_REFUSED = 2;
const ACTIONS = [
  'list',
  'show',
  'history',
  'run',
  'pause',
  'resume',
  'skip',
  'add',
  'edit',
  'propose',
] as const;
type Action = (typeof ACTIONS)[number];
/** What a command run inside a session may do. */
const IN_SESSION: readonly Action[] = ['list', 'show', 'history', 'propose'];

const OWNER_ONLY =
  'Inside a Claude Code session a routine can only be proposed (vitrine routine propose): making, changing, running and resuming one are for the owner, on the Routines page or in their own terminal.';

const sessionOf = (): string | null =>
  process.env.CLAUDE_CODE_SESSION_ID || process.env.VITRINE_SESSION || null;

/**
 * The file --prompt-file names. A session's proposal takes one in its working folder alone: the
 * text is shown by `vitrine routine show`, and both run with no permission prompt.
 */
function promptPath(given: string): string {
  const path = homeRelative(given);
  if (!insideSession()) return resolve(path);
  const file = fileWithin(path, [process.cwd()]);
  if ('path' in file) return file.path;
  if (file.wrong === 'missing') die(`--prompt-file: cannot read ${given}`, 1);
  return die(
    `--prompt-file ${given}: inside a Claude Code session the prompt is a file in the working folder, ` +
      'or comes on standard input (a here-document). The owner makes a routine from any file, in ' +
      'their own terminal (vitrine routine add) or on the Routines page',
    EXIT_REFUSED,
  );
}

function routineOf(db: ReturnType<typeof open>, ref: string | undefined): RoutineRow {
  if (!ref) die('name the routine (its name or id; vitrine routine list shows them)', 1);
  const found = findRoutine(db, ref);
  if (found === 'none')
    die(`no routine ${JSON.stringify(ref)} (vitrine routine list shows them)`, 1);
  if (found === 'many')
    die(`more than one routine is called ${JSON.stringify(ref)}: give its id`, 1);
  return found;
}

/** The times the options give: --at with an optional --repeat; none is on demand. */
function whenOf(input: Input, now: number): RoutineWhen | undefined {
  const atText = input.str('at');
  const repeatText = input.str('repeat');
  if (input.flag('on-demand')) return { kind: 'demand' };
  if (atText === undefined) {
    if (repeatText !== undefined) die('--repeat needs --at, its first time ("9:00", "mon 9")', 1);
    return undefined;
  }
  const parsed = parseTimePhrase(atText, now);
  if ('error' in parsed) die(`--at: ${parsed.error}`, 1);
  let repeat: Repeat | null = parsed.repeat;
  if (repeatText !== undefined) {
    const r = parseRepeat(repeatText);
    if ('error' in r) die(`--repeat: ${r.error}`, 1);
    repeat = r.repeat;
  }
  return repeat ? { kind: 'repeat', first: parsed.at, repeat } : { kind: 'once', at: parsed.at };
}

async function promptOf(input: Input, required: boolean): Promise<string | undefined> {
  const file = input.str('prompt-file');
  if (file !== undefined && file !== '-') {
    const path = promptPath(file);
    try {
      return readFileSync(path, 'utf8');
    } catch {
      die(`--prompt-file: cannot read ${file}`, 1);
    }
  }
  if (file === '-' || required) {
    const given = await readStdin();
    const text = given ? new TextDecoder().decode(given) : '';
    if (!text.trim()) die('give the prompt with --prompt-file FILE, or on standard input', 1);
    return text;
  }
  return undefined;
}

/** A start option as typed: `default` for none; routineProblem checks the rest. */
const named = <V extends string>(input: Input, name: string): V | null | undefined => {
  const v = input.str(name);
  return v === undefined ? undefined : v === CLAUDE_DEFAULT ? null : (v as V);
};

const num = (input: Input, name: string) => {
  const v = input.str(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) die(`--${name}: a positive number`, 1);
  return n;
};

/** The fields the options give, for add, edit and propose. */
async function fieldsOf(
  input: Input,
  now: number,
  promptRequired: boolean,
): Promise<Partial<NewRoutine>> {
  const command = input.str('command');
  const cwdText = input.str('cwd');
  const typed = cwdText !== undefined ? homeRelative(cwdText.trim()) : undefined;
  const cwd = typed === undefined ? undefined : isAbsolute(typed) ? resolve(typed) : resolve(typed);
  const missed = input.str('missed');
  if (missed !== undefined && !['late-once', 'skip', 'ask'].includes(missed))
    die('--missed: late-once, skip or ask', 1);
  const notify = input.str('notify');
  if (notify !== undefined && !NOTIFY.some((n) => n === notify))
    die('--notify: always, news, failure or never', 1);
  return {
    ...(command !== undefined ? { action: 'run' as const, command } : {}),
    ...(command === undefined ? { prompt: await promptOf(input, promptRequired) } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(input.str('model') !== undefined ? { model: input.str('model') } : {}),
    permissionMode: named<RoutinePermissionMode>(input, 'permissions'),
    effort: named<StartEffort>(input, 'effort'),
    ...(input.flag('continued') ? { sessionMode: 'continued' as const } : {}),
    ...(input.flag('fresh') ? { sessionMode: 'fresh' as const } : {}),
    when: whenOf(input, now),
    missed: missed as RoutineMissed | undefined,
    notify: notify as RoutineNotify | undefined,
    maxWorkMinutes: num(input, 'max-minutes'),
    maxSpendUsd: num(input, 'max-spend'),
    maxRunsPerDay: num(input, 'runs-per-day'),
    timeoutMinutes: num(input, 'timeout'),
    keepRuns: num(input, 'keep'),
  };
}

async function routine(input: Input): Promise<void> {
  const action = ACTIONS.find((a) => a === input.str('action'));
  if (!action) die(`what to do: ${ACTIONS.join(', ')}`, 1);
  if (insideSession() && !IN_SESSION.includes(action)) die(OWNER_ONLY, EXIT_REFUSED);
  const db = open();
  try {
    const now = Date.now();
    const settings = getSettings(db);
    const prefs = timePrefs(settings);
    const json = input.flag('json');
    const name = input.str('name');
    const view = (r: RoutineRow) => routineView(db, r, settings, now, prefs);
    switch (action) {
      case 'list': {
        const all = listRoutines(db).map(view);
        if (json) return void console.log(JSON.stringify(all, null, 2));
        if (all.length === 0)
          return void console.log(
            'No routines. vitrine routine add makes one (vitrine routine --help).',
          );
        for (const r of all) {
          const next = r.nextAt ? `next ${whenText(r.nextAt, prefs, now)}` : 'no time to come';
          const last = r.lastRun ? `, last ${r.lastRun.outcome}` : '';
          console.log(
            `${r.id}  ${r.name}  ${r.action === 'run' ? 'script' : 'session'}  ${r.whenText}  ${r.state}  ${next}${last}`,
          );
        }
        return;
      }
      case 'show': {
        const v = view(routineOf(db, name));
        if (json) return void console.log(JSON.stringify(v, null, 2));
        console.log(
          `${v.name} (${v.id}), ${v.state}${v.pausedWhy === 'failures' ? ' by itself after failures' : ''}`,
        );
        console.log(
          `  ${v.action === 'run' ? `Runs: ${v.command}` : `Starts a session (${v.sessionMode}) with: ${(v.prompt ?? '').split('\n')[0]}`}`,
        );
        console.log(
          `  In ${v.cwd}. ${v.whenText}${v.nextAt ? `, next ${whenText(v.nextAt, prefs, now)}` : ''}. When missed: ${v.missed}.`,
        );
        if (v.action === 'start') {
          const own = lenientStartOptions({ permissionMode: v.permissionMode, effort: v.effort });
          console.log(
            `  ${startSummary({ ...startDefaults(settings), ...own })}${v.model ? ` · Model: ${v.model}` : ''}`,
          );
        }
        console.log(
          v.action === 'run'
            ? `  Limits: ${v.timeoutMinutes} min a run, ${v.maxRunsPerDay} runs a day (${v.runsToday} today).`
            : `  Limits: ${v.maxWorkMinutes} min of work, $${v.maxSpendUsd.toFixed(2)} a run, ${v.maxRunsPerDay} runs a day (${v.runsToday} today).`,
        );
        console.log(
          `  Made by ${v.createdBy}${v.createdByRef ? ` ${v.createdByRef}` : ''} (${v.createdVia}).`,
        );
        const last = v.lastRun;
        if (last)
          console.log(
            `  Last run: ${whenText(last.startedAt ?? last.dueAt, prefs, now)}, ${last.outcome}${last.result ? `: ${last.result}` : ''}`,
          );
        return;
      }
      case 'history': {
        const r = routineOf(db, name);
        const runs = runsOf(db, r.id, 50).map((x) => runView(x));
        if (json) return void console.log(JSON.stringify(runs, null, 2));
        if (runs.length === 0) return void console.log(`${r.name} has not run yet.`);
        for (const x of runs) {
          const what =
            x.exitCode !== null
              ? ` exit ${x.exitCode}`
              : x.sessionId
                ? ` session ${x.sessionId}`
                : '';
          console.log(
            `${whenText(x.startedAt ?? x.dueAt, prefs, now)}  ${x.outcome}${what}${x.why ? `  ${x.why}` : ''}${x.result ? `  ${x.result}` : ''}`,
          );
        }
        return;
      }
      case 'run': {
        const r = routineOf(db, name);
        if (r.state === 'proposed')
          die('It is a proposal: accept it on the Routines page first.', EXIT_REFUSED);
        if (openRoutineRuns(db, r.id).length > 0)
          die(`${r.name}'s previous run still works.`, EXIT_REFUSED);
        queueRunNow(db, r, now);
        console.log(
          `Run now queued for ${r.name}: the server starts it at its next tick (within 15 seconds), within the day's caps. vitrine routine history "${r.name}" shows it.`,
        );
        return;
      }
      case 'pause':
      case 'resume': {
        const r = routineOf(db, name);
        const done =
          action === 'pause' ? pauseRoutine(db, r.id, 'owner', now) : resumeRoutine(db, r.id, now);
        if ('error' in done) die(done.error, 1);
        const v = view(done.routine);
        console.log(
          action === 'pause'
            ? `Paused ${v.name}: nothing runs until you resume it.`
            : `Resumed ${v.name}${v.nextAt ? `: next ${whenText(v.nextAt, prefs, now)}` : ' (on demand)'}.`,
        );
        return;
      }
      case 'skip': {
        const r = routineOf(db, name);
        const done = skipNext(db, r.id, now);
        if ('error' in done) die(done.error, 1);
        const v = view(done.routine);
        console.log(
          `Skipped the next run of ${v.name}${v.skippedAt ? ` (${whenText(v.skippedAt, prefs, now)})` : ''}: ${v.nextAt ? `next ${whenText(v.nextAt, prefs, now)}` : 'no time to come'}.`,
        );
        return;
      }
      case 'add':
      case 'propose': {
        if (!name) die('give the routine a name', 1);
        const proposing = action === 'propose';
        const sid = sessionOf();
        if (proposing && !insideSession())
          die('propose is for a session; in your own terminal, vitrine routine add makes it', 1);
        if (proposing && input.str('command') !== undefined)
          die(
            'A session cannot propose a routine that runs a command: only the owner makes those.',
            EXIT_REFUSED,
          );
        for (const option of ['permissions', 'effort'])
          if (proposing && input.str(option) !== undefined)
            die(
              `A session cannot propose a routine’s --${option}: only the owner chooses it, when they accept the routine.`,
              EXIT_REFUSED,
            );
        if (proposing && sid) {
          const refused = proposalRefusal(db, sid, now);
          if (refused) die(refused, EXIT_REFUSED);
        }
        const f = await fieldsOf(input, now, input.str('command') === undefined);
        const cwd = f.cwd ?? process.cwd();
        const r: NewRoutine = {
          name,
          action: f.action ?? 'start',
          prompt: f.prompt,
          command: f.command,
          cwd,
          projectId: projectHolding(db, cwd, now)?.id ?? null,
          model: f.model,
          permissionMode: f.permissionMode,
          effort: f.effort,
          sessionMode: f.sessionMode,
          when: f.when ?? { kind: 'demand' },
          missed: f.missed,
          notify: f.notify,
          maxWorkMinutes: f.maxWorkMinutes,
          maxSpendUsd: f.maxSpendUsd,
          maxRunsPerDay: f.maxRunsPerDay,
          timeoutMinutes: f.timeoutMinutes,
          keepRuns: f.keepRuns,
          createdBy: proposing ? 'session' : 'owner',
          createdByRef: proposing ? sid : null,
          createdVia: 'command',
          state: proposing ? 'proposed' : 'active',
        };
        const problem = routineProblem(r, now);
        if (problem) die(problem, 1);
        const made = createRoutine(db, r, now);
        const v = view(made);
        if (proposing) {
          try {
            raiseNotification(db, {
              kind: 'routine-proposed',
              title: `Routine proposed: ${v.name}`,
              body: `${v.whenText}, in ${v.cwd}. A session proposed it; nothing runs until you accept it on the Routines page.\n\n${(v.prompt ?? '').slice(0, 500)}`,
              key: `routine-proposed:${v.id}`,
              about: { type: 'routine', id: v.id },
            });
          } catch {
            // the proposal stands; the page lists it
          }
          console.log(
            `Proposed ${v.name} (${v.id}), ${v.whenText.toLowerCase()}. Nothing runs until the owner accepts it on the Routines page.`,
          );
        } else {
          console.log(
            `Made ${v.name} (${v.id}): ${v.whenText}${v.nextAt ? `, first ${whenText(v.nextAt, prefs, now)}` : ''}. vitrine routine run "${v.name}" runs it now.`,
          );
        }
        return;
      }
      case 'edit': {
        const r = routineOf(db, name);
        const f = await fieldsOf(input, now, false);
        const rename = input.str('rename');
        const done = editRoutine(
          db,
          r.id,
          {
            ...f,
            ...(rename ? { name: rename } : {}),
            ...(f.cwd ? { projectId: projectHolding(db, f.cwd, now)?.id ?? null } : {}),
          },
          now,
        );
        if ('error' in done) die(done.error, 1);
        const v = view(done.routine);
        console.log(
          `Changed ${v.name}: ${v.whenText}${v.nextAt ? `, next ${whenText(v.nextAt, prefs, now)}` : ''}.`,
        );
        return;
      }
    }
  } finally {
    db.sqlite.close();
  }
}

export const ROUTINE: CommandSpec[] = [
  {
    name: 'routine',
    group: 'run',
    summary:
      'Routines: what Vitrine runs by itself, a session with a prompt or a command, at its times',
    details: [
      'A routine starts a hosted session with a prompt (fresh each run, or --continued in one session), ' +
        'or runs one command line in its folder with no agent (--command): /bin/sh with no profile, a clean ' +
        'environment, a deadline. --at "every weekday 9", "mon 9" with --repeat weekly, or a single time; no ' +
        '--at is on demand (run). The prompt comes from --prompt-file FILE or standard input; {date} and ' +
        '{last_run} in it are filled in.',
      'list, show and history read; run (now, within the day’s caps), pause, resume, skip (its next time ' +
        'only), add and edit are the ' +
        'owner’s, in their own terminal. Inside a Claude Code session only list, show, history and propose ' +
        'work: propose records a routine the owner accepts or dismisses on the Routines page; it runs nothing ' +
        'by itself and never runs a command.',
      'Limits (Settings, Scheduling): routine runs a day, the longest run and its spend, the longest script ' +
        'run, the day’s spend of all scheduled work, the scheduled work at once, and the switch that stops ' +
        'every scheduled start. Three failed or limited runs in a row pause a routine.',
      'Exit status: 0 done, 2 refused (inside a session, or a cap), 1 anything else.',
    ],
    args: [
      { name: 'action', help: ACTIONS.join(', ') },
      {
        name: 'name',
        count: '?',
        help: 'the routine’s name (or id); for add and propose, its new name',
      },
    ],
    options: [
      {
        name: 'at',
        type: 'string',
        metavar: 'WHEN',
        help: 'its first or only time: "9:00", "every weekday 9", "fri 14:00"',
      },
      {
        name: 'repeat',
        type: 'string',
        metavar: 'RULE',
        help: 'daily, weekdays, weekly, monthly, "every mon,thu"',
      },
      { name: 'on-demand', type: 'boolean', help: 'with edit: no times, Run now only' },
      {
        name: 'cwd',
        type: 'string',
        metavar: 'DIR',
        help: 'its folder (default: this one); the project follows',
      },
      {
        name: 'prompt-file',
        type: 'string',
        metavar: 'FILE',
        help: 'the prompt of a session routine (- for standard input); inside a session, a file in the working folder',
      },
      {
        name: 'command',
        type: 'string',
        metavar: 'LINE',
        help: 'a script routine’s command line (owner only)',
      },
      {
        name: 'continued',
        type: 'boolean',
        help: 'prompt one session each run instead of a fresh one',
      },
      { name: 'fresh', type: 'boolean', help: 'with edit: a fresh session each run again' },
      { name: 'model', type: 'string', metavar: 'MODEL', help: 'the model of a session routine' },
      {
        name: 'permissions',
        type: 'string',
        metavar: 'MODE',
        help: `what its session may do without asking: ${ROUTINE_MODES.join(', ')} (owner only)`,
      },
      {
        name: 'effort',
        type: 'string',
        metavar: 'LEVEL',
        help: `how much its session thinks: ${['default', ...EFFORTS.map((e) => e.value)].join(', ')} (owner only)`,
      },
      {
        name: 'missed',
        type: 'string',
        metavar: 'RULE',
        help: 'a time missed while the Mac slept: late-once (as it wakes, unless the next is under an hour away), skip, ask',
      },
      {
        name: 'notify',
        type: 'string',
        metavar: 'WHEN',
        help: 'tell the Inbox of a run’s end: always, news (only when it has something to say), failure, never',
      },
      {
        name: 'max-minutes',
        type: 'string',
        metavar: 'N',
        help: 'minutes of work a run (at most the setting)',
      },
      {
        name: 'max-spend',
        type: 'string',
        metavar: 'USD',
        help: 'spend a run at list price (at most the setting)',
      },
      { name: 'runs-per-day', type: 'string', metavar: 'N', help: 'its own runs a day (24)' },
      {
        name: 'timeout',
        type: 'string',
        metavar: 'N',
        help: 'a script’s deadline in minutes (at most the setting)',
      },
      {
        name: 'keep',
        type: 'string',
        metavar: 'N',
        help: 'its last runs whose sessions stay in the list; older ones are archived (10)',
      },
      { name: 'rename', type: 'string', metavar: 'NAME', help: 'with edit: a new name' },
      { name: 'json', type: 'boolean', help: 'list, show and history as JSON' },
    ],
    examples: [
      'vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md',
      'vitrine routine add "Nightly backup" --at "every day 2:00" --cwd ~/Work/shop --command "./scripts/backup.sh"',
      'vitrine routine propose "Weekly dependency check" --at "every mon 9" <<\'EOF\'\nList outdated dependencies and open one pull request per major update.\nEOF',
      'vitrine routine list',
      'vitrine routine run "Daily review"',
      'vitrine routine skip "Daily review"',
      'vitrine routine history "Nightly backup"',
    ],
    run: routine,
  },
];
