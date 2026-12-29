// What the server last said of this machine's load (docs/machine.md, "Its load"), in a small file,
// <data>/machine-load.json: the heavy slot's hook and the commands read it without the server or
// the store, and start nothing. Written every 15 seconds; one that is older than a minute says
// nothing any more, so a server that went away holds nothing up.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MachineLoad } from '../shared/types.ts';
import { homeDir } from './paths.ts';

/** How old it may be and still be believed. */
export const LOAD_FRESH_MS = 60_000;

export const loadFile = () => join(homeDir(), 'machine-load.json');

export function writeLoad(load: MachineLoad, path = loadFile()): void {
  const partial = `${path}.${process.pid}`;
  writeFileSync(partial, `${JSON.stringify(load)}\n`, { mode: 0o600 });
  renameSync(partial, path);
}

/** The load as last written; null when there is none, it cannot be read or it is old. */
export function lastLoad(now = Date.now(), path = loadFile()): MachineLoad | null {
  try {
    const load = JSON.parse(readFileSync(path, 'utf8')) as Partial<MachineLoad>;
    if (typeof load.at !== 'number' || Math.abs(now - load.at) > LOAD_FRESH_MS) return null;
    if (!Array.isArray(load.reasons)) return null;
    return load as MachineLoad;
  } catch {
    return null;
  }
}
