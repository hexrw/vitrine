import { describe, expect, test } from 'bun:test';
import type { RoutineRunView, RoutineView } from '@shared/types';
import { bindingsFor } from './keymap';
import { ROUTINE_STARTERS } from './routine-starters';
import {
  checkExitWords,
  checkFormProblem,
  comingTimes,
  detailButtons,
  duplicateForm,
  EMPTY_FORM,
  effortChoices,
  filterRoutines,
  formOf,
  formProblem,
  modeAsks,
  modeChoices,
  modelChoices,
  monthWords,
  newestRunId,
  nextWords,
  projectFolders,
  type RoutineForm,
  readWhen,
  routineCreate,
  routineEdit,
  routineFacts,
  routineGroups,
  routineMenu,
  routineRow,
  runLine,
  sessionBehind,
  sessionForm,
  sortRoutines,
  starterForm,
  stateWord,
  stepLine,
  triedWords,
  untilWords,
  whenWords,
} from './routines';

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 17, 12, 0).getTime();
const fmt = {
  when: (ms: number) => `@${new Date(ms).getDate()} ${new Date(ms).getHours()}:00`,
  clock: (ms: number) => `${new Date(ms).getHours()}:00`,
};

function run(over: Partial<RoutineRunView> = {}): RoutineRunView {
  return {
    id: 'run-1',
    routineId: 'r-1',
    trigger: 'schedule',
    dueAt: NOW - 2 * HOUR,
    startedAt: NOW - 2 * HOUR,
    endedAt: NOW - HOUR,
    outcome: 'done',
    why: null,
    attempt: 1,
    late: false,
    hostedId: 'h1',
    sessionId: 's1',
    exitCode: null,
    output: null,
    spendUsd: 0.42,
    workMinutes: 14,
    ...over,
  };
}

function routine(over: Partial<RoutineView> = {}): RoutineView {
  return {
    id: 'r-1',
    name: 'Daily review',
    action: 'start',
    prompt: 'Review the merged pull requests.',
    command: null,
    cwd: '/Users/me/Work/shop',
    projectId: 'p1',
    model: null,
    sessionMode: 'fresh',
    when: { kind: 'repeat', first: NOW + 3 * HOUR, repeat: { unit: 'day', n: 1 } },
    whenText: 'Every day at 15:00',
    missed: 'ask',
    maxWorkMinutes: 60,
    maxSpendUsd: 5,
    maxRunsPerDay: 24,
    timeoutMinutes: 10,
    notify: 'always',
    keepRuns: 10,
    state: 'active',
    failures: 0,
    pausedAt: null,
    pausedWhy: null,
    createdBy: 'owner',
    createdByRef: null,
    createdVia: 'page',
    createdAt: NOW - 48 * HOUR,
    updatedAt: NOW - 48 * HOUR,
    acceptedAt: null,
    nextAt: NOW + 3 * HOUR,
    lastRun: run(),
    runsToday: 1,
    ...over,
  };
}

const form = (over: Partial<RoutineForm> = {}): RoutineForm => ({
  ...EMPTY_FORM,
  name: 'Daily review',
  prompt: 'Review the merged pull requests.',
  cwd: '/Users/me/Work/shop',
  ...over,
});

describe('a row', () => {
  test('its name, rule, next run in words, state and the last run’s outcome', () => {
    expect(routineRow(routine(), NOW, fmt)).toEqual({
      id: 'r-1',
      name: 'Daily review',
      rule: 'Every day at 15:00',
      next: 'Next run in 3 h, @17 15:00',
      state: 'Active',
      last: 'Last run: Done, 2 h ago',
      mark: { shape: 'done', label: 'Done' },
      said: 'Done, 2 h ago',
      second: null,
      nextShort: 'in 3 h',
      mode: null,
      needsOwner: false,
    });
  });

  test('a script paused after its failures needs the owner and offers Resume', () => {
    const r = routine({
      action: 'run',
      command: './scripts/backup.sh',
      state: 'paused',
      pausedWhy: 'failures',
      failures: 3,
      nextAt: null,
      lastRun: run({ outcome: 'failed', exitCode: 1 }),
    });
    const row = routineRow(r, NOW, fmt);
    expect(row.state).toBe('Paused itself after 3 failed runs');
    expect(row.next).toBe('No runs while paused');
    expect(row.last).toBe('Last run: Failed, 2 h ago');
    expect(row.needsOwner).toBe(true);
    expect(row.mark).toEqual({ shape: 'waiting', label: 'Paused itself after 3 failed runs' });
    expect(row.second).toEqual({ text: 'Paused itself after 3 failed runs', tone: 'waiting' });
    expect(row.nextShort).toBeNull();
    expect(detailButtons(r)[0]).toEqual({ action: 'resume', main: true });
  });

  test('a proposal: who proposed it, Accept and Decline, no runs until accepted', () => {
    const p = routine({ state: 'proposed', createdBy: 'session', nextAt: null, lastRun: null });
    const row = routineRow(p, NOW, fmt);
    expect(row.state).toBe('Proposed by a session');
    expect(stateWord({ ...p, createdBy: 'helper' })).toBe('Proposed by the helper');
    expect(row.next).toBe('Runs once you accept it');
    expect(row.last).toBe('Not run yet');
    expect(row.second).toEqual({ text: 'Proposed by a session', tone: 'waiting' });
    // Edit is reached before Accept, which is the one filled button.
    expect(detailButtons(p)).toEqual([
      { action: 'accept', main: true },
      { action: 'decline' },
      { action: 'edit' },
    ]);
  });

  test('on demand, paused by the owner, and a once that has run', () => {
    expect(nextWords(routine({ when: { kind: 'demand' }, nextAt: null }), NOW, fmt)).toBe(
      'Runs only on Run now',
    );
    expect(stateWord(routine({ state: 'paused', pausedWhy: 'owner' }))).toBe('Paused');
    expect(
      nextWords(routine({ when: { kind: 'once', at: NOW - HOUR }, nextAt: null }), NOW, fmt),
    ).toBe('No more runs');
  });
});

test('one held for the plan’s limits says until when and why', () => {
  const held = {
    why: 'plan-share' as const,
    about: 'five-hour' as const,
    until: NOW + HOUR,
    left: 12,
    ahead: null,
  };
  const r = routine({ nextAt: NOW - HOUR, held });
  expect(nextWords(r, NOW, fmt)).toBe(
    `Held until ${fmt.when(NOW + HOUR)}: 12% of the 5-hour window is left, kept for you`,
  );
  expect(nextWords({ ...r, held: { ...held, left: 0, until: null } }, NOW, fmt)).toBe(
    'Held until the plan has room: the 5-hour window is used up',
  );
});

describe('the order', () => {
  test('what needs the owner first (proposals, then paused after failures), then by the next run', () => {
    const list = [
      routine({
        id: 'owner-paused',
        name: 'A paused',
        state: 'paused',
        pausedWhy: 'owner',
        nextAt: null,
      }),
      routine({ id: 'later', name: 'Later', nextAt: NOW + 5 * HOUR }),
      routine({ id: 'demand', name: 'B demand', when: { kind: 'demand' }, nextAt: null }),
      routine({
        id: 'failed',
        name: 'Backup',
        state: 'paused',
        pausedWhy: 'failures',
        nextAt: null,
      }),
      routine({ id: 'soon', name: 'Soon', nextAt: NOW + HOUR }),
      routine({ id: 'proposal', name: 'Zed', state: 'proposed', nextAt: null }),
    ];
    expect(sortRoutines(list).map((r) => r.id)).toEqual([
      'proposal',
      'failed',
      'soon',
      'later',
      'demand',
      'owner-paused',
    ]);
  });
});

describe('the form’s checks before sending', () => {
  test('a name, a prompt or a command by its kind, a folder, a schedule, positive limits', () => {
    expect(formProblem(form({ name: '  ' }), NOW)?.field).toBe('name');
    expect(formProblem(form({ name: 'x'.repeat(81) }), NOW)?.field).toBe('name');
    expect(formProblem(form({ prompt: '' }), NOW)?.message).toBe(
      'A routine that starts a session needs its prompt.',
    );
    expect(formProblem(form({ action: 'run', command: ' ' }), NOW)?.field).toBe('command');
    expect(formProblem(form({ action: 'run', command: 'make', prompt: '' }), NOW)).toBeNull();
    expect(formProblem(form({ cwd: 'Work/shop' }), NOW)?.field).toBe('cwd');
    expect(formProblem(form({ cwd: '~/Work/shop' }), NOW)).toBeNull();
    expect(formProblem(form({ when: 'whenever it likes' }), NOW)?.field).toBe('when');
    expect(formProblem(form({ maxSpendUsd: '-2' }), NOW)?.field).toBe('limits');
    expect(formProblem(form({ maxSpendUsd: '$2.50', maxRunsPerDay: '3' }), NOW)).toBeNull();
    // A script's limit is its time limit; the session limits are not its.
    expect(formProblem(form({ action: 'run', command: 'make', maxSpendUsd: 'x' }), NOW)).toBeNull();
    expect(
      formProblem(form({ action: 'run', command: 'make', timeoutMinutes: '0' }), NOW)?.field,
    ).toBe('limits');
  });

  test('words left as the routine had them are not read again', () => {
    const words = 'Once, Thu 17 Dec 09:00';
    expect(formProblem(form({ when: words }), NOW)?.field).toBe('when');
    expect(formProblem(form({ when: words }), NOW, { keptWhen: words })).toBeNull();
  });
});

describe('the schedule in words', () => {
  test('empty or “on demand” is on demand; a time is once; “every …” a repeat from its first time', () => {
    expect(readWhen('', NOW)).toEqual({ when: { kind: 'demand' } });
    expect(readWhen('On demand', NOW)).toEqual({ when: { kind: 'demand' } });
    const once = readWhen('tomorrow 9:00', NOW);
    expect(once).toEqual({ when: { kind: 'once', at: new Date(2026, 11, 18, 9, 0).getTime() } });
    const repeat = readWhen('every weekday 9', NOW);
    if (!('when' in repeat) || repeat.when.kind !== 'repeat') throw new Error('not a repeat');
    expect(repeat.when.repeat).toEqual({ unit: 'week', n: 1, days: [1, 2, 3, 4, 5] });
    expect(whenWords(repeat.when, fmt)).toBe('Every weekday at 9:00, first @18 9:00');
    if ('when' in once) expect(whenWords(once.when, fmt)).toBe('Once, @18 9:00');
    expect(whenWords({ kind: 'demand' }, fmt)).toBe('On demand');
  });

  test('a time already gone is refused', () => {
    expect(readWhen('2026-12-17 08:00', NOW)).toEqual({ error: 'That time has passed.' });
  });

  test('common spoken forms are read by the form itself (the table: tests/routine-when.test.ts)', () => {
    expect(readWhen('weekdays at half past eight', NOW)).toEqual(
      readWhen('every weekday 8:30', NOW),
    );
    expect(readWhen('next tuesday at noon', NOW)).toEqual(readWhen('tue 12:00', NOW));
    expect('error' in readWhen('every 10 minutes', NOW)).toBe(true);
  });
});

describe('what is sent', () => {
  test('a session routine: its prompt, session and limits; empty limits follow the settings', () => {
    expect(routineCreate(form({ when: 'every day 9', maxWorkMinutes: '30' }), NOW)).toMatchObject({
      name: 'Daily review',
      action: 'start',
      prompt: 'Review the merged pull requests.',
      cwd: '/Users/me/Work/shop',
      sessionMode: 'fresh',
      missed: 'late-once',
      notify: 'always',
      maxWorkMinutes: 30,
      maxSpendUsd: null,
      maxRunsPerDay: null,
      when: { kind: 'repeat', repeat: { unit: 'day', n: 1 } },
    });
  });

  test('a script: its command and time limit, nothing of a session', () => {
    const body = routineCreate(
      form({ action: 'run', command: ' ./scripts/backup.sh ', timeoutMinutes: '5' }),
      NOW,
    );
    expect(body).toEqual({
      name: 'Daily review',
      cwd: '/Users/me/Work/shop',
      when: { kind: 'demand' },
      missed: 'late-once',
      notify: 'always',
      action: 'run',
      command: './scripts/backup.sh',
      timeoutMinutes: 5,
    });
  });

  test('a memory between its runs: sent when it is switched on, or changed in an edit', () => {
    expect(routineCreate(form(), NOW)).not.toHaveProperty('long');
    expect(routineCreate(form({ long: true }), NOW)).toMatchObject({ long: true });
    const script = form({ action: 'run', command: 'make report', long: true });
    expect(routineCreate(script, NOW)).not.toHaveProperty('long');
    const r = routine({ long: true });
    expect(routineEdit(r, { ...formOf(r), name: 'Other' }, NOW)).not.toHaveProperty('long');
    expect(routineEdit(r, { ...formOf(r), long: false }, NOW)).toMatchObject({ long: false });
  });

  test('Edit sends the schedule and limits only when their words changed', () => {
    const r = routine();
    const same = routineEdit(r, { ...formOf(r), name: 'Morning review' }, NOW);
    expect(same).toMatchObject({ name: 'Morning review', prompt: r.prompt });
    expect(same && 'when' in same).toBe(false);
    expect(same && 'maxWorkMinutes' in same).toBe(false);
    const changed = routineEdit(r, { ...formOf(r), when: '', maxSpendUsd: '2' }, NOW);
    expect(changed).toMatchObject({ when: { kind: 'demand' }, maxSpendUsd: 2 });
  });
});

describe('how many runs’ sessions stay', () => {
  test('ten until said otherwise, a whole number; not asked of one continued session', () => {
    expect(routineCreate(form(), NOW)?.keepRuns).toBe(10);
    expect(routineCreate(form({ keepRuns: '3' }), NOW)?.keepRuns).toBe(3);
    for (const keepRuns of ['0', '2.5', 'all'])
      expect(formProblem(form({ keepRuns }), NOW)?.field).toBe('keepRuns');
    const continued = form({ keepRuns: 'all', sessionMode: 'continued' });
    expect(formProblem(continued, NOW)).toBeNull();
    expect(routineCreate(continued, NOW)).not.toHaveProperty('keepRuns');
    // Left empty, the server keeps what it has.
    expect(routineCreate(form({ keepRuns: '' }), NOW)).not.toHaveProperty('keepRuns');
  });

  test('Edit sends it only when it changed', () => {
    const r = routine();
    expect(routineEdit(r, { ...formOf(r), name: 'Other' }, NOW)).not.toHaveProperty('keepRuns');
    expect(routineEdit(r, { ...formOf(r), keepRuns: '5' }, NOW)?.keepRuns).toBe(5);
  });

  test('a run says that its session was archived; an older server says nothing of it', () => {
    expect(runLine(run({ archived: true }), fmt).archived).toBe(true);
    expect(runLine(run(), fmt).archived).toBe(false);
    expect(runLine(run({ archived: true, hostedId: null }), fmt).archived).toBe(false);
  });
});

describe('New routine filled in', () => {
  const FOLDER = '/Users/me/Work/shop';

  test.each(ROUTINE_STARTERS.map((s) => [s.id, s] as const))(
    '%s: its schedule is read, and only the folder is missing',
    (_, starter) => {
      expect(readWhen(starter.when, NOW)).toHaveProperty('when');
      const { form: f, kept } = starterForm(starter, NOW);
      expect(formProblem(f, NOW)?.field).toBe('cwd');
      const filled = starterForm(starter, NOW, FOLDER).form;
      expect(formProblem(filled, NOW)).toBeNull();
      expect(routineCreate(filled, NOW, undefined, kept)).toMatchObject({
        name: starter.name,
        cwd: FOLDER,
        notify: 'news',
        permissionMode: 'default',
      });
    },
  );

  test('the monthly one comes on the 1st, until its words are changed', () => {
    const monthly = ROUTINE_STARTERS.find((s) => s.onTheFirst);
    if (!monthly) throw new Error('no monthly starter');
    const { form: f, kept } = starterForm(monthly, NOW, FOLDER);
    const body = routineCreate(f, NOW, undefined, kept);
    if (body?.when.kind !== 'repeat') throw new Error('not a repeat');
    expect(new Date(body.when.first)).toEqual(new Date(2027, 0, 1, 9, 0));
    const days = comingTimes(body.when, NOW).map((ms) => new Date(ms).getDate());
    expect(days).toEqual([1, 1, 1]);
    expect(routineCreate({ ...f, when: 'every day 9' }, NOW, undefined, kept)?.when).toMatchObject({
      repeat: { unit: 'day' },
    });
  });

  test('a duplicate is a new routine with the same rule, and limits that go on following', () => {
    const r = routine({ notify: 'news', permissionMode: 'plan', maxWorkMinutes: 30 });
    const settings = {
      routineMaxWorkMinutes: 60,
      routineSpendUsd: 5,
      routineRunsPerDay: 24,
      routineScriptMinutes: 10,
    };
    const { form: f, kept } = duplicateForm(r, NOW, settings);
    expect(f.name).toBe('Daily review copy');
    expect(formProblem(f, NOW, { keptWhen: kept?.words })).toBeNull();
    const body = routineCreate(f, NOW, undefined, kept);
    expect(body).toMatchObject({
      name: 'Daily review copy',
      when: r.when,
      notify: 'news',
      permissionMode: 'plan',
      maxWorkMinutes: 30,
      maxSpendUsd: null,
      maxRunsPerDay: null,
    });
    expect(body).not.toHaveProperty('id');
    expect(duplicateForm(routine({ name: 'x'.repeat(80) }), NOW).form.name).toHaveLength(80);
  });

  test('a duplicate of a single time gone by is on demand', () => {
    const once = routine({ when: { kind: 'once', at: NOW - HOUR }, whenText: 'Once, Thu 11:00' });
    const { form: f, kept } = duplicateForm(once, NOW);
    expect(kept).toBeNull();
    expect(routineCreate(f, NOW, undefined, kept)?.when).toEqual({ kind: 'demand' });
  });

  test('from a session: its title, first prompt, folder and model, no schedule', () => {
    const facts = { firstPrompt: 'Fix the\ncart total.', cwd: '/other', model: 'claude-opus-4-1' };
    const s = { cwd: FOLDER };
    expect(sessionForm(s, 'Cart  total', facts)).toEqual({
      form: {
        ...EMPTY_FORM,
        name: 'Cart total',
        prompt: 'Fix the\ncart total.',
        cwd: FOLDER,
        model: 'claude-opus-4-1',
      },
      kept: null,
    });
    // The session names no folder: the transcript's.
    expect(sessionForm({ cwd: null }, 'Cart', facts).form.cwd).toBe('/other');
    // Its transcript is not read: the prompt is left to write, and no model claimed.
    const poor = sessionForm(s, 'Cart', null).form;
    expect(poor).toMatchObject({ name: 'Cart', prompt: '', cwd: FOLDER, model: 'default' });
    const none = sessionForm(s, 'Cart', { ...facts, model: '<synthetic>' }).form;
    expect(none.model).toBe('default');
  });
});

describe('what a run found', () => {
  const found = 'Result line: 3 pull requests wait for review';

  test('is on the routine’s line, in its last-run words, and on the run’s line', () => {
    const r = routine({ lastRun: run({ result: found }) });
    const row = routineRow(r, NOW, fmt);
    expect(row.said).toBe(`Done, 2 h ago: ${found}`);
    expect(row.last).toBe(`Last run: Done, 2 h ago: ${found}`);
    expect(runLine(run({ result: found, output: `Long.\n${found}` }), fmt)).toMatchObject({
      gist: found,
      output: `Long.\n${found}`,
    });
  });

  test('a run with none, and one of an older server, say what they said before', () => {
    for (const result of [null, undefined, '  ']) {
      const r = routine({ lastRun: run({ result }) });
      expect(routineRow(r, NOW, fmt).said).toBe('Done, 2 h ago');
      expect(runLine(run({ result }), fmt).gist).toBeNull();
    }
  });

  test('a run that went wrong says why first; one with nothing to report says so', () => {
    const limit = run({ outcome: 'limit', why: 'Stopped at 60 minutes of work.', result: found });
    expect(runLine(limit, fmt).gist).toBe('Stopped at 60 minutes of work.');
    expect(runLine(run({ result: 'nothing to report' }), fmt).gist).toBe('nothing to report');
  });
});

describe('the next times', () => {
  const skipOf = (over: Partial<RoutineView>) =>
    routineMenu(routine(over)).find((e) => e.id === 'skip')?.disabled;

  test('Skip the next one is in the menu, and says why when there is none', () => {
    expect(skipOf({})).toBeNull();
    expect(skipOf({ state: 'paused', nextAt: null })).toBe('It is paused: no run comes.');
    expect(skipOf({ when: { kind: 'demand' }, nextAt: null })).toBe('It runs only on Run now.');
    expect(skipOf({ when: { kind: 'once', at: NOW - HOUR }, nextAt: null })).toBe(
      'It has no next run.',
    );
  });

  test('a skipped time is said while it is ahead, on the line and in the detail', () => {
    const r = routine({ nextAt: NOW + 27 * HOUR, skippedAt: NOW + 3 * HOUR });
    expect(nextWords(r, NOW, fmt)).toBe('Next run in 27 h, @18 15:00. @17 15:00 skipped');
    const row = routineRow(r, NOW, fmt);
    expect(row.second).toEqual({ text: 'Skipped @17 15:00', tone: 'plain' });
    expect(row.said).toBe('Done, 2 h ago');
    expect(routineRow(routine({ skippedAt: null }), NOW, fmt).second).toBeNull();
  });

  test('the first three times a schedule gives, at the same clock across a change of time', () => {
    // 9:00 in Prague, where summer time starts on 28 March 2027.
    const daily = {
      kind: 'repeat' as const,
      first: Date.UTC(2027, 2, 20, 8),
      repeat: { unit: 'day' as const, n: 1 },
      tz: 'Europe/Prague',
    };
    const times = comingTimes(daily, Date.UTC(2027, 2, 26, 12));
    expect(times.map((ms) => new Date(ms).toISOString())).toEqual([
      '2027-03-27T08:00:00.000Z',
      '2027-03-28T07:00:00.000Z',
      '2027-03-29T07:00:00.000Z',
    ]);
    expect(comingTimes({ kind: 'demand' }, NOW)).toEqual([]);
    expect(comingTimes({ kind: 'once', at: NOW + HOUR }, NOW)).toEqual([NOW + HOUR]);
  });

  test('the run open on arrival is the newest that came, not one skipped ahead', () => {
    const ahead = run({ id: 'ahead', outcome: 'skipped', startedAt: null, dueAt: NOW + HOUR });
    expect(newestRunId([ahead, run()], NOW)).toBe('run-1');
    expect(newestRunId([], NOW)).toBeNull();
  });
});

describe('permissions, model and effort', () => {
  test('Bypass is not offered; none of its own says what new sessions start with', () => {
    const modes = modeChoices('manual');
    expect(modes.map((c) => c.value)).toEqual([
      'default',
      'manual',
      'plan',
      'acceptEdits',
      'auto',
      'dontAsk',
    ]);
    expect(modes[0]?.label).toBe('As new sessions (Ask first)');
    expect(modeChoices(undefined)[0]?.label).toBe('As new sessions (Claude Code’s own default)');
    // Where Settings starts sessions with Bypass, following them says so, with its warning.
    expect(modeChoices('bypassPermissions')[0]).toMatchObject({
      label: 'As new sessions (Bypass permissions)',
      warn: true,
    });
    expect(effortChoices('high')[0]?.label).toBe('As new sessions (High)');
  });

  test('a run that asks waits on To do: said for Ask first, chosen or followed', () => {
    expect(modeAsks('manual', undefined)).toBe(true);
    expect(modeAsks('default', 'manual')).toBe(true);
    expect(modeAsks('auto', 'manual')).toBe(false);
  });

  test('a model typed in a terminal stays a choice', () => {
    expect(modelChoices('opus')).toHaveLength(4);
    expect(modelChoices('claude-opus-4-1').at(-1)?.value).toBe('claude-opus-4-1');
  });

  test('sent as chosen; an edit of the prompt leaves them out', () => {
    expect(routineCreate(form(), NOW)).toMatchObject({
      permissionMode: 'default',
      model: null,
      effort: null,
    });
    const chosen = form({ permissionMode: 'plan', model: 'opus', effort: 'low' });
    expect(routineCreate(chosen, NOW)).toMatchObject({
      permissionMode: 'plan',
      model: 'opus',
      effort: 'low',
    });
    const r = routine({ permissionMode: 'auto', model: 'opus', effort: 'high' });
    const edit = routineEdit(r, { ...formOf(r), prompt: 'Another.' }, NOW);
    expect(edit?.prompt).toBe('Another.');
    for (const key of ['permissionMode', 'model', 'effort']) expect(edit).not.toHaveProperty(key);
    expect(routineEdit(r, { ...formOf(r), permissionMode: 'plan' }, NOW)).toMatchObject({
      permissionMode: 'plan',
    });
  });
});

describe('the list and its keys', () => {
  const list = sortRoutines([
    routine({ id: 'off', name: 'Off', state: 'paused', pausedWhy: 'owner', nextAt: null }),
    routine({ id: 'on', name: 'Daily review' }),
    routine({
      id: 'broken',
      name: 'Backup',
      command: './scripts/backup.sh',
      state: 'paused',
      pausedWhy: 'failures',
      nextAt: null,
    }),
    routine({ id: 'new', name: 'Dependencies', state: 'proposed', nextAt: null }),
  ]);

  test('the groups, what waits first; one with none is left out', () => {
    expect(routineGroups(list).map((g) => [g.label, g.routines.map((r) => r.id)])).toEqual([
      ['Proposed', ['new']],
      ['Paused by failures', ['broken']],
      ['On', ['on']],
      ['Paused', ['off']],
    ]);
    expect(routineGroups(list.filter((r) => r.id === 'on')).map((g) => g.key)).toEqual(['on']);
  });

  test('the filter: every word, in the name, what it runs, the folder or the rule', () => {
    const found = (q: string) => filterRoutines(list, q).map((r) => r.id);
    expect(found('  ')).toHaveLength(4);
    expect(found('BACKUP')).toEqual(['broken']);
    expect(found('daily shop')).toEqual(['on']);
    expect(found('daily nothing')).toEqual([]);
  });

  test('a step stops at both ends; from nowhere it is the first line', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepLine(ids, 'a', 1)).toBe('b');
    expect(stepLine(ids, 'c', 1)).toBe('c');
    expect(stepLine(ids, 'a', -1)).toBe('a');
    expect(stepLine(ids, 'gone', 1)).toBe('a');
    expect(stepLine([], null, 1)).toBeNull();
  });

  test('the keys every list with a detail has, on this page', () => {
    const keys = bindingsFor(['everywhere', 'routines']);
    expect(
      ['j', 'ArrowDown', 'k', 'ArrowUp', 'Enter', 'o', 'e', '/', '.'].map((k) => keys.get(k)),
    ).toEqual([
      'routines.next',
      'routines.next',
      'routines.prev',
      'routines.prev',
      'routines.open',
      'routines.session',
      'routines.dismiss',
      'routines.search',
      'routines.menu',
    ]);
  });

  test('the session behind it: its last run’s, else the one that proposed it', () => {
    expect(sessionBehind(routine())).toEqual({ hosted: 'h1' });
    const proposal = { lastRun: null, createdBy: 'session' as const, createdByRef: 's-9' };
    expect(sessionBehind(proposal)).toEqual({ claude: 's-9' });
    expect(sessionBehind(routine({ lastRun: null }))).toBeNull();
  });
});

describe('the detail', () => {
  const values = (r: RoutineView) => routineFacts(r, fmt).map((f) => [f.key, f.value]);

  test('by which rules a session routine runs', () => {
    expect(values(routine())).toEqual([
      ['when', 'Every day at 15:00'],
      ['folder', '/Users/me/Work/shop'],
      ['session', 'A fresh session each run'],
      ['keeps', 'The last 10 runs’ sessions'],
      ['model', 'Claude Code’s own default'],
      ['missed', 'Ask me'],
      ['notify', 'Always'],
      ['limits', '60 min, $5, 24 runs a day'],
    ]);
  });

  test('what its session may do, its model and effort; none of its own reads as new sessions', () => {
    const start = (over: Partial<RoutineView>) =>
      Object.fromEntries(values(routine({ permissionMode: 'default', effort: null, ...over })));
    expect(start({})).toMatchObject({ permissions: 'As new sessions', effort: 'As new sessions' });
    expect(
      start({ permissionMode: 'plan', effort: 'high', model: 'claude-opus-4-1' }),
    ).toMatchObject({ permissions: 'Plan only', effort: 'High', model: 'claude-opus-4-1' });
    // Its line says a mode that acts without asking, and no other.
    const mode = (permissionMode: RoutineView['permissionMode']) =>
      routineRow(routine({ permissionMode }), NOW, fmt).mode;
    expect([mode('auto'), mode('acceptEdits'), mode('dontAsk')]).toEqual([
      'Auto',
      'Accept edits',
      'Don’t ask',
    ]);
    expect([mode('default'), mode('manual'), mode('plan'), mode(undefined)]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  test('told only when there is something to say', () => {
    const notify = routineFacts(routine({ notify: 'news' }), fmt).find((f) => f.key === 'notify');
    expect(notify?.value).toBe('When there is something to say');
    // The form keeps the choice and sends it.
    expect(formOf(routine({ notify: 'news' })).notify).toBe('news');
    expect(routineCreate(form({ notify: 'news' }), NOW)?.notify).toBe('news');
  });

  test('a command on demand: no session, no missed time, its time limit', () => {
    const keys = values(
      routine({ action: 'run', when: { kind: 'demand' }, whenText: 'On demand' }),
    );
    expect(keys.map(([key]) => key)).toEqual(['when', 'folder', 'notify', 'limits']);
    expect(keys.at(-1)?.[1]).toBe('10 min');
  });

  test('its last 30 days: runs, failures and spend; older runs do not count', () => {
    const old = run({ startedAt: NOW - 31 * 24 * HOUR, dueAt: NOW - 31 * 24 * HOUR });
    expect(monthWords([run(), run({ outcome: 'failed', spendUsd: null }), old], NOW)).toBe(
      'Last 30 days: 2 runs, 1 failed, $0.42',
    );
    expect(monthWords([old], NOW)).toBeNull();
    // As many as the server sends, all young: there may be more, so it speaks of those.
    expect(
      monthWords(
        Array.from({ length: 100 }, () => run({ spendUsd: 0.1 })),
        NOW,
      ),
    ).toBe('Last 100 runs: $10.00');
  });
});

describe('a run’s line in the history', () => {
  test('when, outcome, why, how it started, the session and what it cost', () => {
    expect(runLine(run({ trigger: 'now' }), fmt)).toEqual({
      id: 'run-1',
      when: '@17 10:00',
      outcome: 'Done',
      outcomeId: 'done',
      shape: 'done',
      why: null,
      gist: null,
      trigger: 'Run now',
      duration: '14 min',
      check: null,
      cost: '$0.42',
      exit: null,
      hostedId: 'h1',
      archived: false,
      output: null,
    });
  });

  test('a script that failed: its exit code, why and the tail of its output; late', () => {
    const line = runLine(
      run({
        outcome: 'failed',
        why: 'The command exited with 1.',
        exitCode: 1,
        output: 'rsync: connection refused\n',
        spendUsd: null,
        workMinutes: 0,
        hostedId: null,
        late: true,
      }),
      fmt,
    );
    expect(line.outcome).toBe('Failed');
    expect(line.why).toBe('The command exited with 1.');
    expect(line.shape).toBe('failed');
    expect(line.exit).toBe('exit code 1');
    expect(line.duration).toBe('60 min');
    expect(line.cost).toBeNull();
    expect(line.output).toBe('rsync: connection refused');
    expect(line.trigger).toBe('At its time, late');
  });
});

describe('a row’s menu', () => {
  test('a routine: History, Run now, Pause or Resume, Edit, and Delete last', () => {
    expect(routineMenu(routine()).map((e) => e.label)).toEqual([
      'History',
      'Run now',
      'Skip the next one',
      'Pause',
      'Edit…',
      'Duplicate…',
      'Delete',
    ]);
    expect(routineMenu(routine({ state: 'paused' })).map((e) => e.id)).toContain('resume');
    expect(routineMenu(routine()).at(-1)?.group).toBe('danger');
  });

  test('a proposal: Accept, Decline, Edit, Delete; it cannot run before it is accepted', () => {
    expect(routineMenu(routine({ state: 'proposed' })).map((e) => e.id)).toEqual([
      'accept',
      'decline',
      'edit',
      'delete',
    ]);
  });
});

describe('the form’s project choice', () => {
  const root = (path: string, worktree = false) => ({ path, worktree });

  test('one folder per project: its main checkout, never its worktrees', () => {
    expect(
      projectFolders([
        {
          name: 'shop',
          roots: [
            root('/Users/me/shop/.claude/worktrees/prj-1', true),
            root('/Users/me/shop'),
            root('/Users/me/shop/.claude/worktrees/prj-2', true),
          ],
        },
        { name: 'site', roots: [root('/Users/me/site')] },
      ]),
    ).toEqual([
      { label: 'shop', path: '/Users/me/shop' },
      { label: 'site', path: '/Users/me/site' },
    ]);
  });

  test('a project with only worktrees gives its first; one with no folder is left out', () => {
    expect(
      projectFolders([
        { name: 'shop', roots: [root('/tmp/a', true), root('/tmp/b', true)] },
        { name: 'empty', roots: [] },
      ]),
    ).toEqual([{ label: 'shop', path: '/tmp/a' }]);
  });

  test('projects that share a name carry their folder; a folder is offered once', () => {
    expect(
      projectFolders([
        { name: 'api', roots: [root('/Users/me/one/api')] },
        { name: 'api', roots: [root('/Users/me/two/api')] },
        { name: 'copy', roots: [root('/Users/me/one/api')] },
      ]),
    ).toEqual([
      { label: 'api (/Users/me/one/api)', path: '/Users/me/one/api' },
      { label: 'api (/Users/me/two/api)', path: '/Users/me/two/api' },
    ]);
  });
});

describe('a check before the session', () => {
  const typed = (over: Partial<RoutineForm> = {}): RoutineForm => ({
    ...EMPTY_FORM,
    name: 'Triage',
    prompt: 'Sort the new ones.',
    cwd: '~/Work/shop',
    check: ' gh pr list | grep . ',
    ...over,
  });
  const checked = routine({
    check: { command: 'gh pr list', seconds: 30, nothingExit: 1 },
    until: NOW + 48 * HOUR,
    maxRuns: 5,
    ran: 2,
  });

  test('sent as typed, with a time and an exit only when they are named; none is not sent', () => {
    expect(routineCreate(typed(), NOW)?.check).toEqual({ command: 'gh pr list | grep .' });
    expect(routineCreate(typed({ checkSeconds: '60', checkNothing: '1' }), NOW)?.check).toEqual({
      command: 'gh pr list | grep .',
      seconds: 60,
      nothingExit: 1,
    });
    expect(routineCreate(typed({ check: ' ' }), NOW)).not.toHaveProperty('check');
    const command = typed({ action: 'run', command: 'true' });
    expect(routineCreate(command, NOW)).not.toHaveProperty('check');
  });

  test('what is wrong with it, at its own field; not asked of a command', () => {
    expect(formProblem(typed(), NOW)).toBeNull();
    expect(checkFormProblem(typed({ checkSeconds: '301' }))?.field).toBe('checkSeconds');
    expect(formProblem(typed({ checkNothing: '100' }), NOW)).toMatchObject({
      field: 'checkNothing',
    });
    expect(checkFormProblem(typed({ checkNothing: '-1' }))?.field).toBe('checkNothing');
    const command = typed({ action: 'run', command: 'true', checkNothing: '100' });
    expect(formProblem(command, NOW)).toBeNull();
  });

  test('an edit sends it when it changed, and null once it is emptied', () => {
    const form = formOf(checked);
    expect(form).toMatchObject({ check: 'gh pr list', checkSeconds: '30', checkNothing: '1' });
    expect(routineEdit(checked, { ...form, prompt: 'Another' }, NOW)).not.toHaveProperty('check');
    expect(routineEdit(checked, { ...form, checkSeconds: '60' }, NOW)?.check).toEqual({
      command: 'gh pr list',
      seconds: 60,
      nothingExit: 1,
    });
    expect(routineEdit(checked, { ...form, check: '' }, NOW)).toMatchObject({ check: null });
  });

  test('what its exits mean, and what came of trying it', () => {
    expect(checkExitWords({ checkNothing: '' })).toContain('Exit 1 to 99 means nothing to do.');
    expect(checkExitWords({ checkNothing: '1' })).toContain('Exit 1 means nothing to do.');
    const tried = { exit: 0, ms: 1234, output: null, why: null } as const;
    expect(triedWords({ ...tried, verdict: 'start' })).toBe(
      'Exit 0 after 1.2 s: the session would start.',
    );
    expect(triedWords({ ...tried, exit: 1, verdict: 'nothing' })).toBe(
      'Exit 1 after 1.2 s: nothing to do, so no session would start.',
    );
    const late = { ...tried, exit: null, ms: 30_020, why: 'its check was stopped' };
    expect(triedWords({ ...late, verdict: 'failed' })).toBe(
      'No exit after 30 s: its check was stopped.',
    );
  });

  test('its rules and the end are in the detail; the filter finds its command', () => {
    const facts = Object.fromEntries(routineFacts(checked, fmt).map((f) => [f.key, f.value]));
    expect(facts.check).toBe('At most 30 s; exit 1 is nothing to do');
    expect(facts.ends).toBe('After @19 12:00, after 5 runs (2 so far)');
    expect(routineFacts(routine(), fmt).map((f) => f.key)).not.toContain('ends');
    expect(filterRoutines([checked, routine()], 'gh pr')).toEqual([checked]);
  });

  test('a run with nothing to do: its word, a mark that is no failure, what the check said', () => {
    const none = run({
      outcome: 'nothing',
      startedAt: null,
      hostedId: null,
      sessionId: null,
      spendUsd: null,
      workMinutes: 0,
      check: { exit: 1, ms: 1200, output: 'looking\nno open pull requests\n' },
    });
    expect(runLine(none, fmt)).toMatchObject({
      outcome: 'Nothing to do',
      shape: 'idle',
      gist: 'no open pull requests',
      check: { label: 'Check: exit 1, 1.2 s', output: 'looking\nno open pull requests\n' },
    });
    expect(routineRow(routine({ lastRun: none }), NOW, fmt).said).toBe(
      'Nothing to do, 2 h ago: no open pull requests',
    );
    expect(monthWords([none, run()], NOW)).toBe('Last 30 days: 1 run, $0.42');
    expect(runLine(run(), fmt).check).toBeNull();
  });
});

describe('an end', () => {
  const form: RoutineForm = { ...EMPTY_FORM, name: 'Watch', prompt: 'Look.', cwd: '/tmp' };

  test('a last day in words and a number of runs, read back and sent', () => {
    const f = { ...form, until: '15 jan', maxRuns: '5' };
    const last = new Date(2027, 0, 15, 23, 59, 59, 999).getTime();
    expect(formProblem(f, NOW)).toBeNull();
    expect(untilWords(f, NOW, fmt)).toBe('Ends @15 23:00');
    expect(untilWords(form, NOW, fmt)).toBeNull();
    expect(routineCreate(f, NOW)).toMatchObject({ until: last, maxRuns: 5 });
    expect(routineCreate(form, NOW)).not.toHaveProperty('until');
  });

  test('what cannot be read is said at its field; one left as it was is not asked again', () => {
    expect(formProblem({ ...form, until: 'soon' }, NOW)?.field).toBe('until');
    expect(formProblem({ ...form, maxRuns: '1.5' }, NOW)?.field).toBe('maxRuns');
    const over = formOf(routine({ until: NOW - 48 * HOUR }));
    expect(over.until).toBe('2026-12-15');
    expect(formProblem(over, NOW, { keptWhen: over.when, keptUntil: over.until })).toBeNull();
    expect(formProblem(over, NOW, { keptWhen: over.when })?.message).toBe(
      'Last day: that day has passed.',
    );
  });

  test('a finished routine: its own group, last; Edit first, no Pause, and why nothing is skipped', () => {
    const over = routine({
      id: 'r-2',
      state: 'finished',
      nextAt: null,
      finishedAt: NOW - HOUR,
      finishedWhy: 'runs',
    });
    expect(stateWord(over)).toBe('Finished');
    expect(nextWords(over, NOW, fmt)).toBe('No more runs since @17 11:00');
    const groups = routineGroups(sortRoutines([over, routine(), routine({ state: 'paused' })]));
    expect(groups.map((g) => g.key)).toEqual(['on', 'paused', 'finished']);
    expect(detailButtons(over).map((b) => b.action)).toEqual(['edit', 'run']);
    const menu = routineMenu(over);
    expect(menu.map((e) => e.id)).toEqual([
      'history',
      'run',
      'skip',
      'edit',
      'duplicate',
      'delete',
    ]);
    expect(menu.find((e) => e.id === 'skip')?.disabled).toBe('It is finished: no run comes.');
  });

  test('one that cannot run waits on the owner, in words of its own', () => {
    const blocked = routine({ state: 'paused', pausedWhy: 'blocked', failures: 0 });
    expect(stateWord(blocked)).toBe('Paused itself: it cannot run');
    expect(routineGroups([blocked])[0]?.key).toBe('failures');
    expect(detailButtons(blocked)[0]).toEqual({ action: 'resume', main: true });
  });
});
