// What this computer tells the computers linked with it about itself (docs/computers.md): its id,
// name and version, whether it is a person's own or a server, and where it is reached, which is its
// remote access's address while that is on.
import { loopbackLinks, thisComputer } from '../../core/computer.ts';
import type { Db } from '../../core/db.ts';
import { computerChoice, machineState } from '../../core/machine.ts';
import { MachineReader } from '../../core/machine-reads.ts';
import { getSettings } from '../../core/settings.ts';
import type { Computer, MachineKind, PresenceWord } from '../../shared/types.ts';
import type { RemoteSwitch } from '../gate.ts';

/** How long what kind of computer this is stands before the system is asked again. */
const KIND_KEPT_MS = 10 * 60_000;

export interface SelfOptions {
  db: Db;
  /** The gate's switch: this computer's remote name while remote access is on. */
  gate: Pick<RemoteSwitch, 'on'>;
  port: () => number;
  reader?: Pick<MachineReader, 'read'>;
  now?: () => number;
}

export class Self {
  readonly #options: SelfOptions;
  readonly #reader: Pick<MachineReader, 'read'>;
  #read: { at: number; reads: Awaited<ReturnType<MachineReader['read']>>['reads'] } | null = null;

  constructor(options: SelfOptions) {
    this.#options = options;
    this.#reader = options.reader ?? new MachineReader();
  }

  /** Where a linked computer reaches this one; null while it cannot. */
  url(): string | null {
    const { gate, port } = this.#options;
    if (gate.on !== null) return `https://${gate.on.name}`;
    return loopbackLinks() ? `http://127.0.0.1:${port()}` : null;
  }

  /** Whether its person is at it now, read when asked (docs/machine.md). */
  async presence(): Promise<{ word: PresenceWord; kind: MachineKind }> {
    const { at, reads } = await this.#reader.read();
    const choice = computerChoice(getSettings(this.#options.db));
    const { word, kind } = machineState(choice, reads, { keptAwake: null, at });
    return { word, kind };
  }

  async computer(): Promise<Computer> {
    const { db, now = Date.now } = this.#options;
    if (this.#read === null || now() - this.#read.at >= KIND_KEPT_MS) {
      const { reads } = await this.#reader.read();
      this.#read = { at: now(), reads };
    }
    const { at, reads } = this.#read;
    const choice = computerChoice(getSettings(db));
    const { kind } = machineState(choice, reads, { keptAwake: null, at });
    return thisComputer(kind, this.url());
  }
}
