// A session ends itself (docs/sessions.md, "A session ends itself"): what `vitrine session sleep`,
// and `vitrine session archive` or `session stop` on the session that runs them, do. Ending a
// session in the middle of the turn that asks would cut its own command off, so nothing happens at
// once: the entry is kept (src/core/self-control.ts) and the server does it once the turn has
// ended. As with `vitrine wake`, only a session Vitrine runs, and only for itself. The owner, at a
// shell outside any session, names the session whose entry --status shows and --cancel takes back.
// Exit codes: 0 scheduled, 2 the setting is off, 3 not a session Vitrine runs, 1 otherwise.
import type { Db } from '../core/db.ts';
import { type HostedRow, TERMINAL_ENV } from '../core/hosted.ts';
import type { ScheduleRow } from '../core/schedule-store.ts';
import {
  archiveBlocks,
  askSelf,
  dropSelf,
  latestSelf,
  selfLeftOpen,
  selfView,
} from '../core/self-control.ts';
import { getSettings } from '../core/settings.ts';
import { ensureSession } from '../core/store.ts';
import { settingOf } from '../shared/settings-registry.ts';
import type { SelfControlAction } from '../shared/types.ts';
import { die, type Input, type OptionSpec } from './args.ts';
import { sessionId } from './common.ts';
import { hostedOf } from './wake.ts';

const EXIT_OFF = 2;
const EXIT_NOT_HOSTED = 3;
const WHY_MAX = 300;

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const WILL: Record<SelfControlAction, string> = {
  sleep: 'goes to sleep',
  archive: 'is archived',
};
const NAME: Record<SelfControlAction, string> = { sleep: 'sleep', archive: 'archive' };

/** Whether `row` is the session whose Bash runs this command; never in a person's own terminal. */
export function isOwn(row: Pick<HostedRow, 'id' | 'claudeSessionId'>): boolean {
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) return false;
  return row.claudeSessionId === sid || row.id === process.env[TERMINAL_ENV];
}

/** Schedules it, or refuses with what stands in the way and the command that clears it. */
export function askForSelf(db: Db, input: Input, action: SelfControlAction): void {
  const sid = sessionId(input);
  if (getSettings(db).sessionSelfControl === false) {
    die(
      `refused: the setting "${settingOf('sessionSelfControl')?.label}" is off (sessionSelfControl), ` +
        'and only the owner turns it on, in Settings, Sessions. They put this session to sleep ' +
        'with Stop or archive it with Done, on the Sessions page',
      EXIT_OFF,
    );
  }
  const where = hostedOf(db, sid);
  if ('why' in where) {
    die(
      `refused: Vitrine does not run this session (${where.why}), so it cannot end it. ` +
        'Tell the person: close its terminal yourself',
      EXIT_NOT_HOSTED,
    );
  }
  const why = (input.str('why') ?? '').replace(/\s+/g, ' ').trim();
  if (why.length > WHY_MAX) die(`--why is one line, at most ${WHY_MAX} characters`, 1);
  let closes = '';
  if (action === 'archive') {
    if (!why) die('give --why "<one line>": what was finished, for the owner to read', 1);
    const left = selfLeftOpen(db, sid, where.row.id);
    const blocks = archiveBlocks(left, input.flag('anyway'));
    if (blocks.length > 0) die(`not archived: ${blocks.join('; ')}`, 1);
    const n = left.actions;
    if (n > 0)
      closes = ` ${n === 1 ? 'Its open action item closes' : `Its ${n} open action items close`} with it.`;
  }
  ensureSession(db, sid, { cwd: process.cwd() });
  askSelf(db, {
    action,
    hostedId: where.row.id,
    sessionId: sid,
    why: why || null,
    anyway: input.flag('anyway'),
  });
  console.log(
    `This session ${WILL[action]} once this turn has ended: end your turn now.${closes} ` +
      `vitrine session ${NAME[action]} --cancel takes it back.`,
  );
}

type Named = Pick<HostedRow, 'id' | 'claudeSessionId' | 'title'>;

/**
 * Whose entry --status and --cancel are about: inside a session, its own and no other's (the allow
 * rule for `vitrine session sleep` lets a session run it with no permission prompt); for the owner
 * at a shell, the session they name.
 */
function aboutWhom(input: Input, named: readonly Named[]): { sid: string | null; name: string } {
  const [row, more] = named;
  if (more) die('--status and --cancel are about one session: name one');
  const inside = !!(process.env.CLAUDE_CODE_SESSION_ID || process.env[TERMINAL_ENV]);
  if (row && !(inside && isOwn(row))) {
    if (inside) {
      die(
        'inside a session, --status and --cancel are about that session: leave the id out. ' +
          'What another session scheduled is taken back by the owner, at a shell or on the Sessions page',
      );
    }
    return { sid: row.claudeSessionId, name: row.title || row.id.slice(0, 8) };
  }
  if (!row && !inside && !input.str('session') && !process.env.VITRINE_SESSION) {
    die('outside a session, name the one it is about: vitrine session sleep --status ID');
  }
  return { sid: sessionId(input), name: 'this session' };
}

/** Takes back what a session asked for, whichever of the two it was. */
export function cancelSelf(db: Db, input: Input, named: readonly Named[] = []): void {
  const { sid, name } = aboutWhom(input, named);
  const by = named.length > 0 && !process.env.CLAUDE_CODE_SESSION_ID ? 'owner' : 'session';
  const dropped = sid ? dropSelf(db, sid, by, by) : null;
  console.log(
    dropped
      ? `taken back: ${name} stays (${NAME[selfView(dropped).action]}, asked at ${clock(dropped.createdAt)})`
      : 'nothing scheduled',
  );
}

const DROPPED: Partial<Record<string, string>> = {
  session: 'taken back',
  owner: 'cancelled by the owner',
  prompted: 'dropped: a new prompt came first',
  'left-open': 'not done: a question or a wake-up was left open',
  late: 'dropped: over an hour had passed since its turn ended',
  off: 'dropped: the setting was turned off',
  gone: 'dropped: its terminal ran another session by then',
};

function outcome(row: ScheduleRow): string {
  if (row.state === 'active') return 'scheduled: done once its turn has ended';
  if (row.state === 'done') return `done${row.lastAt ? ` at ${clock(row.lastAt)}` : ''}`;
  return DROPPED[row.why ?? ''] ?? 'dropped';
}

/** What a session asked for last, and what became of it. */
export function statusSelf(db: Db, input: Input, named: readonly Named[] = []): void {
  const { sid, name } = aboutWhom(input, named);
  const [row] = sid ? latestSelf(db, sid) : [];
  if (!row) {
    console.log(`${name} has not asked to sleep or to be archived`);
    return;
  }
  const { action, why, at } = selfView(row);
  console.log(`${clock(at)} ${NAME[action]}: ${outcome(row)}${why ? ` ("${why}")` : ''}`);
}

/** The options only a session's own sleep and archive take. */
export const SELF_FLAGS: OptionSpec[] = [
  {
    name: 'cancel',
    type: 'boolean',
    help: 'take back what this session asked for, before it is done (the owner: of the session named)',
  },
  {
    name: 'status',
    type: 'boolean',
    help: 'what this session asked for last, and what became of it (the owner: the session named)',
  },
];
