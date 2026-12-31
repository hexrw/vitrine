// What a long-living session may not do with nobody there (docs/long-living.md, "The guard"): merge,
// deploy, force-push, delete, write to people, each until its owner ticks it. `vitrine hook pre-tool`
// asks it before every Bash command (src/cli/slot-hook.ts), so it stays light: it reads one small file
// the server writes (guardFile) and when the owner last wrote (the prompt hook's `long-owner`), never
// the store.
//
// It is a filter over known command lines and no wall: a script hides any of them. The wall is Claude
// Code's permission mode, which is why a session that asks for nothing needs a tick of its own.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { commandForms, DEFAULT_PATTERNS } from '../core/slot-config.ts';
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
    /^git push\b.* (-f|--force|--force-with-lease\S*|--mirror)( |$)/,
    /^git push\b.* \+\S+/,
  ],
  delete: [
    /^git push\b.* (--delete|-d)( |$)/,
    /^git push\b.* :\S+/,
    /^git branch\b.* (-D|--delete --force|-d -f)( |$)/,
    /^(gh|glab) repo delete\b/,
  ],
  people: [
    /^gh (pr|issue) comment\b/,
    /^gh pr review\b/,
    /^gh issue (create|close|reopen)\b/,
    /^glab (mr|issue) (note|comment|create|close)\b/,
    /^gh api .*\/(comments|reviews|replies)\b.* (-f|--field|--raw-field|--input|-X|--method)( |=|$)/,
    /^(mail|mailx|sendmail|mutt|msmtp)( |$)/,
    /^curl .*hooks\.slack\.com/,
  ],
};
const ORDER: readonly LongMay[] = ['force-push', 'delete', 'merge', 'deploy', 'people'];

const inside = (path: string, folder: string): boolean => {
  const way = relative(folder, path);
  return way === '' || (!way.startsWith('..') && !isAbsolute(way));
};

/** `rm` on something outside the session's folder and the temporary ones. */
function deletesOutside(form: string, cwd: string): boolean {
  const words = form.split(' ');
  if (words[0] !== 'rm') return false;
  const free = [cwd, tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  return words.slice(1).some((word) => {
    // What a variable holds cannot be known here.
    if (word.startsWith('-') || word === 'Q' || word.includes('$')) return false;
    const path = resolve(cwd, word.replace(/^~(?=\/|$)/, homedir()));
    return !free.some((folder) => inside(path, folder));
  });
}

/** Which of the held back things a command line does, or null. `deploy`: the project's own commands. */
export function guarded(
  command: string,
  { cwd, deploy = [] }: { cwd: string; deploy?: readonly string[] },
): LongMay | null {
  const forms = commandForms(command);
  // The owner writes them as they are typed: `./scripts/ship.sh prod` is `ship.sh prod` here.
  const own = deploy.flatMap(commandForms);
  for (const what of ORDER) {
    for (const form of forms) {
      if (PATTERNS[what].some((rule) => rule.test(form))) return what;
      if (what === 'delete' && deletesOutside(form, cwd)) return what;
      if (what === 'deploy' && own.some((p) => form === p || form.startsWith(`${p} `))) return what;
    }
  }
  return null;
}

const WHAT: Readonly<Record<LongMay, string>> = {
  merge: 'merge a pull request',
  deploy: 'deploy or publish',
  'force-push': 'force-push',
  delete: 'delete a branch, or files outside its folder',
  people: 'write to people',
};

export const guardWords = (what: LongMay): string =>
  `Vitrine: with nobody there this long-living session may not ${WHAT[what]}: its owner has not ticked that, and has ` +
  'not written for 30 minutes. Do not get it done another way. Leave it ready, note it as a step that waits ' +
  '(vitrine question, then vitrine next wait <step> --waits <q3>) and go on with the next one. If it should be allowed ' +
  'from now on, propose it (vitrine charter propose --bounds "..."): only the owner ticks it, on the session’s page.';

/** Why this call is refused, for the pre-tool hook; null when it may run. */
export function longGuard(data: Record<string, unknown>, now = Date.now()): string | null {
  const { session_id: sid, tool_name: tool, tool_input: input } = data;
  if (tool !== 'Bash' || typeof sid !== 'string') return null;
  const own = readGuard(sid);
  if (!own) return null;
  const command = (input as { command?: unknown } | null)?.command;
  if (typeof command !== 'string') return null;
  const cwd = typeof data.cwd === 'string' && data.cwd ? data.cwd : process.cwd();
  const what = guarded(command, { cwd, deploy: own.deploy });
  if (!what || own.may.includes(what)) return null;
  const wrote = Number(readState(sid, OWNER));
  if (wrote > 0 && now - wrote < OWNER_AWAY_MS) return null;
  return guardWords(what);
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
