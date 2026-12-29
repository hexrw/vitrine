// Permission prompts accepted by themselves (docs/chat.md, "Accepting prompts by itself"): which
// held PermissionRequest the server may answer "allow" for the owner after a wait, so a session
// does not stand still on a prompt nobody watches. Off by default. Never an "always" rule, never
// a question or a plan, never what the built-in list or the owner's own patterns name. Every
// automatic answer is kept (auto_accepts): the session's Activity lists it, its row counts it,
// the Inbox says so once a day per session.
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { type NeverAcceptId, neverLabel } from '../shared/never-accept.ts';
import type {
  AutoAcceptKinds,
  AutoAcceptRecord,
  AutoAcceptRule,
  AutoAcceptScope,
  AutoAcceptSwitchRecord,
  AutoAcceptVia,
  HostedAutoAccept,
} from '../shared/types.ts';
import { hostedFor } from './answers.ts';
import { type Db, newId } from './db.ts';
import { dayKey, raiseQuietly } from './inbox.ts';
import { clip, redact } from './redact.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { getSession } from './store.ts';
import { toolAction } from './transcript.ts';

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export const WAIT_DEFAULT_S = 20;
/** The owner's home folder: $HOME as the shell has it, else the account's. */
export const homeFolder = (): string => process.env.HOME || homedir();
/** Tools that write or edit files; tools that run a command. */
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
/** Every tool that runs a shell command, Monitor among them. */
export const SHELL_TOOLS: ReadonlySet<string> = new Set([...COMMAND_TOOLS, 'Monitor']);
/** An input's switch that is on; a model writes it as a word now and then, which counts too. */
export const isOn = (value: unknown): boolean => value === true || value === 'true';
/** Whether a call asks to run a shell command outside Claude Code's sandbox. */
export const leavesSandbox = (tool: string, input: Record<string, unknown>): boolean =>
  SHELL_TOOLS.has(tool) && isOn(input.dangerouslyDisableSandbox);
/** Tools that ask the person something: never answered by themselves. */
const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode']);

export interface AutoAcceptPolicy {
  kinds: AutoAcceptKinds;
  waitSeconds: number;
  scope: AutoAcceptScope;
  /** The owner's own patterns: a prompt whose command or file holds one is never accepted. */
  never: readonly string[];
}

export function policyOf(db: Db): AutoAcceptPolicy {
  const s = getSettings(db);
  return {
    kinds: s.autoAccept ?? 'nothing',
    waitSeconds: s.autoAcceptWaitSeconds ?? WAIT_DEFAULT_S,
    scope: s.autoAcceptSessions ?? 'hosted',
    never: s.autoAcceptNever ?? [],
  };
}

// ---------------------------------------------------------------- the never list

/** What a prompt is about, for the never list: its command, the file it writes (resolved). */
interface Call {
  tool: string;
  command: string | null;
  path: string | null;
  /** The input as text, for the owner's patterns on other tools. */
  text: string;
  /** A shell command that asks to run outside Claude Code's sandbox. */
  unsandboxed: boolean;
}

const HOME_PREFIX = '(?:~|\\$HOME|\\$\\{HOME\\}|/Users/[^/\\s]+|/home/[^/\\s]+)';
const PROFILES = [
  '.zshrc',
  '.zprofile',
  '.zshenv',
  '.zlogin',
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.profile',
];
const CREDENTIALS =
  /(?:\.ssh\/|\.aws\/|\.gnupg\b|\.netrc\b|\.git-credentials\b|\.config\/gh\/|\.docker\/config\.json|\.kube\/config|\.npmrc\b|\.pypirc\b|Library\/Keychains)/;

interface NeverRule {
  id: NeverAcceptId;
  /** In the owner's words: what such a prompt does. */
  label: string;
  match: (call: Call, home: string) => boolean;
}

const command = (re: RegExp) => (call: Call) => call.command !== null && re.test(call.command);

/**
 * Prompts that always reach a person, whatever the setting. Small and general on purpose: what
 * cannot be taken back, what acts as someone else, what runs code from the network, what holds the
 * owner's credentials or shapes every shell they open, and what asks to leave the sandbox.
 */
export const NEVER: readonly NeverRule[] = [
  {
    id: 'delete-recursive',
    label: neverLabel('delete-recursive'),
    match: command(
      /(?:^|[\s;&|(])rm\s+(?:[^;&|]*\s)?(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=\s|$)|\bfind\b[^;&|]*\s(?:-delete\b|-exec\s+rm\b)|\bgit\b[^;&|]*\bclean\b|Remove-Item\b[^;&|]*-Recurse/i,
    ),
  },
  {
    id: 'force-push',
    label: neverLabel('force-push'),
    match: command(
      /\bgit\b[^;&|]*\bpush\b[^;&|]*\s(?:--force(?:-with-lease|-if-includes)?(?=[=\s]|$)|-[a-zA-Z]*f[a-zA-Z]*(?=\s|$)|\+\S)/,
    ),
  },
  {
    id: 'remote-history',
    label: neverLabel('remote-history'),
    match: command(
      /\bgit\b[^;&|]*\bpush\b[^;&|]*\s(?:--delete\b|-d(?=\s|$)|--mirror\b|--prune\b|:\S)/,
    ),
  },
  {
    id: 'sudo',
    label: neverLabel('sudo'),
    match: command(/(?:^|[\s;&|(])(?:sudo|doas)(?=\s)/),
  },
  {
    id: 'download-to-shell',
    label: neverLabel('download-to-shell'),
    match: command(
      /\b(?:curl|wget)\b[^;&]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b|\b(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<|\$)\(\s*(?:curl|wget)\b|\beval\s+["']?\$\(\s*(?:curl|wget)\b/,
    ),
  },
  {
    id: 'outside-home',
    label: neverLabel('outside-home'),
    match: (call, home) =>
      EDIT_TOOLS.has(call.tool) && call.path !== null && !call.path.startsWith(home + sep),
  },
  {
    id: 'credentials',
    label: neverLabel('credentials'),
    match: (call) =>
      (call.path !== null && CREDENTIALS.test(call.path)) ||
      (call.command !== null &&
        (CREDENTIALS.test(call.command) ||
          /\bsecurity\s+(?:add|delete|set|import|export|find|dump|unlock|create)-/.test(
            call.command,
          ))),
  },
  {
    id: 'shell-profile',
    label: neverLabel('shell-profile'),
    match: (call, home) =>
      (call.path !== null &&
        ((dirname(call.path) === home && PROFILES.includes(basename(call.path))) ||
          call.path === join(home, '.config', 'fish', 'config.fish'))) ||
      (call.command !== null &&
        new RegExp(
          `${HOME_PREFIX}/(?:${PROFILES.map((p) => p.replace('.', '\\.')).join('|')}|\\.config/fish/config\\.fish)(?![\\w.-])`,
        ).test(call.command)),
  },
  {
    id: 'outside-sandbox',
    label: neverLabel('outside-sandbox'),
    match: (call) => call.unsandboxed,
  },
];

function callOf(tool: string, input: Obj, cwd: string | null): Call {
  const raw = str(input.file_path) ?? str(input.notebook_path);
  const path = raw ? (isAbsolute(raw) ? resolve(raw) : resolve(cwd ?? '/', raw)) : null;
  let text: string;
  try {
    text = JSON.stringify(input) ?? '';
  } catch {
    text = '';
  }
  return {
    tool,
    command: COMMAND_TOOLS.has(tool) ? str(input.command) : null,
    path,
    text,
    unsandboxed: leavesSandbox(tool, input),
  };
}

// ----------------------------------------------------------------- the verdict

export type AutoVerdict =
  | { accept: true; rule: AutoAcceptRule; waitMs: number }
  | {
      accept: false;
      /** off: nothing to accept; asks: a question or a plan; kind: not a kind chosen; session: not this session; never: the list. */
      why: 'off' | 'asks' | 'kind' | 'session' | 'never';
      /** For never: what the prompt does, in words. */
      never?: string;
    };

/** The kind of prompt, as the setting names it. */
export function ruleOf(tool: string): AutoAcceptRule {
  if (EDIT_TOOLS.has(tool)) return 'edits';
  if (COMMAND_TOOLS.has(tool)) return 'commands';
  return 'everything';
}

const ALLOWED: Record<AutoAcceptKinds, readonly AutoAcceptRule[]> = {
  nothing: [],
  edits: ['edits'],
  'edits-commands': ['edits', 'commands'],
  everything: ['edits', 'commands', 'everything'],
};

/** Whether a session is one the setting covers: switched on, run here, or any. */
export function covers(scope: AutoAcceptScope, session: { hosted: boolean; on: boolean }): boolean {
  if (scope === 'all') return true;
  if (scope === 'hosted') return session.hosted;
  return session.hosted && session.on;
}

/**
 * What a call does that always waits for a person at its card, in words: the built-in list, then
 * the owner's own patterns. Null when neither names it.
 */
export function neverOf(
  request: { tool: string; input: Obj; cwd: string | null },
  own: readonly string[],
  home: string = homeFolder(),
): string | null {
  const call = callOf(request.tool, request.input, request.cwd);
  const builtIn = NEVER.find((r) => r.match(call, resolve(home)));
  if (builtIn) return builtIn.label;
  const held = own.find(
    (p) =>
      p.trim() !== '' &&
      (call.command !== null
        ? call.command.includes(p)
        : call.path !== null
          ? call.path.includes(p)
          : call.text.includes(p)),
  );
  return held ? `holds “${held}” (your own list)` : null;
}

/**
 * Whether a held PermissionRequest is accepted by itself, and after how long. `home`: the folder
 * writes must stay in.
 */
export function autoVerdict(
  request: { tool: string; input: Obj; cwd: string | null },
  policy: AutoAcceptPolicy,
  session: { hosted: boolean; on: boolean },
  home: string = homeFolder(),
): AutoVerdict {
  if (ASKS_PERSON.has(request.tool)) return { accept: false, why: 'asks' };
  if (policy.kinds === 'nothing') return { accept: false, why: 'off' };
  if (!covers(policy.scope, session)) return { accept: false, why: 'session' };
  const rule = ruleOf(request.tool);
  if (!ALLOWED[policy.kinds].includes(rule)) return { accept: false, why: 'kind' };
  const never = neverOf(request, policy.never, home);
  if (never) return { accept: false, why: 'never', never };
  const wait = Math.max(0, Math.min(600, Math.round(policy.waitSeconds)));
  return { accept: true, rule, waitMs: wait * 1000 };
}

// ------------------------------------------------------------------- the record

const TARGET_CHARS = 300;

/** The per-session switch "Accept prompts by itself" (a hosted session's), on or off. */
export function setAutoAcceptSwitch(db: Db, hostedId: string, on: boolean, now = Date.now()) {
  if (on) {
    db.insert(t.autoAcceptSwitches).values({ hostedId, since: now }).onConflictDoNothing().run();
  } else db.delete(t.autoAcceptSwitches).where(eq(t.autoAcceptSwitches.hostedId, hostedId)).run();
}

// ------------------------------------------------------------- who switched it

const VIAS: readonly AutoAcceptVia[] = ['row', 'bar', 'palette', 'key'];

/** The browser or program behind a user agent, short: "Chrome 131", "HeadlessChrome 131", "curl/8.7.1". */
export function clientOf(userAgent: string | null, automated = false): string | null {
  const ua = userAgent?.trim() ?? '';
  const known: [RegExp, string][] = [
    [/HeadlessChrome\/(\d+)/, 'HeadlessChrome'],
    [/Edg\/(\d+)/, 'Edge'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari\//, 'Safari'],
  ];
  const found = known.map(([re, name]) => [ua.match(re), name] as const).find(([m]) => m);
  const name = found
    ? `${found[1]} ${found[0]?.[1] ?? ''}`.trim()
    : ua
      ? clip(ua.split(/\s/)[0] ?? ua, 40)
      : null;
  if (!name) return automated ? 'automated' : null;
  return automated ? `${name}, automated` : name;
}

/**
 * Who asked for a switch, from the request: this server's own page (a browser sends Origin or
 * Sec-Fetch-Site with it; the bridge refuses another site's), with where in the page and the
 * browser, or a request without a page (a script or a command holding the terminal token).
 */
export function switchAsker(
  headers: Headers,
): Pick<AutoAcceptSwitchRecord, 'who' | 'via' | 'client'> {
  const page = headers.get('origin') !== null || headers.get('sec-fetch-site') === 'same-origin';
  const via = headers.get('x-vitrine-via');
  return {
    who: page ? 'page' : 'request',
    via: page ? (VIAS.find((v) => v === via) ?? null) : null,
    client: clientOf(headers.get('user-agent'), headers.get('x-vitrine-automated') === '1'),
  };
}

/** Keeps a switch of "Accept prompts by itself": on or off, for which session, who asked. */
export function recordSwitch(
  db: Db,
  input: Omit<AutoAcceptSwitchRecord, 'at'> & {
    hostedId: string;
    sessionId: string | null;
    at?: number;
  },
): void {
  db.insert(t.autoAcceptChanges)
    .values({
      id: newId(),
      hostedId: input.hostedId,
      sessionId: input.sessionId,
      at: input.at ?? Date.now(),
      turnedOn: input.on ? 1 : 0,
      who: input.who,
      via: input.via,
      client: input.client ? clip(input.client, 80) : null,
    })
    .run();
}

/** The switches of a Claude session's hosted records (and those kept under its id), newest first. */
export function switchesOf(db: Db, sessionId: string, limit = 50): AutoAcceptSwitchRecord[] {
  const hosted = hostedFor(db, sessionId);
  const where = hosted
    ? sql`${t.autoAcceptChanges.hostedId} = ${hosted.id} OR ${t.autoAcceptChanges.sessionId} = ${sessionId}`
    : eq(t.autoAcceptChanges.sessionId, sessionId);
  return db
    .select()
    .from(t.autoAcceptChanges)
    .where(where)
    .orderBy(desc(t.autoAcceptChanges.at), desc(sql`rowid`))
    .limit(limit)
    .all()
    .map(
      (r): AutoAcceptSwitchRecord => ({
        at: r.at,
        on: r.turnedOn === 1,
        who: r.who === 'page' ? 'page' : 'request',
        via: VIAS.find((v) => v === r.via) ?? null,
        client: r.client,
      }),
    );
}

const VIA_WORDS: Record<AutoAcceptVia, string> = {
  row: 'its row’s menu',
  bar: 'the terminal bar’s menu',
  palette: 'the palette',
  key: 'a key',
};

/** The server log's line for a switch: what, for which session, who asked. */
export function switchLine(
  session: { id: string; title: string | null; cwd: string },
  change: Pick<AutoAcceptSwitchRecord, 'on' | 'who' | 'via' | 'client'>,
): string {
  const name = session.title?.trim() || basename(session.cwd);
  const from =
    change.who === 'page'
      ? `a page${change.via ? `, ${VIA_WORDS[change.via]}` : ''}`
      : 'a request without a page';
  return `Accept prompts by itself ${change.on ? 'on' : 'off'} for “${name}” (${session.id}), asked by ${from}${change.client ? ` (${change.client})` : ''}`;
}

export function switchedOn(db: Db, hostedIds: readonly string[]): Set<string> {
  if (hostedIds.length === 0) return new Set();
  return new Set(
    db
      .select({ id: t.autoAcceptSwitches.hostedId })
      .from(t.autoAcceptSwitches)
      .where(inArray(t.autoAcceptSwitches.hostedId, [...hostedIds]))
      .all()
      .map((r) => r.id),
  );
}

/** The rows of `auto_accepts` that are answers accepted; the others are refusals (refusals.ts). */
const isAccept = inArray(t.autoAccepts.rule, ['edits', 'commands', 'everything']);

export interface AcceptedInput {
  sessionId: string;
  hostedId: string | null;
  tool: string;
  input: Obj;
  rule: AutoAcceptRule;
  at?: number;
}

/** Keeps an automatic answer; returns how many the session had today (local day). */
export function recordAutoAccept(db: Db, input: AcceptedInput): number {
  const at = input.at ?? Date.now();
  const action = toolAction(input.tool, input.input);
  db.insert(t.autoAccepts)
    .values({
      id: newId(),
      sessionId: input.sessionId,
      hostedId: input.hostedId,
      at,
      tool: input.tool,
      target: action ? clip(redact(action.replace(/\s+/g, ' ').trim()), TARGET_CHARS) : null,
      rule: input.rule,
    })
    .run();
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(t.autoAccepts)
      .where(
        and(
          eq(t.autoAccepts.sessionId, input.sessionId),
          gte(t.autoAccepts.at, day.getTime()),
          isAccept,
        ),
      )
      .get()?.n ?? 1
  );
}

/** A session's automatic answers, newest first (at most `limit`). */
export function autoAcceptsOf(db: Db, sessionId: string, limit = 100): AutoAcceptRecord[] {
  return db
    .select()
    .from(t.autoAccepts)
    .where(and(eq(t.autoAccepts.sessionId, sessionId), isAccept))
    .orderBy(desc(t.autoAccepts.at), desc(sql`rowid`))
    .limit(limit)
    .all()
    .map((r) => ({ at: r.at, tool: r.tool, target: r.target, rule: r.rule as AutoAcceptRule }));
}

/** What the Sessions page shows of each hosted session: whether prompts are accepted by themselves, and how many were. */
export function hostedAutoAccept(
  db: Db,
  sessions: readonly { id: string; claudeSessionId: string | null }[],
): Map<string, HostedAutoAccept> {
  const out = new Map<string, HostedAutoAccept>();
  if (sessions.length === 0) return out;
  const policy = policyOf(db);
  const on = switchedOn(
    db,
    sessions.map((s) => s.id),
  );
  const claudeIds = sessions.map((s) => s.claudeSessionId).filter((id): id is string => !!id);
  const counts = new Map(
    (claudeIds.length === 0
      ? []
      : db
          .select({ id: t.autoAccepts.sessionId, n: sql<number>`count(*)` })
          .from(t.autoAccepts)
          .where(and(inArray(t.autoAccepts.sessionId, claudeIds), isAccept))
          .groupBy(t.autoAccepts.sessionId)
          .all()
    ).map((r) => [r.id, r.n]),
  );
  for (const s of sessions) {
    const switched = on.has(s.id);
    out.set(s.id, {
      switch: switched,
      on: policy.kinds !== 'nothing' && covers(policy.scope, { hosted: true, on: switched }),
      kinds: policy.kinds,
      scope: policy.scope,
      count: s.claudeSessionId ? (counts.get(s.claudeSessionId) ?? 0) : 0,
    });
  }
  return out;
}

// ------------------------------------------------------------------- the server

/** The hosted session running this Claude session, and whether it is switched on. */
function sessionOf(db: Db, sessionId: string): { hostedId: string | null; on: boolean } {
  const row = hostedFor(db, sessionId);
  if (!row) return { hostedId: null, on: false };
  return { hostedId: row.id, on: switchedOn(db, [row.id]).has(row.id) };
}

/** The verdict for a hook's PermissionRequest input, from the settings and the session's switch. */
export function verdictFor(db: Db, input: Obj, home: string = homeFolder()): AutoVerdict {
  const sessionId = str(input.session_id) ?? '';
  const tool = str(input.tool_name) ?? '';
  const toolInput =
    input.tool_input && typeof input.tool_input === 'object' && !Array.isArray(input.tool_input)
      ? (input.tool_input as Obj)
      : {};
  const session = sessionOf(db, sessionId);
  return autoVerdict(
    { tool, input: toolInput, cwd: str(input.cwd) },
    policyOf(db),
    { hosted: session.hostedId !== null, on: session.on },
    home,
  );
}

const RULE_WORDS: Record<AutoAcceptRule, string> = {
  edits: 'a file edit',
  commands: 'a command',
  everything: 'a prompt',
};

/**
 * Keeps an automatic answer and says so in the Inbox: one notification per session and day,
 * folded by its key, counting them.
 */
export function tellAccepted(
  db: Db,
  input: Obj,
  rule: AutoAcceptRule,
  notify?: (sessions?: readonly string[]) => void,
  now = Date.now(),
): number {
  const sessionId = str(input.session_id) ?? '';
  const tool = str(input.tool_name) ?? '';
  const toolInput =
    input.tool_input && typeof input.tool_input === 'object' && !Array.isArray(input.tool_input)
      ? (input.tool_input as Obj)
      : {};
  const n = recordAutoAccept(db, {
    sessionId,
    hostedId: sessionOf(db, sessionId).hostedId,
    tool,
    input: toolInput,
    rule,
    at: now,
  });
  const action = toolAction(tool, toolInput);
  const key = `auto-accepted:${sessionId}:${dayKey(now)}`;
  raiseQuietly(
    db,
    {
      kind: 'auto-accepted',
      title: `Accepted ${n} permission ${n === 1 ? 'prompt' : 'prompts'} by itself today`,
      body: `Last: ${RULE_WORDS[rule]}, ${tool}${action ? `: ${clip(redact(action.replace(/\s+/g, ' ')), 200)}` : ''}`,
      about: getSession(db, sessionId) ? { type: 'session', id: sessionId } : null,
      key,
    },
    { now },
    notify,
  );
  return n;
}
