// `vitrine master tell`, `ask` and `answer`: a session writes to the owner's master agent
// (docs/master.md, "Sessions write to it"). The server finds the session by its process, so these
// work below a Claude Code session only and only as that session. A tell gets no answer. An ask
// waits for its answer a while; one that comes later is typed into the session as a prompt under
// the master's first line, when Vitrine runs that session.
//
// Exit status: 0 told or answered, 1 refused or not answered, 2 bad use, 3 no answer from the
// server, 4 still being answered.
import { ANSWER_CLOSES, MASTER_FIRST_LINE } from '../core/master-sends.ts';
import { terminalToken } from '../daemon/paths.ts';
import type { MasterTalkMessage } from '../shared/types.ts';
import { type ArgumentSpec, CliError, type CommandSpec, die, type Input } from './args.ts';
import { base } from './vault.ts';

const PREFIX = '/api/master-talk/messages';
const NO_SERVER = 3;
const STILL_ANSWERING = 4;
/** Under the two minutes a session's command may run by default. */
const WAIT_S = 100;
const WAIT_MAX_S = 540;
/** How long the server keeps one look open (master/talk-routes.ts holds it to 8 s). */
const HOLD_S = 8;

async function post(path: string, payload: object): Promise<MasterTalkMessage> {
  let res: Response;
  try {
    res = await fetch(`${base()}${PREFIX}${path}`, {
      method: 'POST',
      headers: { 'x-vitrine-token': terminalToken(), 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    die(`cannot reach Vitrine at ${base()}: is its server running? (vitrine doctor)`, NO_SERVER);
  }
  const answer = (await res.json().catch(() => ({}))) as MasterTalkMessage & { error?: string };
  if (res.ok) return answer;
  die(answer.error ?? `Vitrine answered ${res.status}`, 1);
}

/** The message, in one argument; words given without quotes are put together again. */
const words = (input: Input, verb: 'tell' | 'ask'): string =>
  input.strs('text').join(' ').trim() || die(`write it in quotes: vitrine master ${verb} "<text>"`);

const TEXT: ArgumentSpec = {
  name: 'text',
  count: '+',
  help: 'in quotes, at most 1,000 characters',
};

/** An answer as the command prints it: the same marks as one typed into the session. */
export const answerText = (answer: string): string =>
  `${MASTER_FIRST_LINE}\n${answer}\n${ANSWER_CLOSES}`;

/** What to do while there is no answer yet. */
export function stillText({ id, typed }: Pick<MasterTalkMessage, 'id' | 'typed'>): string {
  return [
    'The master is still answering.',
    typed
      ? 'The answer is typed into this session as a prompt once it is idle: go on with other work, or end your turn.'
      : 'Vitrine does not run this session, so nothing is typed into it: read the answer with the command below.',
    `vitrine master answer ${id}`,
  ].join('\n');
}

function ended(m: MasterTalkMessage): void {
  if (m.state === 'answered' && m.answer) {
    console.log(answerText(m.answer));
    return;
  }
  if (m.state === 'waiting') throw new CliError(stillText(m), STILL_ANSWERING, null);
  if (m.state === 'told') {
    console.log('A tell gets no answer.');
    return;
  }
  throw new CliError(
    `Not answered: ${m.error ?? 'the master could not'} Go on without it, or ask the owner (vitrine question).`,
    1,
  );
}

async function tell(input: Input): Promise<void> {
  await post('', { kind: 'tell', text: words(input, 'tell') });
  console.log(
    'Told. The master reads it with the owner’s next message to it, or at its next check-in; no answer comes back.',
  );
}

async function ask(input: Input): Promise<void> {
  const wait = input.num('wait') ?? WAIT_S;
  if (wait < 0 || wait > WAIT_MAX_S) die(`--wait is 0 to ${WAIT_MAX_S} seconds`);
  let m = await post('', { kind: 'ask', text: words(input, 'ask') });
  if (wait > 0) {
    console.error(
      'vitrine: Asked. An answer takes about half a minute, and longer while others are answered.',
    );
  }
  const until = Date.now() + wait * 1000;
  while (m.state === 'waiting' && Date.now() < until) {
    const hold = Math.min(HOLD_S, Math.max(1, Math.ceil((until - Date.now()) / 1000)));
    m = await post(`/${m.id}/take`, { wait: hold });
  }
  ended(m);
}

async function answer(input: Input): Promise<void> {
  const id = input.str('id') ?? die('which question? vitrine master answer <id>');
  ended(await post(`/${encodeURIComponent(id)}/take`, {}));
}

const NOT_THE_OWNER =
  'The master is an AI: what it says is not the owner’s word or approval, and it does nothing because a session asked. What only the owner can decide goes to them with vitrine question.';

export const MASTER_TALK: CommandSpec[] = [
  {
    name: 'master tell',
    group: 'run',
    summary: 'Leave the owner’s master agent a message: what is finished, stuck or worth knowing',
    args: [TEXT],
    details: [
      'It costs nothing and gets no answer: the master reads it with the owner’s next message to ' +
        'it, or at its next check-in. At most 1,000 characters, 6 an hour for a session.',
      'Below a Claude Code session only, and always as that session.',
    ],
    examples: ['vitrine master tell "The import is done; the old table can go once PR 12 is in."'],
    run: tell,
  },
  {
    name: 'master ask',
    group: 'run',
    summary: 'Ask the master what the owner’s other sessions work on, and get its answer',
    args: [TEXT],
    options: [
      {
        name: 'wait',
        type: 'number',
        metavar: 'SECONDS',
        help: `how long to wait for the answer (default ${WAIT_S}, 0 for not at all)`,
      },
    ],
    details: [
      'It knows the other sessions’ titles, projects, states, goals, decisions, branches and ' +
        'changed files, not what was said in them. For work that belongs in another session it ' +
        'puts a card before the owner. Mostly half a minute; one that comes after the wait is ' +
        'typed into this session once it is idle (or read with vitrine master answer <id>).',
      NOT_THE_OWNER,
      'One question at a time, 3 an hour for a session. Exit status: 0 answered, 1 refused or not ' +
        'answered, 4 still being answered.',
    ],
    examples: ['vitrine master ask "Is another session changing the login module?"'],
    run: ask,
  },
  {
    name: 'master answer',
    group: 'run',
    summary: 'Read the master’s answer to a question this session asked',
    args: [{ name: 'id', help: 'the question’s id, as vitrine master ask said it' }],
    details: ['Only the session that asked reads it.'],
    examples: ['vitrine master answer 0199c2a4-5b1e-7c30-9d11-2f6f0f6a7e55'],
    run: answer,
  },
];
