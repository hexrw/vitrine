// `vitrine routine`: what Vitrine runs by itself (docs/scheduling.md, "Routines").
//   routine list [--json]          routine show NAME [--json]       routine history NAME [--json]
//   routine run NAME               routine pause NAME               routine resume NAME
//   routine skip NAME
//   routine add NAME [--at WHEN [--repeat RULE]] [--cwd DIR] (--command LINE | --prompt-file FILE|-)
//   routine edit NAME [the same options]
//   routine propose NAME [--at WHEN [--repeat RULE]] [--cwd DIR] [--prompt-file FILE|-]
//   routine result failed|done|nothing [WHY]
// It writes its rows itself, as `vitrine remind` does; the server's clock runs them (Run now is an
// entry the next tick takes). Inside a Claude Code session ($CLAUDE_CODE_SESSION_ID or
// $VITRINE_TERMINAL) only list, show, history, propose and result are allowed: a session may propose a
// routine, never make, change, run or resume one, and never one that runs a command; a check it
// proposes runs once the owner accepted it. result is for the session of a run, about that run
// alone. Exit codes:
// 0 done, 2 refused (inside a session, a cap), 1 otherwise.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { open } from '../core/db.ts';
import { TERMINAL_ENV } from '../core/hosted.ts';
import { projectHolding } from '../core/hosted-rows.ts';
import { raiseNotification } from '../core/inbox.ts';
import { clip, redact } from '../core/redact.ts';
import { timePrefs } from '../core/reminders.ts';
import {
  createRoutine,
  editRoutine,
  findRoutine,
  listRoutines,
  type NewRoutine,
  NOTIFY,
  noteRunData,
  openRoutineRuns,
  ownRun,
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
import { CHECK_SECONDS, CHECK_SECONDS_MAX, pausedItself } from '../shared/routine-check.ts';
import { readUntil } from '../shared/routine-when.ts';
import {
  CLAUDE_DEFAULT,
  EFFORTS,
  lenientStartOptions,
  startDefaults,
  startSummary,
} from '../shared/start-options.ts';
import { whenText } from '../shared/time-format.ts';
import type {
  RoutineCheck,
  RoutineMissed,
  RoutineNotify,
  RoutinePermissionMode,
  RoutineRunView,
  RoutineSaid,
  RoutineView,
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
  'result',
] as const;
type Action = (typeof ACTIONS)[number];
/** What a command run inside a session may do. */
const IN_SESSION: readonly Action[] = ['list', 'show', 'history', 'propose', 'result'];
/** What a run's session may say came of it. */
const RESULTS: readonly RoutineSaid[] = ['failed', 'done', 'nothing'];
const WHY_CHARS = 500;
/** A notice is cut at 1,000 characters: a longer check is never shown in part. */
const NOTICE_CHECK_CHARS = 400;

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

/** The check the options give: null to take it away; undefined when none of them is there. */
function checkOf(input: Input, before: RoutineCheck | null): RoutineCheck | null | undefined {
  const command = input.str('check');
  const seconds = num(input, 'check-seconds');
  const nothingExit = num(input, 'check-nothing');
  if (input.flag('no-check')) return null;
  if (command === undefined && seconds === undefined && nothingExit === undefined) return undefined;
  if (command === undefined && !before)
    die('--check-seconds and --check-nothing need --check, the command line itself', 1);
  return {
    // Another command is another check: what the one before it named does not hold for it.
    ...(command === undefined ? before : {}),
    command: command ?? before?.command ?? '',
    ...(seconds === undefined ? {} : { seconds }),
    ...(nothingExit === undefined ? {} : { nothingExit }),
  };
}

/** When it ends: `none` for never; undefined when it is not named. */
function untilOf(input: Input, now: number): number | null | undefined {
  const text = input.str('until');
  if (text === undefined) return undefined;
  if (text.trim().toLowerCase() === 'none') return null;
  const read = readUntil(text, now);
  return 'error' in read ? die(`--until: ${read.error}`, 1) : read.at;
}

/** The most runs it has: `none` for no such end. */
function maxRunsOf(input: Input): number | null | undefined {
  return input.str('max-runs')?.trim().toLowerCase() === 'none' ? null : num(input, 'max-runs');
}

/** Whether its runs share a memory; undefined when neither option is there. */
function memoryOf(input: Input): boolean | undefined {
  const [on, off] = [input.flag('memory'), input.flag('no-memory')];
  if (on && off) die('give --memory or --no-memory, not both', 1);
  return on ? true : off ? false : undefined;
}

/** The lines of `show` on a check, on its end and on its memory. */
function moreLines(v: RoutineView, when: (ms: number) => string): string[] {
  const c = v.check;
  const nothing = c?.nothingExit ? `exit ${c.nothingExit}` : 'exit 1 to 99';
  const runs = v.maxRuns ? `at most ${v.maxRuns} runs (${v.ran ?? 0} so far)` : null;
  const ends = [v.until ? `until ${when(v.until)}` : null, runs].filter(Boolean).join(', ');
  return [
    ...(c
      ? [
          `  Runs this check first, at most ${c.seconds} s; ${nothing} is nothing to do:`,
          ...c.command.split('\n').map((line) => `    ${line}`),
        ]
      : []),
    ...(ends ? [`  Ends: ${ends}.`] : []),
    ...(v.long
      ? ['  Keeps a memory: each run gets what the earlier ones learned and left, and adds to it.']
      : []),
  ];
}

/** What the proposal's notice says of its check: all of it, or, for a long one, where it is read. */
const checkNotice = (command: string): string =>
  command.length <= NOTICE_CHECK_CHARS
    ? `It runs this check first, by itself and with your rights:\n${command}`
    : 'It runs a check of its own first, by itself and with your rights: read it before you accept.';

/** An outcome as the command says it. */
const outcomeWord = (outcome: RoutineRunView['outcome']): string =>
  outcome === 'nothing' ? 'nothing to do' : outcome;

/** The fields the options give, for add, edit and propose. */
async function fieldsOf(
  input: Input,
  now: number,
  promptRequired: boolean,
  before: RoutineCheck | null = null,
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
    check: checkOf(input, before),
    until: untilOf(input, now),
    maxRuns: maxRunsOf(input),
    long: memoryOf(input),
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
          const last = r.lastRun ? `, last ${outcomeWord(r.lastRun.outcome)}` : '';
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
          `${v.name} (${v.id}), ${v.state}${pausedItself(v.pausedWhy) ? (v.pausedWhy === 'blocked' ? ' by itself: it cannot run' : ' by itself after failures') : ''}`,
        );
        console.log(
          `  ${v.action === 'run' ? `Runs: ${v.command}` : `Starts a session (${v.sessionMode}) with: ${(v.prompt ?? '').split('\n')[0]}`}`,
        );
        console.log(
          `  In ${v.cwd}. ${v.whenText}${v.nextAt ? `, next ${whenText(v.nextAt, prefs, now)}` : ''}. When missed: ${v.missed}.`,
        );
        for (const line of moreLines(v, (ms) => whenText(ms, prefs, now))) console.log(line);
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
            `  Last run: ${whenText(last.startedAt ?? last.dueAt, prefs, now)}, ${outcomeWord(last.outcome)}${last.result ? `: ${last.result}` : ''}`,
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
                : x.check
                  ? ` check exit ${x.check.exit ?? 'none'}`
                  : '';
          console.log(
            `${whenText(x.startedAt ?? x.dueAt, prefs, now)}  ${outcomeWord(x.outcome)}${what}${x.why ? `  ${x.why}` : ''}${x.result ? `  ${x.result}` : ''}`,
          );
        }
        return;
      }
      case 'run': {
        const r = routineOf(db, name);
        if (r.state === 'proposed')
          die('It is a proposal: accept it on the Routines page first.', EXIT_REFUSED);
        // The clock takes a queued run of an active routine only.
        if (r.state !== 'active')
          die(
            `It is ${r.state}: press Run now on its page, or take it up again first.`,
            EXIT_REFUSED,
          );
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
      case 'result': {
        const result = RESULTS.find((x) => x === name);
        if (!result) die(`say how the run went: ${RESULTS.join(', ')}, then why in quotes`, 1);
        if (!insideSession())
          die(
            'result is for the session of a routine’s run, about that run; you see its runs with vitrine routine history',
            EXIT_REFUSED,
          );
        const run = ownRun(db, {
          hostedId: process.env[TERMINAL_ENV] || null,
          sessionId: sessionOf(),
        });
        if (!run)
          die(
            'No routine’s run is under way in this session: there is nothing to say.',
            EXIT_REFUSED,
          );
        const why = clip(redact((input.str('why') ?? '').replace(/\s+/g, ' ').trim()), WHY_CHARS);
        if (result === 'failed' && !why)
          die('say why it failed: vitrine routine result failed "the login expired"', 1);
        noteRunData(db, run.id, { said: { result, why: why || null, at: now } });
        console.log(
          `Noted for this run: ${outcomeWord(result)}${why ? `, ${why}` : ''}. It is the run’s result once your turn ends.`,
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
          check: f.check,
          until: f.until,
          maxRuns: f.maxRuns,
          long: f.long,
          createdBy: proposing ? 'session' : 'owner',
          createdByRef: proposing ? sid : null,
          createdVia: 'command',
          state: proposing ? 'proposed' : 'active',
        };
        const problem = routineProblem(r, now, getSettings(db).autoAcceptNever);
        if (problem) die(problem, 1);
        const made = createRoutine(db, r, now);
        const v = view(made);
        if (proposing) {
          try {
            raiseNotification(db, {
              kind: 'routine-proposed',
              title: `Routine proposed: ${v.name}`,
              body: `${v.whenText}, in ${v.cwd}. A session proposed it; nothing runs until you accept it on the Routines page.${v.check ? `\n\n${checkNotice(v.check.command)}` : ''}\n\n${(v.prompt ?? '').slice(0, 500)}`,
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
        const f = await fieldsOf(input, now, false, view(r).check ?? null);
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
      'A check decides whether a session starts at all, with no model: --check "gh pr list | grep -q ." ' +
        `runs first, as you and with nobody there, at most --check-seconds (${CHECK_SECONDS}). Exit 0 starts the ` +
        'session, which is given what the check printed, as data; exit 1 to 99 (or the one --check-nothing ' +
        'names) is nothing to do, and nothing starts; 100 and more, or its time limit, is a failed run.',
      'An end: --until "15 jan" and --max-runs 5 finish the routine, once and for all; edit with a later one ' +
        '(or none) takes it up again.',
      'list, show and history read; run (now, within the day’s caps), pause, resume, skip (its next time ' +
        'only), add and edit are the ' +
        'owner’s, in their own terminal. Inside a Claude Code session only list, show, history, propose and ' +
        'result work: propose records a routine the owner accepts or dismisses on the Routines page, with its ' +
        'check in full; it runs nothing by itself and never runs a command.',
      'result, from the session of a routine’s run, says what came of that run: failed "why" counts it as ' +
        'failed, nothing says there was nothing to do; without it a run whose turn ended is done.',
      'Limits (Settings, Scheduling): routine runs a day, the longest run and its spend, the longest script ' +
        'run, the day’s spend of all scheduled work, the scheduled work at once, and the switch that stops ' +
        'every scheduled start. Three failed or limited runs in a row pause a routine; a failure that cannot pass ' +
        '(its folder or its command is gone, a login) pauses it at once, and one that passes by itself (the ' +
        'network, an overload, a plan limit) is tried once more and not counted.',
      'Exit status: 0 done, 2 refused (inside a session, or a cap), 1 anything else.',
    ],
    args: [
      { name: 'action', help: ACTIONS.join(', ') },
      {
        name: 'name',
        count: '?',
        help: 'the routine’s name (or id); for add and propose, its new name; for result, failed, done or nothing',
      },
      { name: 'why', count: '?', help: 'for result: why, in one line' },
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
        name: 'check',
        type: 'string',
        metavar: 'LINE',
        help: 'a command line that decides whether the session starts: 0 yes, 1 to 99 nothing to do, 100 and more failed',
      },
      {
        name: 'check-seconds',
        type: 'string',
        metavar: 'N',
        help: `how long the check may take (${CHECK_SECONDS}, at most ${CHECK_SECONDS_MAX})`,
      },
      {
        name: 'check-nothing',
        type: 'string',
        metavar: 'EXIT',
        help: 'the one exit that means nothing to do; any other is a failure (grep: 1)',
      },
      { name: 'no-check', type: 'boolean', help: 'with edit: its session starts each time again' },
      {
        name: 'memory',
        type: 'boolean',
        help: 'its runs share a memory: what each learned and left comes to the next',
      },
      {
        name: 'no-memory',
        type: 'boolean',
        help: 'with edit: they no longer do; what is kept stays',
      },
      {
        name: 'until',
        type: 'string',
        metavar: 'DATE',
        help: 'its last day, "15 jan" or 2027-01-15 (none: no end)',
      },
      {
        name: 'max-runs',
        type: 'string',
        metavar: 'N',
        help: 'at most this many runs from now, then it is finished (none: no end)',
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
      'vitrine routine add "Triage" --at "every day 8:00" --prompt-file triage.md --check "gh issue list --search created:>=@yesterday | grep ." --check-nothing 1',
      'vitrine routine result failed "the staging login expired"',
      'vitrine routine list',
      'vitrine routine run "Daily review"',
      'vitrine routine skip "Daily review"',
      'vitrine routine history "Nightly backup"',
    ],
    run: routine,
  },
];
