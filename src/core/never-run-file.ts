// The never-run list where the hook before every shell command reads it (src/cli/slot-hook.ts):
// <data>/never-run.json, `{ "lines": [...] }`, a file so that no command waits for the store. The
// setting `neverRun` is what counts: a change of it writes the file, and the server puts the file
// right as it starts. With no file, or one that cannot be read, the default list holds, so taking
// the file away turns nothing off.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { NEVER_RUN, NEVER_RUN_CHARS, NEVER_RUN_MAX } from '../shared/never-run-list.ts';
import { homeDir } from './paths.ts';

export const neverRunPath = (): string => join(homeDir(), 'never-run.json');

/** The lines in force. */
export function neverRunLines(path = neverRunPath()): readonly string[] {
  let stored: unknown;
  try {
    stored = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return NEVER_RUN;
  }
  const lines = stored && typeof stored === 'object' && 'lines' in stored ? stored.lines : null;
  if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) return NEVER_RUN;
  return lines.filter((line) => line.length <= NEVER_RUN_CHARS).slice(0, NEVER_RUN_MAX);
}

const isDefault = (lines: readonly string[]): boolean =>
  lines.length === NEVER_RUN.length && lines.every((line, i) => line === NEVER_RUN[i]);

/**
 * Writes the owner's list, through a temporary file and a rename so that a hook never reads half.
 * The default list has no file: a newer build's default then holds at once.
 */
export function writeNeverRun(lines: readonly string[], path = neverRunPath()): void {
  if (isDefault(lines)) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ lines }, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}
