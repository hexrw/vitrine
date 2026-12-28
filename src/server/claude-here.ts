// Whether this computer has a Claude Code that a session could start, for the first screen, which
// says so before anything is started. The usual places are looked at on each question, without
// starting a process; only when none has it is the login shell asked, as a session's start asks it
// (src/daemon/shell-env.ts), and its answer is kept: a page load starts no process of its own.
import { homedir } from 'node:os';
import { findClaude } from '../core/agent/claude.ts';
import { claudeCommand, loginShell, shellStartEnv } from '../daemon/launch.ts';
import { type ShellEnv, ShellEnvCache } from '../daemon/shell-env.ts';

/** How long the login shell may take: the first screen waits for it, once. */
const SHELL_MS = 3_000;

const shells = new ShellEnvCache({ timeoutMs: SHELL_MS });

const askShell = async (command: string): Promise<ShellEnv> => {
  const home = homedir();
  return (await shells.get(loginShell(), home, shellStartEnv(home), command)).result;
};

/** The program a command names, or null; the usual install places too for plain `claude`. */
const lookFor = (command: string): string | null =>
  command === 'claude' ? findClaude() : Bun.which(command);

/**
 * True when a session would find it, false when there is none; null when the login shell gave no
 * answer, and then nobody is told that it is missing.
 */
export async function claudeHere(
  look: (command: string) => string | null = lookFor,
  shell: (command: string) => Promise<ShellEnv> = askShell,
): Promise<boolean | null> {
  const command = claudeCommand();
  if (look(command) !== null) return true;
  const answer = await shell(command);
  if (!answer.ok) return null;
  return answer.claudeIs !== null || Bun.which(command, { PATH: answer.env.PATH ?? '' }) !== null;
}
