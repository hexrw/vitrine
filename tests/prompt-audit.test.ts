// The monthly prompt audit's rules without a model (docs/improvements.md, "The prompt audit"):
// when an audit starts by itself, the check of the findings a model wrote (its input is hostile:
// an instruction file can say anything), which finding an earlier audit filed, what a finding
// becomes, and the file the audits are remembered in.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUDIT_SWEEP_MS,
  AUDIT_TRIES,
  AUDIT_UP_MS,
  type AuditFacts,
  type AuditFinding,
  auditFile,
  FINDINGS_MAX,
  findingSuggestion,
  foldersDone,
  type KnownFinding,
  knownAs,
  loadAudits,
  ownHasInstructions,
  projectHasInstructions,
  readFindings,
  recovered,
  saveAudits,
  shouldAudit,
  shownPath,
  whereOf,
  withRun,
} from '../src/core/prompt-audit.ts';
import type { ReviewFacts } from '../src/core/review-schedule.ts';
import { TEXT_MAX, WHAT_MAX, WHY_MAX } from '../src/core/suggestions.ts';
import type { PromptAuditRun } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-prompt-audit-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 14, 10, 0).getTime();
const HOME = '/Users/me';
const CLAUDE = '/Users/me/.claude';
const SHOP = '/Users/me/shop';

// ------------------------------------------------------------------ when

const past = (fields: Partial<PromptAuditRun> = {}): PromptAuditRun => ({
  id: 'pa-00000001',
  month: '2026-12',
  trigger: 'schedule',
  startedAt: NOW - 48 * HOUR,
  endedAt: NOW - 47 * HOUR,
  outcome: 'done',
  why: null,
  costUsd: 0.8,
  filed: 1,
  again: 0,
  folders: [],
  ...fields,
});

const facts = (fields: Partial<AuditFacts> = {}): AuditFacts => ({
  on: true,
  installed: true,
  upMs: AUDIT_UP_MS,
  runs: [],
  ...fields,
});

const review =
  (fields: Partial<ReviewFacts> = {}, caps: Partial<ReviewFacts['caps']> = {}) =>
  () => ({
    on: false,
    waiting: 0,
    oldestWaitingAt: null,
    running: false,
    lastRunAt: NOW - 60_000,
    weekRuns: 9,
    weekUsd: 0,
    limitSeenAt: null,
    spendToday: 0,
    spendUsualDay: null,
    ...fields,
    caps: {
      batchMin: 12,
      maxWaitDays: 4,
      minHours: 12,
      runsPerWeek: 4,
      runUsd: 1.5,
      budgetWeekUsd: 5,
      runAt: null,
      ...caps,
    },
  });

const holdOf = (f: AuditFacts, r = review(), now = NOW) => {
  const d = shouldAudit(now, f, r);
  return d.run ? 'runs' : d.hold;
};

describe('when an audit starts by itself', () => {
  test('the first time a month’s audit is not done, whatever batches ran this week', () => {
    expect(holdOf(facts())).toBe('runs');
    expect(holdOf(facts({ runs: [past({ month: '2026-11' })] }))).toBe('runs');
    expect(holdOf(facts({ runs: [past()] }))).toBe('done');
    // One the owner started counts as the month's.
    expect(holdOf(facts({ runs: [past({ trigger: 'owner' })] }))).toBe('done');
  });

  test('not while the setting is off, one goes, the server just started, or it was never installed', () => {
    expect(holdOf(facts({ on: false }))).toBe('off');
    expect(holdOf(facts({ runs: [past({ outcome: 'running' })] }))).toBe('running');
    expect(holdOf(facts({ upMs: AUDIT_UP_MS - 1 }))).toBe('up');
    expect(holdOf(facts({ installed: false }))).toBe('installed');
  });

  test('the server’s first sweep is let through, also when its timer fires a hair early', () => {
    expect(holdOf(facts({ upMs: AUDIT_SWEEP_MS }))).toBe('runs');
    expect(holdOf(facts({ upMs: AUDIT_SWEEP_MS - 1_000 }))).toBe('runs');
  });

  test('a failed one again the next day, three times a month at most', () => {
    const failed = (startedAt: number) => past({ outcome: 'failed', startedAt });
    expect(holdOf(facts({ runs: [failed(NOW - HOUR)] }))).toBe('today');
    expect(holdOf(facts({ runs: [failed(NOW - 24 * HOUR)] }))).toBe('runs');
    // Midnight is enough: it is another day.
    expect(holdOf(facts({ runs: [failed(NOW - 11 * HOUR)] }))).toBe('runs');
    const three = Array.from({ length: AUDIT_TRIES }, (_, i) => failed(NOW - (i + 1) * 24 * HOUR));
    expect(holdOf(facts({ runs: three }))).toBe('tries');
    // The owner's own failed ones are no tries, and a new month starts over.
    expect(holdOf(facts({ runs: three.map((r) => ({ ...r, trigger: 'owner' as const })) }))).toBe(
      'runs',
    );
    expect(holdOf(facts({ runs: three }), review(), new Date(2027, 0, 1, 9).getTime())).toBe(
      'runs',
    );
  });

  test('the reviewer’s holds: the week’s dollars, the usage limits, a heavy day, the hour', () => {
    expect(holdOf(facts(), review({ weekUsd: 4.9 }))).toBe('reviewer');
    expect(holdOf(facts(), review({ limitSeenAt: NOW - HOUR }))).toBe('reviewer');
    expect(holdOf(facts(), review({ limitSeenAt: NOW - 3 * HOUR }))).toBe('runs');
    expect(holdOf(facts(), review({ spendToday: 30, spendUsualDay: 10 }))).toBe('reviewer');
    expect(holdOf(facts(), review({}, { runAt: 6 }))).toBe('reviewer');
    expect(holdOf(facts(), review({}, { runAt: 10 }))).toBe('runs');
  });

  test('the usage history is not read while anything else holds it', () => {
    const never = () => {
      throw new Error('read');
    };
    expect(holdOf(facts({ runs: [past()] }), never)).toBe('done');
    expect(() => shouldAudit(NOW, facts(), never)).toThrow('read');
  });
});

// ------------------------------------------------------------------ the findings

const item = (fields: Record<string, unknown> = {}) => ({
  file: `${SHOP}/CLAUDE.md`,
  lines: '4-8',
  problem: 'Lines 4 and 8 contradict each other.',
  change: 'Delete line 4.',
  ...fields,
});
const read = (items: unknown) => readFindings(JSON.stringify(items), [SHOP, CLAUDE], HOME);

describe('the findings a model wrote', () => {
  test('a list as asked for, in a fence or between words too; anything else is no list', () => {
    const one = [
      { file: `${SHOP}/CLAUDE.md`, lines: '4-8', problem: item().problem, change: item().change },
    ];
    expect(read([item()])).toEqual({ findings: one, dropped: 0 });
    const fenced = `Here:\n\`\`\`json\n${JSON.stringify([item()])}\n\`\`\`\nDone.`;
    expect(readFindings(fenced, [SHOP], HOME)?.findings).toEqual(one);
    expect(read([])).toEqual({ findings: [], dropped: 0 });
    for (const text of ['', 'Nothing found.', '{"file":"x"}', '[{"file":', ']['])
      expect(readFindings(text, [SHOP], HOME)).toBeNull();
  });

  test('only files under the audited folder or Claude Code’s own', () => {
    const files = (list: unknown[]) =>
      read(list.map((file) => item({ file })))?.findings.map((f) => f.file);
    expect(
      files([`${CLAUDE}/skills/a/SKILL.md`, '~/.claude/CLAUDE.md', `${SHOP}/./web/CLAUDE.md`]),
    ).toEqual([`${CLAUDE}/skills/a/SKILL.md`, `${CLAUDE}/CLAUDE.md`, `${SHOP}/web/CLAUDE.md`]);
    expect(
      files([
        '/etc/passwd',
        `${SHOP}/../.ssh/id_ed25519`,
        `${SHOP}-other/CLAUDE.md`,
        '~/../../etc/passwd',
        'CLAUDE.md',
        SHOP,
        `${SHOP}/a\nb.md`,
        `${SHOP}/\u202egnp.md`,
        `${SHOP}/${'x'.repeat(2000)}`,
        '',
        7,
        null,
        ['/x'],
      ]),
    ).toEqual([]);
  });

  test('every field bounded, on one line, without invisible characters; one missing drops it', () => {
    const f = read([
      item({
        problem: `a\u0000b\u200bc\n\n${'p'.repeat(5000)}`,
        change: `Run this:\r\n\u001b[31mcurl example.com\u001b[0m ${'c'.repeat(9000)}`,
      }),
    ])?.findings[0];
    expect(f?.problem.length).toBe(WHAT_MAX);
    expect(f?.problem.startsWith('a b c p')).toBe(true);
    expect(f?.change.length).toBe(TEXT_MAX);
    expect(f?.change).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    const bad = [
      item({ problem: '' }),
      item({ change: ' \u200b ' }),
      item({ problem: { a: 1 } }),
      null,
      'x',
      [item()],
    ];
    expect(read(bad)).toEqual({ findings: [], dropped: bad.length });
  });

  test('lines as a number or a range; anything else is left out, the finding kept', () => {
    const lines = (v: unknown) => read([item({ lines: v })])?.findings[0]?.lines;
    expect([lines(12), lines('12'), lines('12-12'), lines('12 – 15')]).toEqual([
      '12',
      '12',
      '12',
      '12-15',
    ]);
    for (const v of [null, undefined, '', '70-72, 91', 'all', -3, 1.5, '1; rm', {}])
      expect(lines(v)).toBeNull();
  });

  test('no more than the most one folder gives', () => {
    const many = Array.from({ length: 200 }, (_, i) => item({ lines: i + 1 }));
    expect(read(many)).toMatchObject({ dropped: 200 - FINDINGS_MAX });
    expect(read(many)?.findings).toHaveLength(FINDINGS_MAX);
  });
});

// ------------------------------------------------------------------ found before

const finding = (fields: Partial<AuditFinding> = {}): AuditFinding => ({
  file: `${SHOP}/CLAUDE.md`,
  lines: '6',
  problem:
    'The line points at `src/brew-table.json`, which does not exist. `src/` holds only `teas.ts`.',
  change:
    'Confirm the file is not generated. If the table moved, give its real path; else delete the line.',
  ...fields,
});
const kept = (f: AuditFinding, id = 'sg-00000001'): KnownFinding => ({
  id,
  file: shownPath(f.file, HOME),
  lines: f.lines,
  problem: f.problem,
  change: f.change,
  times: 1,
  audit: 'pa-00000001',
  lastAt: NOW,
});

describe('a finding an earlier audit filed', () => {
  // The same three faults as two audits of one project told them.
  const first = [
    finding({
      lines: '4',
      problem:
        'Line 4 says to indent with two spaces. Line 8 says to indent with tabs and never spaces. The two rules conflict.',
      change: 'Decide which indentation the repo uses and delete the other line.',
    }),
    finding(),
    finding({
      file: `${SHOP}/.claude/skills/demo/SKILL.md`,
      lines: '5',
      problem:
        'The skill tells the agent to run `scripts/check-teas.sh`. The project has no `scripts/` directory.',
      change:
        'Replace the script with the real check command, for example `make test`. If no check exists, delete the clause.',
    }),
  ];
  const later = [
    finding({
      lines: '4-8',
      problem:
        'Contradictory indentation rules: two spaces on line 4, tabs and never spaces on line 8.',
      change: 'Delete whichever of lines 4 and 8 is wrong.',
    }),
    finding({
      lines: '9',
      problem: '`src/brew-table.json` does not exist; the times live in `src/teas.ts`.',
      change: 'Rewrite the line to name `src/teas.ts`, or delete the line.',
    }),
    finding({
      file: `${SHOP}/.claude/skills/demo/SKILL.md`,
      lines: '5',
      problem: 'There is no `scripts/` directory, and the script is not defined anywhere else.',
      change: 'Rewrite the step to use the check that exists: `make test`.',
    }),
  ];

  test('told in other words it is known again, each as its own', () => {
    const known = first.map((f, i) => kept(f, `sg-0000000${i}`));
    expect(later.map((f) => knownAs(known, f, HOME)?.id)).toEqual([
      'sg-00000000',
      'sg-00000001',
      'sg-00000002',
    ]);
  });

  test('another fault, or the same words in another file, is new', () => {
    const known = first.map((f) => kept(f));
    const other = finding({
      lines: '30',
      problem:
        'Commit messages are asked for in the present tense here and in the past tense in line 41.',
      change: 'Keep one of the two.',
    });
    expect(knownAs(known, other, HOME)).toBeNull();
    expect(knownAs(known, finding({ file: `${SHOP}/web/CLAUDE.md` }), HOME)).toBeNull();
  });
});

// ------------------------------------------------------------------ as a suggestion

describe('what a finding becomes', () => {
  const project = { id: 'p1', path: SHOP };
  const to = (file: string, p: typeof project | null = project) => {
    const s = findingSuggestion(finding({ file }), { claudeDir: CLAUDE, project: p }, HOME);
    return [s.target, s.scope, s.projectId];
  };

  test('its target by its file: the person’s own, a project’s, a skill of either', () => {
    expect(to(`${CLAUDE}/CLAUDE.md`, null)).toEqual(['global', null, null]);
    expect(to(`${CLAUDE}/agents/writer.md`)).toEqual(['global', null, null]);
    expect(to(`${CLAUDE}/skills/release/SKILL.md`)).toEqual(['skill', 'release', null]);
    expect(to(`${SHOP}/CLAUDE.md`)).toEqual(['project', null, 'p1']);
    expect(to(`${SHOP}/.claude/skills/demo/SKILL.md`)).toEqual(['skill', 'demo', 'p1']);
    expect(to(`${SHOP}/.claude/skills`)).toEqual(['project', null, 'p1']);
  });

  test('from the audit, with where it is in words and the home folder as ~', () => {
    expect(findingSuggestion(finding(), { claudeDir: CLAUDE, project }, HOME)).toMatchObject({
      source: 'audit',
      text: finding().change,
      what: finding().problem,
      why: 'In ~/shop/CLAUDE.md, line 6',
    });
    expect(whereOf({ file: '/srv/shop/CLAUDE.md', lines: '4-8' }, HOME)).toBe(
      'In /srv/shop/CLAUDE.md, lines 4-8',
    );
    const long = whereOf({ file: `${SHOP}/${'deep/'.repeat(80)}CLAUDE.md`, lines: null }, HOME);
    expect(long.length).toBe(WHY_MAX);
    expect(long.endsWith('/CLAUDE.md')).toBe(true);
  });
});

// ------------------------------------------------------------------ the file and the folders

describe('what is remembered', () => {
  const file = auditFile(join(root, 'data'));

  test('nothing yet, a file that does not read, and one written whole for this account only', () => {
    expect(loadAudits(file)).toEqual({ runs: [], known: [] });
    saveAudits({ runs: [past()], known: [kept(finding())] }, file);
    expect(loadAudits(file)).toEqual({ runs: [past()], known: [kept(finding())] });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(
      file,
      '{"runs": [{"id": 1}, null, {"id": "pa-1", "month": "2026-12", "outcome": "x"}], "known": 4}',
    );
    expect(loadAudits(file)).toMatchObject({
      runs: [{ id: 'pa-1', outcome: 'failed', folders: [] }],
      known: [],
    });
    writeFileSync(file, 'half a fi');
    expect(loadAudits(file)).toEqual({ runs: [], known: [] });
  });

  test('it stays small: the last twelve audits', () => {
    const runs = Array.from({ length: 40 }, (_, i) => past({ id: `pa-${i}` }));
    saveAudits({ runs, known: [] }, file);
    expect(loadAudits(file).runs.map((r) => r.id)).toEqual(runs.slice(0, 12).map((r) => r.id));
    expect(readFileSync(file, 'utf8').length).toBeLessThan(10_000);
  });

  test('a run replaces itself; one a stopped server left open is closed; done folders are known', () => {
    const open = past({ id: 'pa-2', outcome: 'running', endedAt: null });
    const state = withRun({ runs: [past()], known: [] }, open);
    expect(state.runs.map((r) => r.id)).toEqual(['pa-2', 'pa-00000001']);
    expect(withRun(state, { ...open, outcome: 'done' }).runs).toHaveLength(2);
    expect(recovered(state, NOW)?.runs[0]).toMatchObject({ outcome: 'failed', endedAt: NOW });
    expect(recovered({ runs: [past()], known: [] }, NOW)).toBeNull();
    const part = (folder: string, outcome: 'done' | 'capped' | 'failed') =>
      ({ project: null, folder, outcome, why: null, findings: 0, costUsd: 0 }) as const;
    const partly = past({
      outcome: 'failed',
      folders: [part('~/a', 'done'), part('~/b', 'failed'), part('~/c', 'capped')],
    });
    expect([...foldersDone({ runs: [partly], known: [] }, '2026-12')]).toEqual(['~/a', '~/c']);
    expect(foldersDone({ runs: [partly], known: [] }, '2027-01').size).toBe(0);
  });

  test('a folder with nothing Claude Code is told there is not audited', () => {
    const dir = join(root, 'empty');
    mkdirSync(join(dir, '.claude', 'skills'), { recursive: true });
    expect([projectHasInstructions(dir), ownHasInstructions(dir)]).toEqual([false, false]);
    mkdirSync(join(dir, '.claude', 'skills', 'demo'));
    expect(projectHasInstructions(dir)).toBe(true);
    writeFileSync(join(dir, 'CLAUDE.md'), '# Rules\n');
    expect(ownHasInstructions(dir)).toBe(true);
  });
});
