// The chat view's hooks in Claude Code's settings.json (docs/chat.md): `http` hooks that post an
// event to this install's server, which answers at once (or, for a PermissionRequest, holds the
// answer until the owner gives one from a page). Beside the command hooks of settings.ts, edited
// the same way: in place, formatting and every other hook kept. Their marker is the header that
// carries the per-install hook secret (X-Vitrine-Hook): a second install changes nothing but a
// new address or secret, an uninstall removes exactly these entries.
//
// A hook to a server that is down fails at once (connection refused) and Claude Code goes on as
// if it were not there: an `http` hook's failure is a non-blocking error.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type FormattingOptions, type ParseError, parse } from 'jsonc-parser';
import { homeDir } from '../core/paths.ts';
import { privateDir, writePrivate } from '../daemon/paths.ts';
import type { ChatHookState } from '../shared/types.ts';
import { formatOf, insertAt, removeAt, SettingsError } from './settings.ts';

/** The header that carries the hook secret; also the marker of Vitrine's http hooks. */
export const HOOK_HEADER = 'X-Vitrine-Hook';

export interface ChatHookSpec {
  event: string;
  /** Seconds Claude Code waits for the server. */
  timeout: number;
}

/**
 * The hooks the chat view installs. MessageDisplay carries the reply's lines as Claude Code draws
 * them; PermissionRequest is held until the owner answers a card, the call goes on without it
 * (answered in the terminal), or its time is up (the server lets go of it before the timeout).
 * Only events whose hook failing shows nothing in the session: with the server down, Claude Code
 * notes a failed MessageDisplay or PermissionRequest hook in its debug log only, where a failed
 * UserPromptSubmit, PostToolUse or Stop hook prints "hook failed" in the terminal and the
 * transcript (checked with Claude Code 2.1.345). Whether a turn runs comes from Claude's status.
 */
export const CHAT_HOOKS: readonly ChatHookSpec[] = [
  { event: 'MessageDisplay', timeout: 2 },
  { event: 'PermissionRequest', timeout: 600 },
];

/** How long the server holds a PermissionRequest: a little less than its hook's timeout. */
export const HOLD_MS = 585_000;

export const hookSecretPath = () => join(homeDir(), 'hooks', 'token');

/** The hook secret kept, or null while there is none yet (nothing is made). */
export function keptHookSecret(): string | null {
  try {
    const secret = readFileSync(hookSecretPath(), 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(secret)) return secret;
  } catch {
    // none yet
  }
  return null;
}

/** What a plan or a dry run writes into the hooks while no secret is kept: it makes none. */
export const PLAN_SECRET = '0'.repeat(64);

/** The per-install hook secret (<data>/hooks/token, 0600); made on first use. */
export function hookSecret(): string {
  const kept = keptHookSecret();
  if (kept) return kept;
  const path = hookSecretPath();
  privateDir(join(homeDir(), 'hooks'));
  const secret = randomBytes(32).toString('hex');
  writePrivate(path, `${secret}\n`);
  return secret;
}

/**
 * Where the hooks post: the server on this machine. Null when it listens only on an address
 * beyond it (the endpoint takes loopback requests only).
 */
export function hookBase(host: string, port: number): string | null {
  const h = host.toLowerCase();
  if (h === '127.0.0.1' || h === '0.0.0.0' || h === 'localhost' || h.startsWith('127.')) {
    return `http://127.0.0.1:${port}`;
  }
  if (h === '::' || h === '::1' || h === '[::1]') return `http://[::1]:${port}`;
  return null;
}

interface HttpHandler {
  type: 'http';
  url: string;
  headers: Record<string, string>;
  timeout: number;
}

const handlerOf = (spec: ChatHookSpec, base: string, secret: string): HttpHandler => ({
  type: 'http',
  url: `${base}/api/hooks/${spec.event}`,
  headers: { [HOOK_HEADER]: secret },
  timeout: spec.timeout,
});

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function read(text: string): Json {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) throw new SettingsError('not valid JSON; left as it is');
  if (!isObject(value)) throw new SettingsError('not a JSON object; left as it is');
  return value;
}

/** A handler Vitrine's chat view installed: an http hook carrying the hook secret's header. */
export const isChatHandler = (handler: unknown): boolean =>
  isObject(handler) &&
  handler.type === 'http' &&
  isObject(handler.headers) &&
  Object.keys(handler.headers).some((key) => key.toLowerCase() === HOOK_HEADER.toLowerCase());

function groupsOf(root: Json, event: string): unknown[] | null {
  const hooks = root.hooks;
  if (hooks === undefined) return null;
  if (!isObject(hooks)) throw new SettingsError('"hooks" is not an object; left as it is');
  const groups = hooks[event];
  if (groups === undefined) return null;
  if (!Array.isArray(groups)) {
    throw new SettingsError(`"hooks.${event}" is not a list; left as it is`);
  }
  return groups;
}

/** Removes the chat view's handlers of one event, and the groups and event they leave empty. */
function removeEvent(text: string, event: string): string {
  let out = text;
  const groups = groupsOf(read(out), event) ?? [];
  const found: [number, number][] = [];
  groups.forEach((group, g) => {
    if (!isObject(group) || !Array.isArray(group.hooks)) return;
    group.hooks.forEach((handler, h) => {
      if (isChatHandler(handler)) found.push([g, h]);
    });
  });
  if (found.length === 0) return out;
  const emptied = new Set<number>();
  for (const [g, h] of found.reverse()) {
    const group = groups[g];
    const handlers = isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
    if (handlers.every((handler) => isChatHandler(handler))) emptied.add(g);
    else out = removeAt(out, ['hooks', event, g, 'hooks', h]);
  }
  for (const g of [...emptied].sort((a, b) => b - a)) out = removeAt(out, ['hooks', event, g]);
  const after = groupsOf(read(out), event);
  if (after && after.length === 0) out = removeAt(out, ['hooks', event]);
  return out;
}

/** The chat view's handlers of one event as they are now, and whether that is all of them. */
function only(root: Json, event: string): unknown {
  const groups = groupsOf(root, event) ?? [];
  const mine = groups.filter(
    (group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isChatHandler),
  );
  return mine.length === 1 ? mine[0] : undefined;
}

/**
 * settings.json text with the chat view's hooks in it, posting to `base` with `secret`; the same
 * text when they already are. Every other hook stays as it was.
 */
export function installChatHooks(
  text: string,
  { base, secret }: { base: string; secret: string },
): string {
  let out = text.trim() === '' ? '{}\n' : text;
  read(out);
  const format: FormattingOptions | undefined = formatOf(out);
  for (const spec of CHAT_HOOKS) {
    const want = { hooks: [handlerOf(spec, base, secret)] };
    if (JSON.stringify(only(read(out), spec.event)) === JSON.stringify(want)) continue;
    out = removeEvent(out, spec.event);
    const root = read(out);
    if (root.hooks === undefined)
      out = insertAt(out, [], 'hooks', { [spec.event]: [want] }, format);
    else if (groupsOf(root, spec.event) === null) {
      out = insertAt(out, ['hooks'], spec.event, [want], format);
    } else out = insertAt(out, ['hooks', spec.event], null, want, format);
  }
  return out;
}

/** settings.json text without the chat view's hooks; the same text when there were none. */
export function uninstallChatHooks(text: string): string {
  if (text.trim() === '') return text;
  const hooks = read(text).hooks;
  let out = text;
  for (const event of Object.keys(isObject(hooks) ? hooks : {})) out = removeEvent(out, event);
  const left = read(out).hooks;
  if (out !== text && isObject(left) && Object.keys(left).length === 0) {
    out = removeAt(out, ['hooks']);
  }
  return out;
}

/** Which of the chat view's hooks the settings hold, by event. */
export function installedChatHooks(text: string): string[] {
  if (text.trim() === '') return [];
  const root = read(text);
  return CHAT_HOOKS.filter((spec) =>
    (groupsOf(root, spec.event) ?? []).some(
      (group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isChatHandler),
    ),
  ).map((spec) => spec.event);
}

/**
 * Each of the chat view's hooks as `text` (settings.json) holds it, against the server they must
 * reach (`base`, null when it listens beyond this machine) and this install's secret: here, missing,
 * posting elsewhere, or carrying another secret. A hook written more than once counts as here when
 * one of its handlers is. Throws SettingsError when the text is not settings.
 */
export function chatHooksState(
  text: string,
  { base, secret }: { base: string | null; secret: string },
): ChatHookState[] {
  const root = text.trim() === '' ? {} : read(text);
  return CHAT_HOOKS.map((spec): ChatHookState => {
    const handlers = (groupsOf(root, spec.event) ?? []).flatMap((group) =>
      isObject(group) && Array.isArray(group.hooks) ? group.hooks.filter(isChatHandler) : [],
    );
    const want = base ? `${base}/api/hooks/${spec.event}` : null;
    const states = handlers.map((handler): ChatHookState => {
      const h = handler as HttpHandler;
      const url = typeof h.url === 'string' ? h.url : null;
      const value = Object.entries(h.headers).find(
        ([key]) => key.toLowerCase() === HOOK_HEADER.toLowerCase(),
      )?.[1];
      const state = url !== want ? 'elsewhere' : value !== secret ? 'secret' : 'here';
      return { event: spec.event, state, url };
    });
    return (
      states.find((s) => s.state === 'here') ??
      states[0] ?? { event: spec.event, state: 'missing', url: null }
    );
  });
}

/**
 * What `vitrine hooks install` (on) or `uninstall` (off) does to the chat view's hooks: in, posting
 * to the server at host:port with the install's secret; out when off, or when that server listens
 * only beyond this machine. `dryRun` (a plan, --dry-run) makes no secret: the kept one, else
 * PLAN_SECRET, so the plan still shows the hooks going in.
 */
export function chatHooksEdit(
  on: boolean,
  host: string,
  port: number,
  { dryRun = false }: { dryRun?: boolean } = {},
): (text: string) => string {
  const base = on ? hookBase(host, port) : null;
  const secret = () => (dryRun ? (keptHookSecret() ?? PLAN_SECRET) : hookSecret());
  return base ? (text) => installChatHooks(text, { base, secret: secret() }) : uninstallChatHooks;
}
