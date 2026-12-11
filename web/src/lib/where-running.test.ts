import { describe, expect, test } from 'bun:test';
import type { HostedSession, LiveWhere } from '@shared/types';
import { rowDetail } from './terminal-list';
import { elsewhereNote, whereFull, wherePhrase, whereShort } from './where-running';

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'h1',
  title: 'Billing export',
  cwd: '/Users/me/Work/shop',
  claudeSessionId: 'c1',
  backing: 'terminal',
  state: 'sleeping',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  exitedAt: null,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  ...over,
});

const NOW = new Date(2026, 11, 11, 11, 0).getTime();
const SINCE = new Date(2026, 11, 11, 10, 2).getTime();

const where = (over: Partial<LiveWhere> = {}): LiveWhere => ({
  kind: 'terminal',
  program: 'WezTerm',
  name: 'WezTerm',
  inside: null,
  tty: 'ttys003',
  pid: 4711,
  since: SINCE,
  ...over,
});

describe('where, in words', () => {
  test('each kind of place', () => {
    expect(wherePhrase(where())).toBe('in WezTerm');
    expect(
      wherePhrase(
        where({ kind: 'multiplexer', name: 'tmux', inside: { kind: 'terminal', name: 'iTerm2' } }),
      ),
    ).toBe('in tmux inside iTerm2');
    expect(
      wherePhrase(
        where({ kind: 'multiplexer', name: 'tmux', inside: { kind: 'ssh', name: 'SSH' } }),
      ),
    ).toBe('in tmux over SSH');
    expect(wherePhrase(where({ kind: 'editor', name: 'VS Code' }))).toBe('in VS Code');
    expect(wherePhrase(where({ kind: 'ssh', name: 'SSH' }))).toBe('over SSH');
    expect(wherePhrase(where({ kind: 'background', name: null, program: null, tty: null }))).toBe(
      'in the background, with no terminal',
    );
    expect(wherePhrase(where({ kind: 'unknown', name: null, program: null }))).toBeNull();
    expect(wherePhrase(null)).toBeNull();
  });

  test('the row says where in short; the pane and tooltip say all of it', () => {
    expect(whereShort(where())).toBe('Running elsewhere: in WezTerm');
    expect(whereShort(null)).toBe('Running elsewhere: close it there first');
    expect(whereFull(where(), NOW)).toMatch(/^Running elsewhere: in WezTerm, since 10:02/);
    expect(whereFull(where(), NOW)).toEndWith('(pid 4711, ttys003)');
    expect(whereFull(where({ kind: 'unknown', name: null, since: null, tty: null }), NOW)).toBe(
      'Running elsewhere (pid 4711)',
    );
    // Nothing read (ps failed, or not yet): only the word.
    expect(whereFull(undefined, NOW)).toBe('Running elsewhere');
  });
});

describe('a record brought over from herdr whose session now runs in a terminal window', () => {
  const record = hosted({
    origin: 'herdr',
    originRef: 'wA:p1',
    startedAt: null,
    liveElsewhere: true,
    liveWhere: where(),
  });

  test('its row and its pane name the terminal, never herdr', () => {
    const row = rowDetail(record, true, NOW);
    expect(row).toEqual({ text: 'Running elsewhere: in WezTerm', tone: 'elsewhere' });
    const note = elsewhereNote(record, record.liveWhere, NOW);
    // The time as the app writes clock times (10:02, or 10:02 AM).
    expect(note).toMatch(
      /^Running elsewhere: in WezTerm, since 10:02\b[^(]*\(pid 4711, ttys003\)\./,
    );
    expect(note).toContain('It has not run in Vitrine yet');
    expect(note).not.toContain('herdr');
  });

  test('ran here before, resumed by hand elsewhere: close it there before waking it here', () => {
    const note = elsewhereNote(hosted({ liveElsewhere: true }), where(), NOW);
    expect(note).toContain('in WezTerm');
    expect(note).toContain('Close it there before waking it here');
  });

  test('herdr is said only when its process runs in herdr now', () => {
    const inHerdr = hosted({
      origin: 'herdr',
      liveElsewhere: true,
      liveWhere: where({
        kind: 'multiplexer',
        program: 'herdr',
        name: 'herdr',
        inside: { kind: 'terminal', name: 'WezTerm' },
      }),
    });
    expect(rowDetail(inHerdr, true, NOW).text).toBe('Running elsewhere: in herdr inside WezTerm');
  });

  test('not read yet: only "Running elsewhere", with what to do', () => {
    const unread = hosted({ liveElsewhere: true, liveWhere: null });
    expect(rowDetail(unread, true, NOW).text).toBe('Running elsewhere: close it there first');
    expect(elsewhereNote(unread, null, NOW)).toStartWith('Running elsewhere. Close it there');
  });
});
