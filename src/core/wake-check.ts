// What may not be a wake-up's check command (docs/scheduling.md, "Waiting for something to happen"):
// asked by `vitrine wake-check` when one is set (src/cli/wake-when.ts), and again by the server right
// before each look (src/server/wake-waits.ts), since the lists and the ticks may change meanwhile.
import { homedir } from 'node:os';
import { heldLater } from '../hooks/long-guard.ts';
import { baseName, parseShell, unwrap } from '../hooks/shell.ts';
import { neverRunFound } from '../shared/never-run.ts';
import { neverOf } from './auto-accept.ts';
import { neverRunLines } from './never-run-file.ts';
import { classify, compile, readConfig } from './slot-config.ts';

/** Why a command may not be a check; null when it may. `sid`: the Claude session that waits. */
export function checkRefusal(
  command: string,
  cwd: string,
  never: readonly string[],
  sid: string | null,
): string | null {
  const barred = neverRunFound(command, neverRunLines(), {
    home: process.env.HOME || homedir(),
    cwd,
  });
  if (barred?.line === null) {
    return 'it is nested too deep to be held against the never-run list: write it in simpler parts';
  }
  if (barred)
    return `it is on the never-run list (“${barred.line}”), which holds for every session`;
  const unlike = neverOf({ tool: 'Bash', input: { command }, cwd }, never);
  if (unlike) return `it ${unlike}, which Vitrine never runs by itself`;
  const held = sid === null ? null : heldLater(sid, command, cwd);
  if (held) return held;
  if (parseShell(command).some((c) => baseName(unwrap(c.argv).argv[0] ?? '') === 'claude')) {
    return 'it starts Claude, and nothing but a plain command runs while a session waits';
  }
  const slot = readConfig();
  const heavy = slot.enabled ? classify(command, compile(slot), cwd) : null;
  return heavy
    ? 'it is heavy work, which waits for the heavy slot: run that yourself, and wait here for what it leaves behind'
    : null;
}
