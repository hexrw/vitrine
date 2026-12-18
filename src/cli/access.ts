// vitrine access "<what I need>" (docs/access.md): does Vitrine have it? Before a session stops,
// waits, asks the owner or reports a blocker because a login, a code, a token, an account or a
// tool is missing, it asks here. The server searches the vault's entries this session may use,
// the connections and the skills (src/server/access-routes.ts, through the same checks as
// `vitrine vault`); this command adds Vitrine's own commands and the question tool, ranks the
// whole, and says what was searched, so a "nothing" can be trusted.
//
// Exit status: 0 something found, 1 nothing, 2 bad use, 3 no answer from the server.
import {
  ACCESS_LIMIT,
  type AccessQuery,
  accessQuery,
  accessScore,
  clipLine,
  rankAccess,
  shellQuote,
} from '../core/access.ts';
import { terminalToken } from '../daemon/paths.ts';
import type { AccessHit, AccessResponse, AccessVaultState } from '../shared/types.ts';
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
  vault: { state: AccessVaultState | 'not-searched'; message: string | null };
  searched: string[];
  notSearched: string[];
  /** Why the server gave no answer; null when it answered. */
  server: string | null;
  /** What to do next: when nothing was found, ask the owner, saying Vitrine was searched. */
  next: string | null;
}

/** Vitrine's own commands and the question tool, scored against the words. */
export function localHits(q: AccessQuery, commands: readonly CommandSpec[]): AccessHit[] {
  const hits: AccessHit[] = [];
  for (const spec of commands) {
    if (spec.name === 'access') continue;
    const score = accessScore(q, {
      name: spec.name,
      text: [spec.summary, ...(spec.details ?? [])].join(' '),
    });
    if (score <= 0) continue;
    hits.push({
      kind: 'command',
      name: `vitrine ${spec.name}`,
      what: clipLine(spec.summary, WHAT_MAX),
      where: 'Vitrine’s command',
      usable: true,
      reach: 'yes: any session',
      use: [spec.examples?.[0] ?? `vitrine ${spec.name}`, `vitrine help ${spec.name}`],
      score,
    });
  }
  const ask = accessScore(q, {
    name: 'ask_owner',
    keys: ['question', 'ask the owner', 'human', 'approval', 'decision'],
    text: ASK_DESCRIPTION,
  });
  if (ask > 0) {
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
      score: ask,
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

/** Asks the server; a failure comes back as its reason, in a line. */
async function ask(
  words: string,
  commands: number,
): Promise<{ answer: AccessResponse } | { why: string }> {
  let token: string;
  try {
    token = terminalToken();
  } catch {
    return { why: 'the terminal token could not be read: is Vitrine installed? (vitrine doctor)' };
  }
  const headers: Record<string, string> = { 'x-vitrine-token': token };
  const sid = sentSession();
  if (sid) headers[SESSION_HEADER] = sid;
  const query = `?q=${encodeURIComponent(words)}&commands=${commands}`;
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

const KIND: Record<AccessHit['kind'], string> = {
  vault: 'vault entry',
  connection: 'connection',
  command: 'command',
  tool: 'tool',
  skill: 'skill',
};

/** The text a person or a session reads. */
export function accessText(r: AccessResult): string {
  const lines: string[] = [];
  const quoted = `"${r.words}"`;
  if (r.server) lines.push(`Vitrine's server did not answer: ${r.server}`);
  if (r.vault.message) lines.push(`Note: ${r.vault.message}`);
  if (lines.length > 0) lines.push('');
  if (r.hits.length > 0) {
    const shown = r.hits.length < r.found ? ` (the best ${r.hits.length} of ${r.found})` : '';
    lines.push(
      `Vitrine has ${r.found === 1 ? '1 thing' : `${r.found} things`} for ${quoted}${shown}:`,
    );
    r.hits.forEach((h, i) => {
      lines.push('');
      lines.push(`${i + 1}. ${h.name}  [${KIND[h.kind]}]`);
      lines.push(`   ${h.what}`);
      lines.push(`   where: ${h.where}`);
      lines.push(`   may this session use it: ${h.reach}`);
      h.use.forEach((step, n) => {
        lines.push(`   ${n === 0 ? 'use:' : '    '} ${step}`);
      });
    });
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
    const list = commands();
    const local = localHits(q, list);
    const asked = await ask(q.text, local.length);
    const answer = 'answer' in asked ? asked.answer : null;
    const all = [...(answer?.hits ?? []), ...local];
    const hits = rankAccess(all, ACCESS_LIMIT);
    const ownSearch = `Vitrine's commands (${list.length}) and its question tool (ask_owner), by name and description`;
    const result: AccessResult = {
      words: q.text,
      found: all.filter((h) => h.score > 0).length,
      hits,
      vault: answer ? answer.vault : { state: 'not-searched', message: null },
      searched: [...(answer?.searched ?? []), ownSearch],
      notSearched: answer
        ? answer.notSearched
        : ['the vault, the connections and the skills: the server did not answer'],
      server: 'why' in asked ? asked.why : null,
      next: hits.length === 0 ? nextStep(q.text) : null,
    };
    console.log(input.flag('json') ? JSON.stringify(result, null, 2) : accessText(result));
    if (result.server) process.exitCode = 3;
    else if (hits.length === 0) process.exitCode = 1;
  }

  return [
    {
      name: 'access',
      group: 'run',
      summary:
        'Does Vitrine have it? A login, a 2FA code, a token, an account or a tool: run this before saying it is missing',
      details: [
        'Searches, by your words: the vault’s entries this session may use (names, sites, user ' +
          'names, never a value), the GitHub, GitLab and Jira logins Vitrine reads (where each ' +
          'comes from, never a token), the skills on this machine, Vitrine’s own commands and its ' +
          'question tool. Each thing found says what it is, where it lives, whether this session ' +
          'may use it and the exact command to use it, the best first, at most ' +
          `${ACCESS_LIMIT}.`,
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
        'vitrine access jira',
        'vitrine access "github token" --json',
      ],
      run,
    },
  ];
}
