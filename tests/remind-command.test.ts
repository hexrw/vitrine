// `vitrine remind` (src/cli/remind.ts): a session sets a reminder or event for the owner, lists,
// marks done and cancels its own; the caps per session and per day refuse with exit 2, naming the
// setting; the owner (outside a session) is not capped.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { type Db, open } from '../src/core/db.ts';
import { setSettings } from '../src/core/settings.ts';
import { makeCli } from './run-cli.ts';

const SID = 'remind-session-0001';
const cli = makeCli('vitrine-remind-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
let db: Db;

const asSession = (args: string[], sid = SID) =>
  cli.run(['remind', ...args], { env: { CLAUDE_CODE_SESSION_ID: sid } });
const asOwner = (args: string[]) =>
  cli.run(['remind', ...args], { env: { CLAUDE_CODE_SESSION_ID: '' } });

beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const rows = () =>
  db.sqlite
    .query('SELECT id, kind, title, created_by, created_by_ref, end_at, repeat FROM reminders')
    .all() as {
    id: string;
    kind: string;
    title: string;
    created_by: string;
    created_by_ref: string | null;
    end_at: number | null;
    repeat: string | null;
  }[];

describe('vitrine remind', () => {
  test('a session sets one for the owner, --list shows it, --done closes it', async () => {
    const r = await asSession(['--at', 'tomorrow 9', 'Review the release notes']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Reminder m-');
    expect(r.out).toContain('the owner’s To do');
    const [row] = rows();
    expect(row).toMatchObject({ kind: 'reminder', created_by: 'session', created_by_ref: SID });
    const list = await asSession(['--list']);
    expect(list.out).toContain('Review the release notes');
    const done = await asSession(['--done', (row?.id ?? '').slice(2, 6)]);
    expect(done.code).toBe(0);
    expect(done.out).toContain('done');
    expect((await asSession(['--list'])).out).toContain('no reminders pending');
  });

  test('--in, --repeat, an event with --until and a notice; --cancel', async () => {
    expect((await asSession(['--in', '2h', 'Check the deploy'])).code).toBe(0);
    expect((await asSession(['--at', '9:00', '--repeat', 'weekdays', 'Standup notes'])).code).toBe(
      0,
    );
    const ev = await asSession([
      '--event',
      '--at',
      'fri 14:00',
      '--until',
      'fri 16:00',
      '--before',
      '15m',
      'Release window',
    ]);
    expect(ev.code).toBe(0);
    expect(ev.out).toContain('Event m-');
    const byTitle = Object.fromEntries(rows().map((r) => [r.title, r]));
    expect(byTitle['Standup notes']?.repeat).toBe('{"unit":"week","n":1,"days":[1,2,3,4,5]}');
    expect(byTitle['Release window']).toMatchObject({ kind: 'event' });
    expect(byTitle['Release window']?.end_at).not.toBeNull();
    const id = byTitle['Check the deploy']?.id ?? '';
    const cancel = await asSession(['--cancel', id]);
    expect(cancel.code).toBe(0);
    expect(cancel.out).toContain(`cancelled ${id}`);
  });

  test('refusals: no time, a bad time, no title, another session’s reminder', async () => {
    const none = await asSession(['Something']);
    expect(none.code).toBe(1);
    expect(none.err).toContain('give one of --at WHEN');
    const bad = await asSession(['--at', 'someday', 'Something']);
    expect(bad.err).toContain('--at: not understood: someday');
    const untitled = await asSession(['--in', '1h']);
    expect(untitled.err).toContain('give the title');
    const mine = rows().find((r) => r.title === 'Standup notes')?.id ?? '';
    const other = await asSession(['--cancel', mine], 'remind-session-0002');
    expect(other.code).toBe(1);
    expect(other.err).toContain('no reminder');
  });

  test('the caps: per session per day, then all sessions per day, each named; the owner is not capped', async () => {
    setSettings(db, { reminderPerSessionDay: 4, reminderPerDay: 5 });
    // This session has made 4 today: the next is refused by its own cap.
    const own = await asSession(['--in', '3h', 'One more']);
    expect(own.code).toBe(2);
    expect(own.err).toContain('setting reminderPerSessionDay');
    // Another session makes one (5 in all), then the day's cap refuses a third session.
    expect((await asSession(['--in', '3h', 'From two'], 'remind-session-0002')).code).toBe(0);
    const all = await asSession(['--in', '3h', 'From three'], 'remind-session-0003');
    expect(all.code).toBe(2);
    expect(all.err).toContain('setting reminderPerDay');
    const owner = await asOwner(['--in', '3h', 'Mine']);
    expect(owner.code).toBe(0);
    expect(rows().find((r) => r.title === 'Mine')?.created_by).toBe('owner');
  });
});
