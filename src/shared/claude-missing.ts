// A session's terminal runs `claude` through the login shell, so a machine without Claude Code
// starts a shell that ends at once with its code for a command it did not find. What the command
// (`vitrine session new`, `wake`, ...) and the page say of that, in one wording.

/** The oldest Claude Code the helper runs: the SDK's options it passes need it. */
export const MIN_CLAUDE = '2.1.326';

/** What to do where Claude Code is not found. */
export const GET_CLAUDE = `Install ${MIN_CLAUDE} or newer (https://claude.com/claude-code), then run claude once to log in`;

/** A shell's exit code for a command it did not find: here `claude`. */
export const COMMAND_NOT_FOUND = 127;

/** Why a session did not start there, without what to do. */
export const CLAUDE_NOT_FOUND =
  'Claude Code did not start: no claude command was found on the PATH your login shell sets up.';

export const CLAUDE_MISSING = `${CLAUDE_NOT_FOUND} ${GET_CLAUDE}.`;
