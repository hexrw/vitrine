// Wrapper scripts in a shell command: `scripts/run-locked npm ci` runs `npm ci`, and a program
// named for a runtime (`tools/pinned-bun`, `bin/my-node`) runs that runtime. Shared by the heavy
// slot's classification (`slot-config.ts`) and the browser-use rule (`browser-use.ts`). Kept free
// of imports: the slot's hook loads it on every shell command.

/** A program given by path (./x, ~/x, /x, scripts/x), not a scoped package (@playwright/test). */
const BY_PATH = /^(?:[.~]{0,2}\/|[\w.-]+\/)/;
/**
 * The operating system's own programs (grep, cat...): never a wrapper, even given by path. Tools
 * a person installs (`/usr/local/bin`, `/opt/homebrew/bin`) may be one, a lock script most often.
 */
const SYSTEM_BIN = /^\/(?:usr\/)?s?bin\//;

/**
 * Whether a word may be a wrapper script that runs the words after it: a program given by a path
 * outside the system's bin folders. Callers also check that words follow and that the program is
 * not one their own rules know by name.
 */
export const isWrapperScript = (word: string): boolean =>
  BY_PATH.test(word) && !SYSTEM_BIN.test(word);

const RUNTIME = /(?:^|[-_.])(bun|node|npm|pnpm|yarn|deno|python3?|cargo|go)$/;

/** The runtime a program's own name ends in after a separator (`pinned-bun`: bun), or null. */
export function runtimeOf(name: string): string | null {
  return RUNTIME.exec(name)?.[1] ?? null;
}
