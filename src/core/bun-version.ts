// Which Bun runs (or, in the compiled binary, built) this vitrine and the commit it was built from,
// the Bun the repository pins (package.json devDependencies.bun; README.md, Development), and the
// releases doctor warns about.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import packageJson from '../../package.json' with { type: 'json' };

/** Bun releases known to hang at startup now and then, and why: doctor warns about them. */
export const HANGS_AT_STARTUP: Readonly<Record<string, string>> = {
  // Measured in CI: 2.7 hangs per 1000 starts of the CLI, none on 1.3.14 or 1.4.5.
  '1.3.8':
    'a transpiler thread can spin forever in mimalloc at startup (oven-sh/bun#26519, ' +
    'microsoft/mimalloc#1206), so a command or hook now and then never finishes',
};

/** True in the compiled binary (dist/vitrine): its Bun is the one that built it. */
export function isCompiled(execPath = process.execPath): boolean {
  return !/^bun(-profile)?(\.exe)?$/.test(basename(execPath));
}

/** Written into the binary by scripts/build-bin (`--define`); from source it does not exist. */
declare const VITRINE_COMMIT: string | undefined;

/**
 * The short commit the binary was built from, with "+changes" when the checkout had uncommitted
 * ones; null from source and in a build made outside a git checkout. Nothing is read or run.
 */
export function builtFrom(): string | null {
  return typeof VITRINE_COMMIT === 'string' && VITRINE_COMMIT !== '' ? VITRINE_COMMIT : null;
}

/** What `vitrine --version` prints, and doctor's first line. */
export function versionLine(
  bun = Bun.version,
  compiled = isCompiled(),
  commit = builtFrom(),
): string {
  if (!compiled) return `vitrine ${packageJson.version} from source, run by Bun ${bun}`;
  const from = commit === null ? '' : ` (${commit})`;
  return `vitrine ${packageJson.version}${from}, built with Bun ${bun}`;
}

/** The Bun named in a `vitrine --version` line, or null (an older vitrine has no --version). */
export function bunOfVersionLine(line: string): string | null {
  return /\bBun (\d+\.\d+\.\d+[\w.+-]*)/.exec(line)?.[1] ?? null;
}

/** The Bun the checkout at `root` pins (devDependencies.bun in its package.json), or null. */
export function pinnedBun(root: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, unknown>;
    };
    const pin = pkg.devDependencies?.bun;
    return typeof pin === 'string' ? pin : null;
  } catch {
    return null;
  }
}

export interface BunFacts {
  /** The Bun this vitrine runs on (the one that built it, when compiled). */
  running: string;
  compiled: boolean;
  /** What the checkout pins; null when it pins none. */
  pinned: string | null;
}

/** Doctor's lines about this vitrine's Bun: the first says which, the others are warnings. */
export function bunLines(f: BunFacts): string[] {
  const lines = [
    f.compiled
      ? `this vitrine was built with Bun ${f.running}`
      : `this vitrine runs from source on Bun ${f.running}`,
  ];
  const repin = f.compiled && f.pinned !== null && f.pinned !== f.running;
  const hang = HANGS_AT_STARTUP[f.running];
  if (hang) {
    const fix = !f.compiled
      ? 'run it with the pinned Bun (scripts/pinned-bun)'
      : repin
        ? `the checkout pins Bun ${f.pinned}: ./install.sh rebuilds with it`
        : 'rebuild it with another Bun';
    lines.push(`Bun ${f.running} is known to hang: ${hang}; ${fix}`);
  } else if (repin) {
    lines.push(`the checkout pins Bun ${f.pinned} (package.json): ./install.sh rebuilds with it`);
  }
  return lines;
}

/**
 * What doctor says when the running session daemon was built with another Bun than the installed
 * binary (`daemonBun` undefined: a daemon from before it said), or null. The daemon keeps the
 * build it started with until it is restarted.
 */
export function daemonBunLine(
  daemonBun: string | undefined,
  installed: { path: string; bun: string | null },
): string | null {
  if (installed.bun === null || daemonBun === installed.bun) return null;
  const restart =
    './install.sh --restart-sessions moves it on (every terminal ends, sessions sleep)';
  return daemonBun === undefined
    ? 'the daemon does not say which Bun built it (a build from before it did); ' +
        `${installed.path} is built with Bun ${installed.bun}: ${restart}`
    : `the daemon was built with Bun ${daemonBun}, ${installed.path} with Bun ` +
        `${installed.bun}: ${restart}`;
}
