// vitrine access "<what I need>" (docs/access.md): does Vitrine have it? Before a session stops,
// waits, asks the owner or reports a blocker because a login, a code, a token, an account or a
// tool is missing, it asks here. The server searches the vault's entries this session may use,
// the mailboxes in its reach (while the `mailboxes` setting is on), the connections and the
// skills (src/server/access-routes.ts, through the same checks as `vitrine vault`); this command adds Vitrine's own commands and the question tool, ranks the
// whole, and says what was searched, so a "nothing" can be trusted.
//
// Exit status: 0 something found, 1 nothing, 2 bad use, 3 no answer from the server.
import {
  ACCESS_LIMIT,
  type AccessQuery,
  accessFit,
  accessPool,
  accessQuery,
  clipLine,
  rankAccess,
  shellQuote,
} from '../core/access.ts';
import { askNamer } from '../core/access-ask.ts';
import { terminalToken } from '../daemon/paths.ts';
import type {
  AccessComposioState,
  AccessHit,
  AccessMailState,
  AccessResponse,
  AccessVaultState,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { ASK_DESCRIPTION } from './mcp.ts';
import { base, SESSION_HEADER, sentSession } from './vault.ts';

const PREFIX = '/api/access';
const WHAT_MAX = 200;

/** What `--json` prints: the same as the text, as data. */
export interface AccessResult {
  words: string;
  /** How many things fit, before the list is cut to the best. */
  found: number;
  hits: AccessHit[];
  /** No one thing holds every word: the hits are partial matches. */
  partial: boolean;
  vault: { state: AccessVaultState | 'not-searched'; message: string | null };
  searched: string[];
  notSearched: string[];
  /** Why the server gave no answer; null when it answered. */
  server: string | null;
  /** What to do next: when nothing was found, ask the owner, saying Vitrine was searched. */
  next: string | null;
  /** As a session asks: the things in reach its words name that the search did not find. */
  named?: AccessHit[];
  /** The mailboxes: searched, or why not; null when the server did not say (an older one). */
  mail?: { state: AccessMailState; message: string | null } | null;
  /**
   * Composio's apps: searched, or why not (`message` set only for words about an app, for the
   * owner's line as a session asks; never printed); null when the server did not say.
   */
  composio?: { state: AccessComposioState; message: string | null } | null;
  /** A code asked and found both in a vault entry with 2FA and in a mailbox: which gives which. */
  which?: string | null;
}

/** Said when a code ask finds both a vault entry with 2FA and a mailbox. */
export const ACCESS_WHICH_CODE =
  'Which is which: a vault entry with 2FA makes the code from its authenticator secret ' +
  '(vitrine vault code); a mailbox reads the code a site sent by e-mail (vitrine mail code).';

/** Whether the things found answer a code ask both ways: the line saying which is which. */
export function whichCode(q: AccessQuery, hits: readonly AccessHit[]): string | null {
  if (!q.hints.has('code')) return null;
  const totp = hits.some((h) => h.kind === 'vault' && (h.gives ?? []).includes('code'));
  return totp && hits.some((h) => h.kind === 'mailbox') ? ACCESS_WHICH_CODE : null;
}

/** The commands a session asking the owner already uses: never an answer to its question. */
const ASKING = new Set(['question', 'action', 'access']);

/**
 * Vitrine's own commands (by name and one-line summary) and the question tool, fitted to the
 * words. `asking`: for a session asking the owner, without the ways of asking themselves.
 */
/** One of Vitrine's commands as a thing found. */
function commandHit(spec: CommandSpec, score: number, partial: boolean): AccessHit {
  return {
    kind: 'command',
    name: `vitrine ${spec.name}`,
    what: clipLine(spec.summary, WHAT_MAX),
    where: 'Vitrine’s command',
    usable: true,
    reach: 'yes: any session',
    use: [spec.examples?.[0] ?? `vitrine ${spec.name}`, `vitrine help ${spec.name}`],
    score,
    partial,
  };
}

export function localHits(
  q: AccessQuery,
  commands: readonly CommandSpec[],
  asking = false,
): AccessHit[] {
  const hits: AccessHit[] = [];
  for (const spec of commands) {
    if (spec.name === 'access' || (asking && ASKING.has(spec.name))) continue;
    // vitrine mail is offered by the server's mailboxes, each with its commands, while the
    // `mailboxes` setting is on and one is in reach: alone it reads nothing.
    if (spec.name.startsWith('mail ')) continue;
    const fit = accessFit(q, { name: spec.name, text: spec.summary });
    if (fit) hits.push(commandHit(spec, fit.score, fit.partial));
  }
  const ask = asking
    ? null
    : accessFit(q, {
        name: 'ask_owner',
        keys: ['question', 'ask the owner', 'human', 'approval', 'decision'],
        text: ASK_DESCRIPTION,
      });
  if (ask) {
    hits.push({
      kind: 'tool',
      name: 'ask_owner',
      what: clipLine(ASK_DESCRIPTION, WHAT_MAX),
      where: 'Vitrine’s question tool (mcp__vitrine__ask_owner)',
      usable: true,
      reach: 'yes: every session, not from a subagent',
      use: [
        'the ask_owner tool',
        'vitrine question "<the decision>" --default "<what you do meanwhile>"',
      ],
      score: ask.score,
      partial: ask.partial,
    });
  }
  return hits;
}

/** The next step when nothing fits: ask the owner, saying what is needed and that Vitrine was searched. */
export function nextStep(words: string): string {
  return (
    'Ask the owner with the ask_owner tool (else vitrine question): say what you need and that ' +
    `vitrine access ${shellQuote(words)} found nothing in Vitrine.`
  );
}

/** Where a search comes from: a session's own `vitrine access`, or Vitrine as a session asks. */
export type AccessFrom = 'command' | 'question' | 'action';

interface AskServer {
  words: string;
  /** Vitrine's own commands found holding every word, and holding part of them. */
  commands: number;
  partial: number;
  /** As a session asks: those the ask names that the search did not find. */
  named?: number;
  from: AccessFrom;
  /** The session to send, when the caller knows it; else this shell's. */
  sessionId?: string | null;
}

/** Asks the server; a failure comes back as its reason, in a line. */
async function ask(a: AskServer): Promise<{ answer: AccessResponse } | { why: string }> {
  let token: string;
  try {
    token = terminalToken();
  } catch {
    return { why: 'the terminal token could not be read: is Vitrine installed? (vitrine doctor)' };
  }
  const headers: Record<string, string> = { 'x-vitrine-token': token };
  const sid = a.sessionId ?? sentSession();
  if (sid) headers[SESSION_HEADER] = sid;
  const query =
    `?q=${encodeURIComponent(a.words)}&commands=${a.commands}&partial=${a.partial}` +
    (a.from === 'command' ? '' : `&from=${a.from}&named=${a.named ?? 0}`);
  let res: Response;
  try {
    res = await fetch(`${base()}${PREFIX}${query}`, {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { why: `cannot reach Vitrine at ${base()}: is its server running? (vitrine doctor)` };
  }
  const body = (await res.json().catch(() => ({}))) as Partial<AccessResponse> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(body.hits)) {
    return { why: body.error ?? `Vitrine answered ${res.status}` };
  }
  return { answer: body as AccessResponse };
}

/** A skill on asking the owner: never an answer to a session's question. */
const askingSkill = (h: AccessHit) => h.kind === 'skill' && /(^|[:/])vitrine-ask$/.test(h.name);

/**
 * The search `vitrine access` runs, for its words: the server's sources (the vault, the
 * connections, the skills, as the session's reach allows) and Vitrine's own commands, ranked
 * together. `from` other than `command`: Vitrine looks as a session asks the owner (ask-check.ts),
 * and the ways of asking themselves are left out.
 */
export async function lookUp(
  q: AccessQuery,
  list: readonly CommandSpec[],
  opts: { from?: AccessFrom; sessionId?: string | null } = {},
): Promise<AccessResult> {
  const from = opts.from ?? 'command';
  const asking = from !== 'command';
  const local = localHits(q, list, asking);
  const whole = local.filter((h) => h.partial !== true).length;
  // As a session asks, the commands it names count too, found by the words or not.
  const namer = asking ? askNamer(q.text) : null;
  const namedLocal = namer
    ? list
        .filter(
          (spec) =>
            !ASKING.has(spec.name) && namer({ kind: 'command', name: `vitrine ${spec.name}` }),
        )
        .map((spec) => commandHit(spec, 0, true))
        .filter((n) => !local.some((h) => h.name === n.name))
    : [];
  const asked = await ask({
    words: q.text,
    commands: whole,
    partial: local.length - whole,
    named: namedLocal.length,
    from,
    sessionId: opts.sessionId ?? null,
  });
  const answer = 'answer' in asked ? asked.answer : null;
  const all = [...(answer?.hits ?? []).filter((h) => !asking || !askingSkill(h)), ...local];
  const hits = rankAccess(all, ACCESS_LIMIT);
  const ownSearch = `Vitrine's commands (${list.length}) and its question tool (ask_owner), by name and summary`;
  return {
    words: q.text,
    found: accessPool(all).length,
    hits,
    partial: hits.length > 0 && hits.every((h) => h.partial === true),
    vault: answer ? answer.vault : { state: 'not-searched', message: null },
    searched: [...(answer?.searched ?? []), ownSearch],
    notSearched: answer
      ? answer.notSearched
      : ['the vault, the connections and the skills: the server did not answer'],
    server: 'why' in asked ? asked.why : null,
    next: hits.length === 0 ? nextStep(q.text) : null,
    mail: answer?.mail ?? null,
    composio: answer?.composio ?? null,
    which: whichCode(q, hits),
    named: asking
      ? [...(answer?.named ?? []).filter((h) => !askingSkill(h)), ...namedLocal]
      : undefined,
  };
}

const KIND: Record<AccessHit['kind'], string> = {
  vault: 'vault entry',
  connection: 'connection',
  command: 'command',
  tool: 'tool',
  skill: 'skill',
  mailbox: 'mailbox',
};

/** The things found, numbered: what each is, where, whether this session may use it, how. */
export function hitLines(hits: readonly AccessHit[]): string[] {
  const lines: string[] = [];
  hits.forEach((h, i) => {
    lines.push('');
    lines.push(`${i + 1}. ${h.name}  [${KIND[h.kind]}]`);
    lines.push(`   ${h.what}`);
    lines.push(`   where: ${h.where}`);
    lines.push(`   may this session use it: ${h.reach}`);
    h.use.forEach((step, n) => {
      lines.push(`   ${n === 0 ? 'use:' : '    '} ${step}`);
    });
  });
  return lines;
}

/** The text a person or a session reads. */
export function accessText(r: AccessResult): string {
  const lines: string[] = [];
  const quoted = `"${r.words}"`;
  if (r.server) lines.push(`Vitrine's server did not answer: ${r.server}`);
  if (r.vault.message) lines.push(`Note: ${r.vault.message}`);
  if (r.mail?.message) lines.push(`Note: ${r.mail.message}`);
  if (lines.length > 0) lines.push('');
  if (r.hits.length > 0) {
    const shown = r.hits.length < r.found ? ` (the best ${r.hits.length} of ${r.found})` : '';
    const things = r.found === 1 ? '1 thing' : `${r.found} things`;
    lines.push(
      r.partial
        ? `No one thing holds every word of ${quoted}. Partial matches: ${things} holding at least half of them${shown}:`
        : `Vitrine has ${things} for ${quoted}${shown}:`,
    );
    if (r.which) lines.push(r.which);
    lines.push(...hitLines(r.hits));
  } else if (r.server) {
    lines.push(`Nothing for ${quoted} among Vitrine's commands, the only part searched.`);
  } else if (r.vault.state !== 'searched') {
    lines.push(
      `Nothing for ${quoted} outside the vault, and the vault was not searched (see the note above).`,
    );
  } else {
    lines.push(`Vitrine has nothing matching ${quoted}.`);
  }
  lines.push('');
  lines.push(`Searched: ${r.searched.join('; ')}.`);
  if (r.notSearched.length > 0) lines.push(`Not searched: ${r.notSearched.join('; ')}.`);
  if (r.next) lines.push(`Next: ${r.next}`);
  return lines.join('\n');
}

/** The command; `commands` is the command list it searches (commands.ts hands its own). */
export function accessCommands(commands: () => readonly CommandSpec[]): CommandSpec[] {
  async function run(input: Input): Promise<void> {
    const words = input.strs('words').join(' ').replace(/\s+/g, ' ').trim();
    const q = accessQuery(words);
    if (q.words.length === 0) {
      die('say what you need in a few words, e.g. vitrine access "staging admin login"', 2);
    }
    const result = await lookUp(q, commands());
    console.log(input.flag('json') ? JSON.stringify(result, null, 2) : accessText(result));
    if (result.server) process.exitCode = 3;
    else if (result.hits.length === 0) process.exitCode = 1;
  }

  return [
    {
      name: 'access',
      group: 'run',
      summary:
        'Does Vitrine have it? A login, a 2FA code, a token, an account or a tool: run this before saying it is missing',
      details: [
        'Searches, by your words: the vault’s entries this session may use (names, sites, user ' +
          'names, never a value), the mailboxes this session may read while reading them is on ' +
          '(an e-mail code, a sign-in or reset link, a confirmation mail: with the vitrine mail ' +
          'command to read it), the GitHub, GitLab and Jira logins Vitrine reads (where each ' +
          'comes from, never a token), the skills on this machine, Vitrine’s own commands and its ' +
          'question tool. Each thing found says what it is, where it lives, whether this session ' +
          'may use it and the exact command to use it, the best first, at most ' +
          `${ACCESS_LIMIT}.`,
        'A thing is found when it holds every word you give, as a whole word or its plural (a ' +
          'kind such as login, code or token is held by a thing that gives one). When none does, ' +
          'the things holding at least half of the words are shown, said to be partial matches.',
        'Nothing found: it says so, lists what it searched, and tells you to ask the owner with ' +
          'ask_owner, saying Vitrine was searched. A vault that is off or locked is said as such, ' +
          'never as nothing. Every search is recorded with its words and how many things it ' +
          'found. Exit status 0 something found, 1 nothing, 2 bad use, 3 no answer from the server.',
      ],
      args: [{ name: 'words', count: '+', help: 'what you need, in a few words' }],
      options: [{ name: 'json', type: 'boolean', help: 'as JSON' }],
      examples: [
        'vitrine access "staging admin login"',
        'vitrine access "2fa code for billing"',
        'vitrine access "e-mail code"',
        'vitrine access jira',
        'vitrine access "github token" --json',
      ],
      run,
    },
  ];
}
