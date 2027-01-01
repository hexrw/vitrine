// `vitrine session move`: a session moved to a linked computer (docs/computers.md, "Moving a
// session"), for the person's own shell. The server does it (src/server/move/); this asks it, says
// each step as it comes and ends with 0 only once the session has arrived there.
import { linkedComputers } from '../core/computers.ts';
import { type Db, open } from '../core/db.ts';
import { findHosted, HostedError } from '../core/hosted.ts';
import { sizeWords } from '../core/move/plan.ts';
import { rest } from '../core/rest.ts';
import { getSession } from '../core/store.ts';
import { terminalToken } from '../daemon/paths.ts';
import type {
  SessionMoveLine,
  SessionMovePlan,
  SessionMoveRefusal,
  SessionMoveResponse,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession } from './common.ts';
import { base } from './vault.ts';

/** Why a session moves none, itself included: it would send its work to another computer. */
const OWNER_MOVES =
  'only the owner moves a session: with vitrine session move outside a Claude Code session';
const LOOK_MS = 700;

/** Either answer of a session's move: the plan is null when none was asked for. */
type MoveAnswer = Partial<SessionMoveResponse & Pick<SessionMoveRefusal, 'error'>>;

/** The Claude session the person named: by a hosted record, or by its own id. */
function sessionNamed(db: Db, ref: string): string {
  if (getSession(db, ref)) return ref;
  try {
    const id = findHosted(db, ref).claudeSessionId;
    if (id) return id;
  } catch (error) {
    if (!(error instanceof HostedError)) throw error;
    die(error.message, 1);
  }
  die('that session has no conversation yet: there is nothing to move', 1);
}

/** A linked computer by its name, or by the beginning of its id. */
function computerNamed(db: Db, ref: string): string {
  const linked = linkedComputers(db);
  const wanted = ref.trim().toLowerCase();
  const named = linked.filter((one) => one.name.toLowerCase() === wanted);
  const found = named.length > 0 ? named : linked.filter((one) => one.id.startsWith(wanted));
  const [one, another] = found;
  if (one && !another) return one.id;
  const names = linked.map((c) => c.name).join(', ');
  if (another) die(`several linked computers are called ${ref}: give the id of one`, 2);
  die(
    names
      ? `no linked computer is called ${ref}. Linked: ${names}`
      : 'no computer is linked with this one: link it in Settings, Computers',
    1,
  );
}

async function ask(
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<{ ok: boolean; answer: MoveAnswer }> {
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      method,
      headers: {
        'x-vitrine-token': terminalToken(),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    die(`cannot reach Vitrine at ${base()}: is its server running? (vitrine doctor)`, 1);
  }
  return { ok: res.ok, answer: (await res.json().catch(() => ({}))) as MoveAnswer };
}

function printPlan(plan: SessionMovePlan): void {
  const list = (title: string, lines: readonly SessionMoveLine[]) => {
    if (lines.length === 0) return;
    console.log(`\n${title}`);
    for (const { text } of lines) console.log(`  - ${text}`);
  };
  console.log(`To ${plan.computer.name}${plan.folder ? `, in ${plan.folder}` : ''}`);
  list('In the way', plan.inTheWay);
  list('May stop it', plan.doubts);
  list('Goes', plan.goes);
  list('Stays', plan.stays);
  list('Lost', plan.lost);
  if (plan.asked.length > 0) {
    console.log(
      `\nPaused: ${plan.asked.map((r) => r.name).join(', ')} (routines that go on in it)`,
    );
  }
  if (plan.compactFirst) {
    console.log(
      '\nIts conversation is large: vitrine compact first makes the first answer cheaper',
    );
  }
  console.log(`\nAt most ${sizeWords(plan.bytes)} are sent`);
}

async function moveCommand(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_MOVES, 2);
  const db = open();
  const id = sessionNamed(db, input.str('id') ?? '');
  const at = `/api/sessions/${encodeURIComponent(id)}/move`;
  if (input.flag('cancel')) {
    const { ok, answer } = await ask('POST', `${at}/cancel`, {});
    if (!ok) die(answer.error ?? 'it was not cancelled', 1);
    return console.log('cancelled: what was done is being taken back');
  }
  const to = input.str('to');
  if (!to) die('--to: the linked computer it goes to', 2);
  const computer = computerNamed(db, to);
  db.sqlite.close();
  const folder = input.str('folder') ?? null;
  if (input.flag('plan')) {
    const query = new URLSearchParams({ to: computer, ...(folder ? { folder } : {}) });
    const { ok, answer } = await ask('GET', `${at}?${query}`);
    if (!ok || !answer.plan) die(answer.error ?? 'the plan could not be made', 1);
    printPlan(answer.plan);
    if (answer.plan.inTheWay.length > 0) process.exitCode = 1;
    return;
  }
  const when = input.flag('wrap-up') ? 'wrap-up' : 'now';
  const began = await ask('POST', at, { computer, when, folder });
  if (!began.ok) {
    if (began.answer.plan) printPlan(began.answer.plan);
    die(began.answer.error ?? 'it was not moved', 1);
  }
  let printed = '';
  for (let { answer } = began; ; { answer } = await ask('GET', at)) {
    const { move, moved } = answer;
    if (!move) die(answer.error ?? 'Vitrine lost sight of the move', 1);
    if (moved && move.state === 'over') {
      return console.log(`${moved.words}${moved.url ? `: ${moved.url}` : ''}`);
    }
    if (move.state === 'undone' || move.state === 'kept') {
      die(`not moved: ${move.why ?? 'it was taken back'}. The session is here as before`, 1);
    }
    const line = `${move.words}${move.why ? ` (${move.why})` : ''}`;
    if (line !== printed) console.log(line);
    printed = line;
    await rest(LOOK_MS);
  }
}

export const sessionMoveCommand: CommandSpec = {
  name: 'session move',
  group: 'sessions',
  summary: 'Move a session to a linked computer, with its conversation, its work and its page',
  details: [
    'The session stops here, goes over the link and starts there under the same id; here a signpost ' +
      'stays. Its folder’s work goes along as it is, committed or not, and nothing is pushed. Files ' +
      'git ignores stay, .env and its like among them. --plan says what would go, what would stay and ' +
      'what is in the way, and moves nothing.',
    'It is moved when its turn has ended. Each step is printed; the command ends with 0 only once ' +
      'the session runs there. Until then a step that fails is taken back and the session wakes here. ' +
      'Ctrl+C ends the printing, not the move: --cancel does that.',
    'The other computer lets this one start sessions there (Host, in its Settings, Computers, ' +
      'What it may do here), and has a clone of the repository.',
    'Only the owner moves a session: refused inside a Claude Code session.',
  ],
  args: [{ name: 'id', help: 'the session: its id or a prefix of it, or its Claude session id' }],
  options: [
    {
      name: 'to',
      type: 'string',
      metavar: 'COMPUTER',
      help: 'the linked computer: its name or id',
    },
    { name: 'plan', type: 'boolean', help: 'print what would happen, and move nothing' },
    { name: 'wrap-up', type: 'boolean', help: 'ask it first to finish what it is at' },
    {
      name: 'folder',
      type: 'string',
      metavar: 'PATH',
      help: 'the folder to make there (default: beside the repository there)',
    },
    { name: 'cancel', type: 'boolean', help: 'take back a move that is under way' },
  ],
  examples: [
    'vitrine session move 3f2a --to office-server --plan',
    'vitrine session move 3f2a --to office-server --wrap-up',
  ],
  run: moveCommand,
};
