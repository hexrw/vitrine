#!/usr/bin/env bun
// vitrine: put evidence of a session's work where the user can see it.
// The heavy slot's PreToolUse hook runs before every shell command of every session: it loads
// only its own module (src/cli/slot-hook.ts), never the rest of the command (commands.ts).
import { printWhole } from './output.ts';

printWhole();

const [first, second] = process.argv.slice(2);
if (first === 'hook' && (second === 'pre-tool' || second === 'session-end')) {
  const { runSlotHook } = await import('./slot-hook.ts');
  await runSlotHook(second);
} else {
  const { runMain } = await import('./commands.ts');
  await runMain(process.argv.slice(2));
}
