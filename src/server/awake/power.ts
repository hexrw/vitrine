// Where the machine's power comes from, for Keep this Mac awake (docs/remote.md, "While the Mac
// sleeps"). macOS gives it to no file a process can read, so ONE read-only `pmset -g batt` through
// runCommand, at most once a minute; Linux has it in /sys/class/power_supply, read without a child.
// Anything else, or a read that fails, is unknown, which counts as battery (src/core/keep-awake.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { linuxPower, type PowerSupply, parsePmsetBatt } from '../../core/keep-awake.ts';
import { runCommand } from '../../core/run.ts';
import type { PowerSource } from '../../shared/types.ts';

/** A read is kept this long. */
export const POWER_KEPT_MS = 60_000;

const SUPPLIES = '/sys/class/power_supply';

/** Linux's power supplies, each one's type, online and status files. */
export function readSupplies(dir = SUPPLIES): PowerSupply[] {
  const text = (path: string) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return null;
    }
  };
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const type = text(join(dir, name, 'type'));
    if (type === null) return [];
    return [
      { type, online: text(join(dir, name, 'online')), status: text(join(dir, name, 'status')) },
    ];
  });
}

export interface PowerReaderOptions {
  platform?: string;
  run?: typeof runCommand;
  supplies?: () => PowerSupply[];
  now?: () => number;
  /** `VITRINE_PMSET_BIN`, for tests' fake; else /usr/bin/pmset. */
  pmset?: string;
}

export class PowerReader {
  readonly #platform: string;
  readonly #run: typeof runCommand;
  readonly #supplies: () => PowerSupply[];
  readonly #now: () => number;
  readonly #pmset: string;
  #kept: { at: number; power: PowerSource } | null = null;
  #reading: Promise<PowerSource> | null = null;

  constructor({
    platform = process.platform,
    run = runCommand,
    supplies = () => readSupplies(),
    now = Date.now,
    pmset = process.env.VITRINE_PMSET_BIN || '/usr/bin/pmset',
  }: PowerReaderOptions = {}) {
    this.#platform = platform;
    this.#run = run;
    this.#supplies = supplies;
    this.#now = now;
    this.#pmset = pmset;
  }

  /** The power source, read again only when the last read is a minute old. */
  read(): Promise<PowerSource> {
    const kept = this.#kept;
    if (kept && this.#now() - kept.at < POWER_KEPT_MS) return Promise.resolve(kept.power);
    this.#reading ??= this.#read().then(
      (power) => {
        this.#kept = { at: this.#now(), power };
        this.#reading = null;
        return power;
      },
      () => {
        this.#kept = { at: this.#now(), power: 'unknown' };
        this.#reading = null;
        return 'unknown' as const;
      },
    );
    return this.#reading;
  }

  async #read(): Promise<PowerSource> {
    if (this.#platform === 'linux') return linuxPower(this.#supplies());
    if (this.#platform !== 'darwin') return 'unknown';
    const ran = await this.#run([this.#pmset, '-g', 'batt'], { timeoutMs: 5_000 });
    return ran.code === 0 ? parsePmsetBatt(ran.out) : 'unknown';
  }
}
