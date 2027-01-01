// The doctor's first line (src/core/doctor-verdict.ts): it works or not, and which lines to look at.
import { describe, expect, test } from 'bun:test';
import { type DoctorLine, doctorVerdict, toLookAt } from '../src/core/doctor-verdict.ts';

/** A healthy install, as the doctor says it. */
const WELL: DoctorLine[] = [
  { label: 'schema', value: "57, this build's own" },
  { label: 'server', value: 'up at http://localhost:4747' },
  { label: 'web ui', value: 'built in /Users/me/vitrine/web/dist' },
  { label: 'secrets', value: 'no /Users/me/vitrine/data/secrets.env' },
  { label: '', value: 'unset: GITHUB_TOKEN, GITLAB_TOKEN' },
  { label: 'page', value: '0 items, missing: goal, criteria' },
  { label: 'hooks', value: 'installed in /Users/me/.claude/settings.json' },
  { label: 'heavy slot', value: 'on; its hooks installed' },
  { label: 'sessions', value: 'daemon up (pid 12, protocol 9), 0 of 0 sessions running' },
  {
    label: 'claude code',
    value: 'Claude Code 99.0.0: new enough (2.1.326 or newer), at /bin/claude',
  },
  { label: 'node', value: '/usr/local/bin/node' },
];
const but = (...changed: DoctorLine[]): DoctorLine[] =>
  WELL.map((line) => changed.find((c) => c.label === line.label) ?? line);

describe('the verdict of vitrine doctor', () => {
  test('a healthy install works, and nothing needs attention', () => {
    expect(toLookAt(WELL)).toEqual([]);
    expect(doctorVerdict(WELL)).toBe('Vitrine works. Nothing needs your attention.');
  });

  test('what is not needed for the page is counted and named, and Vitrine still works', () => {
    const lines = [
      ...but({ label: 'node', value: 'missing (only screenshots and recordings need it)' }),
      { label: 'ffmpeg', value: 'missing' },
      { label: 'ffprobe', value: 'missing' },
    ];
    expect(doctorVerdict(lines)).toStartWith('Vitrine works. 2 things to look at: node, ffmpeg (');
  });

  test('no server, no daemon or no Claude Code: it does not work, and those come first', () => {
    const lines = but(
      { label: 'server', value: 'NOT reachable at http://localhost:4747 (start: vitrine serve)' },
      {
        label: 'hooks',
        value: 'NOT installed in /Users/me/.claude/settings.json (vitrine hooks install)',
      },
      {
        label: 'claude code',
        value: 'Claude Code 2.0.1 is too old (/bin/claude): Vitrine needs 2.1.326 or newer',
      },
    );
    expect(doctorVerdict(lines)).toStartWith(
      'Vitrine does not work as it should. 2 things to fix: server, claude code; to look at: hooks (',
    );
    expect(
      doctorVerdict(but({ label: 'sessions', value: 'daemon NOT running on /tmp/s.sock' })),
    ).toContain('1 thing to fix: sessions');
  });

  test('every other way a line says something is wrong is seen too', () => {
    for (const [label, value] of [
      ['listens', 'THE PAGE HAS NO PASSWORD and listens on 0.0.0.0'],
      [
        'instructions',
        'from an old block in /x, and the hooks stay quiet; take it out (vitrine hooks install)',
      ],
      ['instructions', 'from the hooks: full; the markers in /x were changed by hand'],
      ['sessions', 'the daemon speaks protocol 8, this vitrine 9'],
      ['schema', 'warning: the store is at schema 99, from a newer Vitrine'],
      ['bun', 'Bun 1.3.8 is known to hang: update'],
      ['sections', 'MISSING instructions, sessions are told none: Release (no folder)'],
      ['awake', 'could not hold (always): caffeinate ended at once'],
      ['composio', 'on, US region, user vitrine_1; the last test failed at noon: refused'],
      ['audit', 'prompt audit on: the last (2026-12-28) failed: it opened no file ($0.10)'],
      ['limits', 'accounts file not used: it holds no JSON'],
    ] as const) {
      expect(toLookAt([{ label, value }])).toEqual([label]);
    }
    // An older daemon that speaks the same protocol works: it moves on at its next start.
    const older = 'the daemon started before /x was built and runs the code it started with';
    expect(toLookAt([{ label: 'sessions', value: older }])).toEqual([]);
  });

  test('a line that only mentions a fault, or tells what is off or not used yet, is none', () => {
    for (const value of [
      '/Users/me/errors.log',
      'none refused since the server started 2 min ago',
      '0 slow requests (over 1000 ms), 0 loop lags (over 200 ms); each in the server\u2019s log',
      'not holding (working): nothing works now',
      'on, but asked for nothing yet; no key',
      'prompt audit off: the last (2026-12-28) failed: it opened no file ($0.10)',
      'prompt audit on: none ran yet',
      'not known yet: read on the next helper, master or reviewer turn',
      'off; its hooks still installed (vitrine hooks install takes them out)',
      'on PATH: none (setup-browser needs one)',
      'unset: GITHUB_TOKEN',
    ]) {
      expect(toLookAt([{ label: 'some line', value }])).toEqual([]);
    }
  });

  test('a line that goes on under another counts for the one above it', () => {
    const lines: DoctorLine[] = [
      { label: 'data dir', value: '/Users/me/vitrine/data' },
      { label: '', value: 'open to other accounts: chmod 700 /Users/me/vitrine/data' },
      { label: '', value: 'warning: and once more' },
    ];
    expect(toLookAt(lines)).toEqual(['data dir']);
    expect(
      toLookAt([{ label: 'hooks', value: 'Stop missing in /x (vitrine hooks install)' }]),
    ).toEqual(['hooks']);
  });
});
