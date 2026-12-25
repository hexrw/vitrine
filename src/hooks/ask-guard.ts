// The guard of an Ask (src/server/ask.ts; docs/sessions.md, "Ask"): the copy of a session that
// answers a question may read and nothing else. Its claude is started with a PreToolUse hook on
// every tool (`--settings`, which adds to the machine's own hooks and is no part of the prompt),
// and that hook, seeing VITRINE_ASK, refuses each tool but the read-only ones. What an install puts
// in Claude Code's settings would not do: its PreToolUse sees Bash only, and only for the heavy
// slot. Loaded with every shell command's hook (src/cli/slot-hook.ts): it imports nothing.

/** Set for the copy of a session that answers an Ask: guarded, and recorded nowhere. */
export const ASK_ENV = 'VITRINE_ASK';

/** The tools the copy may use: they read. A tool not named here is refused, known or not. */
export const ASK_READS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'LS']);

/** Why the others are refused, for the model. */
export const ASK_GUARD =
  'This is a question to a copy of the session: nothing may be changed. Answer from what you can read.';

/**
 * What the hook prints for a tool call: a refusal, or null for a tool that reads, which then meets
 * Claude Code's own permission check as ever. Input that names no tool is refused.
 */
export function askGuard(input: unknown): string | null {
  const tool =
    input && typeof input === 'object' ? (input as Record<string, unknown>).tool_name : undefined;
  if (typeof tool === 'string' && ASK_READS.has(tool)) return null;
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: ASK_GUARD,
    },
  });
}

const quoted = (word: string) => `'${word.replaceAll("'", `'"'"'`)}'`;

/**
 * The settings the copy is started with. The guard fails closed: a hook that cannot run, breaks or
 * takes too long refuses the call (exit 2; `onFailure` for the timeout). `disableAllHooks` is said
 * so that the guard runs whatever else is set; where the owner turned hooks off nothing is asked
 * (hooksOffIn, src/core/hooks-off.ts), as this would turn all of theirs on.
 */
export function guardSettings(self: readonly string[]): string {
  return JSON.stringify({
    disableAllHooks: false,
    hooks: {
      PreToolUse: [
        {
          matcher: '*',
          hooks: [
            {
              type: 'command',
              command: `${self.map(quoted).join(' ')} hook pre-tool || exit 2`,
              timeout: 30,
              onFailure: 'block',
            },
          ],
        },
      ],
    },
  });
}

export const UNGUARDED =
  'Not asked: this machine’s managed Claude Code settings turn off the hook that keeps a question from changing anything.';

/**
 * Why the guard would not run, given the managed settings' text (null: none); else null. They stand
 * over `--settings`: with hooks off in them, or only their own allowed, nothing would stop a tool.
 */
export function guardRefusal(managed: string | null): string | null {
  if (managed === null || !managed.trim()) return null;
  try {
    const set: unknown = JSON.parse(managed);
    if (!set || typeof set !== 'object') return UNGUARDED;
    const { disableAllHooks, allowManagedHooksOnly } = set as Record<string, unknown>;
    return disableAllHooks === true || allowManagedHooksOnly === true ? UNGUARDED : null;
  } catch {
    // Settings that cannot be read may say either.
    return UNGUARDED;
  }
}
