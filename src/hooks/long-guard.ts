// What a long-living session may not do with nobody there (docs/long-living.md, "The guard"): merge,
// deploy, force-push, delete, write to people, each until its owner ticks it. `vitrine hook pre-tool`
// asks it before every shell command (src/cli/slot-hook.ts), so it stays light: it reads one small file
// the server writes (guardFile) and when the owner last wrote (the prompt hook's `long-owner`), never
// the store.
//
// It is a filter over known command lines and no wall: a script hides any of them. The wall is Claude
// Code's permission mode, which is why a session that asks for nothing needs a tick of its own.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  type CommandForm,
  commandForms,
  DEFAULT_PATTERNS,
  readForms,
} from '../core/slot-config.ts';
import { SHELL_TOOLS, TooLong } from '../shared/shell-line.ts';
import type { LongMay } from '../shared/types.ts';
import { hooksDir, readState, writeState } from './state.ts';

/** With the owner's last words younger than this, they are there: nothing is refused. */
export const OWNER_AWAY_MS = 30 * 60_000;

/** What the owner ticked for each long-living session, by its Claude session. */
export interface GuardFile {
  sessions: Record<string, { may: LongMay[]; deploy: string[] }>;
}

export const guardFile = (): string => join(hooksDir(), 'long-guard.json');
const OWNER = 'long-owner';

/** Notes that the owner wrote to a session just now (the prompt hook). */
export const noteOwner = (sid: string, now = Date.now()): void =>
  writeState(sid, OWNER, String(now));

/** Whether its owner is there: they wrote to it within OWNER_AWAY_MS. */
export function ownerThere(sid: string, now = Date.now()): boolean {
  const wrote = Number(readState(sid, OWNER));
  return wrote > 0 && now - wrote < OWNER_AWAY_MS;
}

/** Writes the file when it says something else, or is gone. Whole or not at all. */
export function writeGuard(guard: GuardFile): boolean {
  const path = guardFile();
  const text = `${JSON.stringify(guard)}\n`;
  try {
    if (readFileSync(path, 'utf8') === text) return false;
  } catch {
    // Not there yet.
  }
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, path);
  return true;
}

function readGuard(sid: string): { may: readonly string[]; deploy: readonly string[] } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(guardFile(), 'utf8'));
  } catch {
    return null;
  }
  const sessions = (raw as Partial<GuardFile> | null)?.sessions;
  if (!sessions || !Object.hasOwn(sessions, sid)) return null;
  const own = sessions[sid];
  const list = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
  return { may: list(own?.may), deploy: list(own?.deploy) };
}

// ------------------------------------------------------------------ the commands

const PM = '(npm|pnpm|yarn|bun)';
const PATTERNS: Readonly<Record<LongMay, readonly RegExp[]>> = {
  merge: [
    /^gh pr merge\b/,
    /^glab mr (merge|accept)\b/,
    /^gh api .*\/pulls\/\d+\/merge\b/,
    // Straight to the main branch is a merge without its pull request.
    /^git push\b.* (\S+:)?(refs\/heads\/)?(main|master)( |$)/,
  ],
  deploy: [
    ...DEFAULT_PATTERNS.deploy.map((p) => new RegExp(p)),
    new RegExp(`^${PM} publish\\b`),
    /^(cargo publish|gem push|twine upload|docker push|poetry publish|uv publish)\b/,
    /^(gh|glab) release (create|upload|edit)\b/,
    /^(wrangler|fly|flyctl|firebase|netlify|serverless|sls|cdk|gcloud app|eb) (pages )?deploy\b/,
    /^vercel\b.* --prod\b/,
    /^(kubectl|terraform|tofu|pulumi) (apply|up)\b/,
    /^helm (install|upgrade)\b/,
  ],
  'force-push': [
    /^git push\b.* (-\w*f\w*|--force|--force-with-lease\S*|--mirror)( |$)/,
    /^git push\b.* \+\S+/,
  ],
  delete: [
    /^git push\b.* (--delete|-\w*d\w*)( |$)/,
    /^git push\b.* :\S+/,
    /^git branch\b.* -\w*D/,
    /^git branch\b(?=.* (-\w*d|--delete))(?=.* (-\w*f|--force))/,
    /^(gh|glab) repo delete\b/,
  ],
  people: [
    /^gh (pr|issue) comment\b/,
    /^gh pr review\b/,
    /^gh issue (create|close|reopen)\b/,
    /^glab (mr|issue) (note|comment|create|close)\b/,
    /^(mail|mailx|sendmail|mutt|msmtp)( |$)/,
    /^curl .*hooks\.slack\.com/,
  ],
};
const ORDER: readonly LongMay[] = ['force-push', 'delete', 'merge', 'deploy', 'people'];
/** Claude Code alone calls Vitrine's hooks: what one is told counts as said by it. */
const HOOK = /^vitrine hook( |$)/;

const inside = (path: string, folder: string): boolean => {
  const way = relative(folder, path);
  return way === '' || (!way.startsWith('..') && !isAbsolute(way));
};

/** `rm` on something outside the session's folder and the temporary ones. */
function deletesOutside({ form, words, folder }: CommandForm, cwd: string): boolean {
  if (!/^rm( |$)/.test(form)) return false;
  const free = [cwd, tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  return words.slice(1).some((word) => {
    // What a variable holds cannot be known here.
    if (word === '' || word.startsWith('-') || word.includes('$')) return false;
    const path = resolve(folder ?? cwd, word.replace(/^~(?=\/|$)/, homedir()));
    return !free.some((one) => inside(path, one));
  });
}

/** The branch a folder's repository is on; null when it has none, or none by name. */
function branchOf(folder: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    const git = join(at, '.git');
    if (existsSync(git)) {
      try {
        // A worktree's is a file that names the folder.
        const own = statSync(git).isFile()
          ? (/^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'))?.[1] ?? '')
          : git;
        const head = readFileSync(resolve(at, own, 'HEAD'), 'utf8');
        return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1] ?? null;
      } catch {
        return null;
      }
    }
    if (dirname(at) === at) return null;
  }
}

/** A push that names no branch, or `HEAD`, from a folder on the main branch. */
function pushesMain({ form, folder }: CommandForm, cwd: string): boolean {
  const [program, push, ...words] = form.split(' ');
  if (program !== 'git' || push !== 'push') return false;
  if (words.some((word) => /^(--tags|--dry-run|-n)$/.test(word))) return false;
  const named = words.filter(
    (word, i) => !word.startsWith('-') && !/^(-o|--push-option|--repo)$/.test(words[i - 1] ?? ''),
  );
  const what = named.slice(1);
  if (what.length > 0 && !what.some((word) => /^\+?(HEAD|@)$/.test(word))) return false;
  return /^(main|master)$/.test(branchOf(folder ?? cwd) ?? '');
}

/** A comment or a review by `gh api`: a call with fields or a method of its own, but to read. */
function writesByApi({ form, words }: CommandForm): boolean {
  if (!/^gh api .*\/(comments|reviews|replies)\b/.test(form)) return false;
  const method = words
    .map((word, i) =>
      /^(-X|--method)$/.test(word) ? words[i + 1] : /^(?:-X|--method=)(.+)$/.exec(word)?.[1],
    )
    .find((one) => one !== undefined);
  if (method) return method.toUpperCase() !== 'GET';
  return words.some((word) => /^(-[fF]|--(field|raw-field|input)(=|$))/.test(word));
}

/** What the patterns cannot say: it takes the words themselves, or the folder they run in. */
const ALSO: Partial<Record<LongMay, (command: CommandForm, cwd: string) => boolean>> = {
  merge: pushesMain,
  delete: deletesOutside,
  people: writesByApi,
};

/**
 * Which of the held back things a command line does, or null; `hook` when it calls one of Vitrine's
 * hooks; `unread` when it does none that can be seen and cannot be read to its end. `deploy`: the
 * project's own commands.
 */
export function guarded(
  command: string,
  { cwd, deploy = [] }: { cwd: string; deploy?: readonly string[] },
): LongMay | 'hook' | 'unread' | null {
  const commands: CommandForm[] = [];
  let unread = false;
  try {
    const tooDeep = () => {
      unread = true;
    };
    for (const one of readForms(command, cwd, tooDeep)) commands.push(one);
  } catch (error) {
    if (!(error instanceof TooLong)) throw error;
    unread = true;
  }
  if (commands.some(({ form }) => HOOK.test(form))) return 'hook';
  // The owner writes them as they are typed: `./scripts/ship.sh prod` is `ship.sh prod` here.
  const own = deploy.flatMap(commandForms);
  for (const what of ORDER) {
    for (const one of commands) {
      const { form } = one;
      if (PATTERNS[what].some((rule) => rule.test(form))) return what;
      if (ALSO[what]?.(one, cwd)) return what;
      if (what === 'deploy' && own.some((p) => form === p || form.startsWith(`${p} `))) return what;
    }
  }
  return unread ? 'unread' : null;
}

const WHAT: Readonly<Record<LongMay, string>> = {
  merge: 'merge a pull request',
  deploy: 'deploy or publish',
  'force-push': 'force-push',
  delete: 'delete a branch, or files outside its folder',
  people: 'write to people',
};

/** What is said of a command that cannot be read to its end. */
const UNREAD =
  'Vitrine: this command is too long or nested too deep to see whether it does what this long-living session ' +
  'may not do with nobody there, so it did not run. Write it in simpler parts and run them one after another.';

/** What is said of a hook called by command: no tick and no owner who is there lets it through. */
const BY_HAND =
  'Vitrine: its hooks are called by Claude Code alone, so this command did not run. A long-living session has no ' +
  'use for one: what you want to say or look up has a command of its own (vitrine --help lists them).';

export const guardWords = (what: LongMay): string =>
  `Vitrine: with nobody there this long-living session may not ${WHAT[what]}: its owner has not ticked that, and has ` +
  'not written for 30 minutes. Do not get it done another way. Leave it ready, note it as a step that waits ' +
  '(vitrine question, then vitrine next wait <step> --waits <q3>) and go on with the next one. If it should be allowed ' +
  'from now on, propose it (vitrine charter propose --bounds "..."): only the owner ticks it, on the session’s page.';

/** Whether its owner ticked it; what cannot be read to its end takes every tick. */
const mayAll = (may: readonly string[], what: LongMay | 'unread'): boolean =>
  (what === 'unread' ? ORDER : [what]).every((one) => may.includes(one));

/** Why this call is refused, for the pre-tool hook; null when it may run. */
export function longGuard(data: Record<string, unknown>, now = Date.now()): string | null {
  const { session_id: sid, tool_name: tool, tool_input: input } = data;
  if (typeof tool !== 'string' || !SHELL_TOOLS.has(tool) || typeof sid !== 'string') return null;
  const own = readGuard(sid);
  if (!own) return null;
  const command = (input as { command?: unknown } | null)?.command;
  if (typeof command !== 'string') return null;
  const cwd = typeof data.cwd === 'string' && data.cwd ? data.cwd : process.cwd();
  const what = guarded(command, { cwd, deploy: own.deploy });
  if (what === 'hook') return BY_HAND;
  if (!what || mayAll(own.may, what)) return null;
  if (ownerThere(sid, now)) return null;
  return what === 'unread' ? UNREAD : guardWords(what);
}

/**
 * Why a long-living session's command may not run later by itself (a wake-up's check), to stand
 * after "refused:"; null when it may, and for any other session. Whether its owner is there now says
 * nothing of then, so only the ticks count.
 */
export function heldLater(sid: string, command: string, cwd: string): string | null {
  const own = readGuard(sid);
  const what = own && guarded(command, { cwd, deploy: own.deploy });
  if (!what) return null;
  if (what === 'hook') return 'it calls one of Vitrine’s hooks, which Claude Code alone does';
  if (mayAll(own.may, what)) return null;
  return what === 'unread'
    ? 'it is too long or nested too deep to see whether it does what this long-living session may not do with nobody there: write it in simpler parts'
    : `it would ${WHAT[what]}, which the owner of this long-living session has not ticked for when nobody is there`;
}

/** The pre-tool hook's answer that refuses a call. */
export const refusal = (why: string): string =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: why,
    },
  });
