// Which programs the server finds on Linux, for `vitrine doctor`. Its systemd unit holds a PATH that
// install.sh built (service_path there) from where the programs were at that moment, so one put
// somewhere else since is found by the person's shell and not by the server.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/** What the server runs besides itself: the same list install.sh looks for. */
export const SERVER_TOOLS = ['bun', 'node', 'ffmpeg', 'gh', 'glab', 'claude'] as const;

/** Where the server's unit may be: under XDG_CONFIG_HOME first, then the default folder. */
export function unitPlaces(
  env: Record<string, string | undefined> = process.env,
  home = homedir(),
): string[] {
  const own = join(home, '.config');
  const config = env.XDG_CONFIG_HOME;
  const folders = config && isAbsolute(config) ? [config, own] : [own];
  return [...new Set(folders.map((f) => join(f, 'systemd', 'user', 'vitrine.service')))];
}

/** The PATH a unit gives its service; null when it names none. */
export const pathOfUnit = (text: string): string | null =>
  /^Environment="PATH=([^"\n]*)"$/m.exec(text)?.[1] ?? null;

type Which = (tool: string, path?: string) => string | null;

/** Which tools the server finds, which only this shell does, and which neither. */
export function serverToolLines(path: string | null, which: Which): string[] {
  if (path === null) {
    return [
      'no systemd unit: a server started by hand finds what the shell it was started in does',
    ];
  }
  const found: string[] = [];
  const shell: string[] = [];
  const missing: string[] = [];
  for (const tool of SERVER_TOOLS) {
    const here = which(tool);
    if (which(tool, path)) found.push(tool);
    else if (here) shell.push(`${tool} (${here})`);
    else missing.push(tool);
  }
  const lines = [`the server finds ${found.join(', ') || 'none of its tools'}`];
  if (shell.length > 0) {
    lines.push(
      `NOT found by the server, only by this shell: ${shell.join(', ')}. ./install.sh, run in this shell, adds their folders (never one that everybody may write to)`,
    );
  }
  if (missing.length > 0) lines.push(`found by neither: ${missing.join(', ')}`);
  return lines;
}

/** The doctor's lines on Linux, from the unit that is there. */
export function serverTools(): string[] {
  const unit = unitPlaces().find((place) => existsSync(place));
  let path: string | null = null;
  try {
    path = unit ? pathOfUnit(readFileSync(unit, 'utf8')) : null;
  } catch {
    // not readable: as without one
  }
  return serverToolLines(path, (tool, at) =>
    at === undefined ? Bun.which(tool) : Bun.which(tool, { PATH: at }),
  );
}
