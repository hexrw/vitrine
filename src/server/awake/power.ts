// Where the machine's power comes from, for Keep this Mac awake (docs/remote.md, "While the Mac
// sleeps"). macOS gives it to no file a process can read, so ONE read-only `pmset -g batt` through
// runCommand, at most once a minute; Linux has it in /sys/class/power_supply, read without a child.
// Anything else, or a read that fails, is unknown, which counts as battery (src/core/keep-awake.ts).
import { linuxPower, type PowerSupply, parsePmsetBatt } from '../../core/keep-awake.ts';
import { parseInternalBattery } from '../../core/machine.ts';
import { linuxPercent, readSupplies } from '../../core/machine-reads.ts';
import { runCommand } from '../../core/run.ts';
import type { PowerSource } from '../../shared/types.ts';

/** A read is kept this long. */
export const POWER_KEPT_MS = 60_000;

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
  #kept: { at: number; power: PowerSource; percent: number | null } | null = null;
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
      ({ power, percent }) => {
        this.#kept = { at: this.#now(), power, percent };
        this.#reading = null;
        return power;
      },
      () => {
        this.#kept = { at: this.#now(), power: 'unknown', percent: null };
        this.#reading = null;
        return 'unknown' as const;
      },
    );
    return this.#reading;
  }

  /** The built-in battery's share of charge in %, from the same read; null when it has none. */
  async percent(): Promise<number | null> {
    await this.read();
    return this.#kept?.percent ?? null;
  }

  async #read(): Promise<{ power: PowerSource; percent: number | null }> {
    if (this.#platform === 'linux') {
      const supplies = this.#supplies();
      return { power: linuxPower(supplies), percent: linuxPercent(supplies) };
    }
    if (this.#platform !== 'darwin') return { power: 'unknown', percent: null };
    const ran = await this.#run([this.#pmset, '-g', 'batt'], { timeoutMs: 5_000 });
    if (ran.code !== 0) return { power: 'unknown', percent: null };
    return { power: parsePmsetBatt(ran.out), percent: parseInternalBattery(ran.out).percent };
  }
}
