// vitrine system: a session asks the owner's desktop app to open a page, its own folder or a file
// of it (docs/desktop.md, "What a session may ask for"). The server finds the session by its
// process and the owner decides, once or for good; the app then does it, in its own process. This
// command only asks and waits: it opens nothing, and it can allow nothing.
//
// Exit status: 0 done, 1 not done (not allowed, refused, lapsed, failed), 2 bad use, 3 no answer
// from the server, 4 still waiting.
import { isAbsolute, resolve } from 'node:path';
import { systemAct, systemStands, systemTarget } from '../shared/system-words.ts';
import type {
  SystemAgentListResponse,
  SystemAgentRequest,
  SystemAgentResponse,
  SystemPlace,
  SystemRequest,
} from '../shared/types.ts';
import { CliError, type CommandSpec, die, type Input, type OptionSpec } from './args.ts';
import { base } from './vault.ts';

const PREFIX = '/api/system/agent';
const WAIT_MINUTES = 10;
const NO_SERVER = 3;
const STILL_WAITING = 4;
/** How long the server keeps one look open for news (system-routes.ts holds it to 8 s). */
const HOLD_S = 8;

async function call<T>(method: 'GET' | 'POST', path: string, payload?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base()}${PREFIX}${path}`, {
      method,
      headers: payload ? { 'content-type': 'application/json' } : {},
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    die(`cannot reach Vitrine at ${base()}: is its server running? (vitrine doctor)`, NO_SERVER);
  }
  const answer = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.ok) return answer;
  die(answer.error ?? `Vitrine answered ${res.status}`, 1);
}

/** Nothing more will come of it. */
const isOver = (r: SystemRequest) =>
  r.outcome !== null || !(r.state === 'waiting' || r.state === 'allowed');

/** A request in one line: when, where it stands and what it is. */
export function requestLine(r: SystemRequest): string {
  const why = r.say ? ` (${r.say})` : '';
  return `${r.id}  ${systemStands(r)}${why}  ${systemAct(r)}: ${systemTarget(r)}`;
}

/** Prints how a request that is over ended, and ends with its status. */
function ended(r: SystemRequest): void {
  if (r.state === 'allowed' && r.outcome === 'done') {
    console.log(`Done. ${systemAct(r)}: ${systemTarget(r)}`);
    return;
  }
  const what: Partial<Record<SystemRequest['state'], string>> = {
    denied: 'The person did not allow it. Do not ask again for the same; go on without it.',
    lapsed: 'Nobody decided in time, so it was not done.',
    cancelled: 'It was taken back.',
  };
  throw new CliError(what[r.state] ?? r.say ?? 'It was not done.', 1);
}

async function ask(input: Input, what: SystemAgentRequest): Promise<void> {
  const why = input.str('why')?.trim();
  if (!why) die('--why "<one line>" is needed: the person reads it before they decide');
  const minutes = input.num('wait') ?? WAIT_MINUTES;
  if (minutes < 0) die('--wait is a number of minutes, 0 or more');
  const until = Date.now() + minutes * 60_000;
  let { request, note } = await call<SystemAgentResponse>('POST', '/request', { ...what, why });
  const { id } = request;
  let told: string | null = null;
  const tell = (line: string | null | undefined) => {
    if (line && line !== told) console.error(`vitrine: ${line}`);
    told = line ?? told;
  };
  if (!isOver(request)) {
    if (request.state === 'waiting') tell(`Asked. It waits for the person (${id}).`);
    if (note) tell(note);
  }
  while (!isOver(request) && Date.now() < until) {
    const hold = Math.min(HOLD_S, Math.max(1, Math.ceil((until - Date.now()) / 1000)));
    ({ request, note } = await call<SystemAgentResponse>('GET', `/requests/${id}?wait=${hold}`));
  }
  if (isOver(request)) return ended(request);
  const stands =
    request.state === 'waiting' ? 'Still waiting for the person' : 'Allowed, and not done yet';
  throw new CliError(
    [
      `${stands}${note ? `. ${note}` : ''}; vitrine system log ${id}`,
      'Go on with other work; give the person the link or the path in your reply.',
    ].join('\n'),
    STILL_WAITING,
  );
}

const placeOf = (word: string | undefined, places: readonly SystemPlace[]) => {
  const place = places.find((one) => one === (word ?? places[0]));
  return place ?? die(`'${word}' is no place to open it in: ${places.join(', ')}`);
};

const WHY: OptionSpec = {
  name: 'why',
  type: 'string',
  metavar: 'LINE',
  required: true,
  help: 'one line the person reads before they decide',
};
const WAIT: OptionSpec = {
  name: 'wait',
  type: 'int',
  metavar: 'MINUTES',
  help: `how long to wait for the person (${WAIT_MINUTES} by default; 0 asks and returns); the request waits on without the command`,
};
const JSON_OPTION: OptionSpec = { name: 'json', type: 'boolean', help: 'print JSON' };

const ABOUT =
  'How a session has something opened on the person’s screen, in place of open, osascript and ' +
  'xdg-open. The person is asked, with the whole address or path and your --why, and may allow it ' +
  'once, for this session or for its project; the desktop app then does it without taking the ' +
  'keyboard. Outside a session it does nothing: you open things yourself in the app.';
const LIMITS =
  'Refused without asking: Vitrine’s own address (end your reply with the view: link), an address ' +
  'with a user name, anything but http and https, a file outside the session’s folder, and ' +
  'everything on a server, where nobody is at the screen.';
const EXITS =
  'Exit 0 done, 1 not done (not allowed, refused, lapsed, failed), 2 bad use, 3 no answer from the ' +
  'server, 4 still waiting (vitrine system log <id> says how it went on).';

export const SYSTEM: CommandSpec[] = [
  {
    name: 'system open-url',
    group: 'run',
    summary: 'Ask the person to let a page open in their browser',
    details: [ABOUT, LIMITS, EXITS],
    args: [{ name: 'address', help: 'a whole http or https address' }],
    options: [WHY, WAIT],
    examples: ['vitrine system open-url http://localhost:5173/cart --why "the new cart page"'],
    run: (input) => ask(input, { action: 'open-url', target: input.str('address') }),
  },
  {
    name: 'system open-folder',
    group: 'run',
    summary:
      'Ask to open this session’s own folder in the editor, the terminal or the file manager',
    details: [ABOUT, EXITS],
    args: [{ name: 'place', count: '?', help: 'editor (default), terminal or files' }],
    options: [WHY, WAIT],
    examples: ['vitrine system open-folder terminal --why "run the migration by hand"'],
    run: (input) =>
      ask(input, {
        action: 'open-folder',
        place: placeOf(input.str('place'), ['editor', 'terminal', 'files']),
      }),
  },
  {
    name: 'system show-file',
    group: 'run',
    summary: 'Ask to show a file of this session’s folder in the file manager or the editor',
    details: [ABOUT, LIMITS, EXITS],
    args: [
      { name: 'path', help: 'a file inside this session’s folder' },
      { name: 'place', count: '?', help: 'files (default) or editor' },
    ],
    options: [WHY, WAIT],
    examples: ['vitrine system show-file out/report.pdf --why "the report you asked for"'],
    run: (input) => {
      const path = input.str('path') ?? '';
      return ask(input, {
        action: 'show-file',
        // Where the command runs may be below the session's folder.
        target: isAbsolute(path) ? path : resolve(path),
        place: placeOf(input.str('place'), ['files', 'editor']),
      });
    },
  },
  {
    name: 'system list',
    group: 'run',
    summary: 'What this session asked for, the newest first, and where each stands',
    details: [EXITS],
    options: [JSON_OPTION],
    examples: ['vitrine system list'],
    run: async (input) => {
      const { requests } = await call<SystemAgentListResponse>('GET', '/requests');
      if (input.flag('json')) console.log(JSON.stringify(requests, null, 2));
      else if (requests.length === 0) console.log('This session asked for nothing yet.');
      else for (const request of requests) console.log(requestLine(request));
    },
  },
  {
    name: 'system log',
    group: 'run',
    summary: 'Where one request of this session stands',
    args: [{ name: 'id', help: 'as the command that asked printed it' }],
    options: [JSON_OPTION],
    examples: ['vitrine system log 01a2bf08-7d9b-7000-a9c5-3376123526b8'],
    run: async (input) => {
      const id = encodeURIComponent(input.str('id') ?? '');
      const { request, note } = await call<SystemAgentResponse>('GET', `/requests/${id}`);
      if (input.flag('json')) console.log(JSON.stringify(request, null, 2));
      else console.log([requestLine(request), note].filter(Boolean).join('\n'));
    },
  },
  {
    name: 'system cancel',
    group: 'run',
    summary: 'Take back a request of this session that still waits',
    args: [{ name: 'id', help: 'as the command that asked printed it' }],
    examples: ['vitrine system cancel 01a2bf08-7d9b-7000-a9c5-3376123526b8'],
    run: async (input) => {
      const id = encodeURIComponent(input.str('id') ?? '');
      await call<SystemAgentResponse>('POST', `/requests/${id}/cancel`, {});
      console.log('Taken back.');
    },
  },
];

/** What `vitrine system` alone says: what it is for, and its commands. */
export const systemHelp = (): string =>
  [
    'usage: vitrine system <action> ... --why "<one line>"',
    '',
    ABOUT,
    '',
    ...SYSTEM.map((c) => `  vitrine ${c.name.padEnd(20)}${c.summary}`),
    '',
    EXITS,
  ].join('\n');
