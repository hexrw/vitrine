// How many heavy commands may run at once (src/core/slot.ts): a number the owner sets, or `auto`,
// worked out from what the machine has, never from its momentary load:
//
//   one slot per 16 GB of memory and per 4 performance cores, whichever gives fewer,
//   at least 1 and at most 4.
//
// Memory counts as sold: what the system reports, rounded up to an even number of GB (Linux keeps
// a little for itself). Performance cores: the first performance level on macOS (every core on an
// Intel Mac); on Linux the physical cores the kernel does not mark as efficiency cores (Intel's
// cpu_atom, an ARM core of lower capacity); elsewhere every processor. What the machine has is
// measured once and kept in the state (src/core/slot.ts), measured again when the server starts.
// docs/slot.md has the measurements behind the numbers.
import { readdirSync, readFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import type { SlotCount } from '../shared/types.ts';
import { runCommand, systemCommand } from './run.ts';
import { type CountSetting, MAX_COUNT } from './slot-config.ts';

export const GB_PER_SLOT = 16;
export const CORES_PER_SLOT = 4;
/** The most `auto` gives. */
export const AUTO_MAX = 4;

/** What the machine has, as the rule reads it. */
export interface MachineFacts {
  /** Memory as sold, in GB. */
  memoryGb: number;
  performanceCores: number;
  efficiencyCores: number;
}

/** The rule (see the top of this file). */
export function autoCount(m: MachineFacts): number {
  const byMemory = Math.floor(m.memoryGb / GB_PER_SLOT);
  const byCores = Math.floor(m.performanceCores / CORES_PER_SLOT);
  return Math.min(AUTO_MAX, Math.max(1, Math.min(byMemory, byCores)));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "1 slot: 16 GB of memory, 4 performance cores". */
export function autoReason(m: MachineFacts): string {
  return (
    `${plural(autoCount(m), 'slot')}: ${m.memoryGb} GB of memory, ` +
    `${plural(m.performanceCores, 'performance core')}`
  );
}

/** Bytes of memory as the machine was sold: rounded up to an even number of GB. */
export const memoryAsSold = (bytes: number): number => Math.max(2, Math.ceil(bytes / 2 ** 31) * 2);

/** The count in force and how it came about, for the page, the status and the hook. */
export function slotCount(setting: CountSetting, facts: MachineFacts | null): SlotCount {
  const auto = facts ? { value: autoCount(facts), ...facts } : null;
  return {
    value: setting === 'auto' ? (auto?.value ?? 1) : setting,
    setting,
    auto,
    max: MAX_COUNT,
  };
}

/** How the count came about: "automatic: 16 GB of memory, 4 performance cores", "set by hand". */
export function countReason(count: SlotCount): string {
  if (count.setting !== 'auto') return 'set by hand';
  if (!count.auto) return 'automatic; what the machine has is not measured yet';
  return (
    `automatic: ${count.auto.memoryGb} GB of memory, ` +
    plural(count.auto.performanceCores, 'performance core')
  );
}

/** The rule in one sentence, as `vitrine slot count` and the docs say it. */
export const RULE =
  `one slot per ${GB_PER_SLOT} GB of memory and per ${CORES_PER_SLOT} performance cores, ` +
  `whichever gives fewer, at least 1 and at most ${AUTO_MAX}`;

// ------------------------------------------------------------------- measuring

/** Cores from `sysctl hw.nperflevels hw.physicalcpu hw.perflevel0.physicalcpu ...` (name: value). */
export function coresFromSysctl(
  out: string,
  logical: number,
): Pick<MachineFacts, 'performanceCores' | 'efficiencyCores'> {
  const value = (name: string) => {
    const m = new RegExp(`^${name.replaceAll('.', '\\.')}: (\\d+)\\s*$`, 'm').exec(out);
    return m ? Number(m[1]) : null;
  };
  const levels = value('hw.nperflevels');
  const first = value('hw.perflevel0.physicalcpu');
  if (levels !== null && levels >= 2 && first) {
    return { performanceCores: first, efficiencyCores: value('hw.perflevel1.physicalcpu') ?? 0 };
  }
  return { performanceCores: value('hw.physicalcpu') ?? logical, efficiencyCores: 0 };
}

/** "0-3,8-11" as numbers; null when unreadable. */
function cpuList(path: string): Set<number> | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
  const cpus = new Set<number>();
  for (const part of text.split(',').filter(Boolean)) {
    const [from, to] = part.split('-').map(Number);
    if (from === undefined || !Number.isInteger(from)) continue;
    for (let n = from; n <= (Number.isInteger(to) ? (to as number) : from); n++) cpus.add(n);
  }
  return cpus;
}

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
};

/**
 * Physical cores from Linux's sysfs (`root` is /sys/devices): the processors sharing one core
 * (core_cpus_list, thread_siblings_list on older kernels) are one core; it is an efficiency core
 * when the kernel lists its processors under cpu_atom (Intel hybrid) or gives them less capacity
 * than the largest (ARM). Null when sysfs cannot be read.
 */
export function coresFromSysfs(
  root = '/sys/devices',
): Pick<MachineFacts, 'performanceCores' | 'efficiencyCores'> | null {
  const dir = join(root, 'system', 'cpu');
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => /^cpu\d+$/.test(n));
  } catch {
    return null;
  }
  const online = cpuList(join(dir, 'online'));
  const atom = cpuList(join(root, 'cpu_atom', 'cpus')) ?? new Set<number>();
  const capacity = new Map<number, number>();
  const cores = new Map<string, number[]>();
  for (const name of names) {
    const id = Number(name.slice(3));
    if (online && !online.has(id)) continue;
    const topology = join(dir, name, 'topology');
    const key =
      readText(join(topology, 'core_cpus_list')) ??
      readText(join(topology, 'thread_siblings_list')) ??
      String(id);
    cores.set(key, [...(cores.get(key) ?? []), id]);
    const cap = Number(readText(join(dir, name, 'cpu_capacity')));
    if (Number.isFinite(cap) && cap > 0) capacity.set(id, cap);
  }
  if (cores.size === 0) return null;
  const top = Math.max(0, ...capacity.values());
  let performanceCores = 0;
  let efficiencyCores = 0;
  for (const cpus of cores.values()) {
    const efficient =
      cpus.some((c) => atom.has(c)) ||
      (top > 0 && cpus.every((c) => (capacity.get(c) ?? top) < top));
    if (efficient) efficiencyCores++;
    else performanceCores++;
  }
  return { performanceCores, efficiencyCores };
}

/** `VITRINE_SLOT_MACHINE=<GB>,<performance cores>,<efficiency cores>`: a machine for tests. */
export function machineFromEnv(raw = process.env.VITRINE_SLOT_MACHINE): MachineFacts | null {
  const parts = (raw ?? '').split(',').map((p) => Number(p.trim()));
  const [memoryGb, performanceCores, efficiencyCores = 0] = parts;
  if (
    parts.length < 2 ||
    !parts.every((p) => Number.isInteger(p) && p >= 0) ||
    !memoryGb ||
    !performanceCores
  ) {
    return null;
  }
  return { memoryGb, performanceCores, efficiencyCores };
}

/** What this machine has: memory from the system, cores from sysctl (macOS) or sysfs (Linux). */
export async function measureMachine(): Promise<MachineFacts> {
  const memoryGb = memoryAsSold(totalmem());
  const logical = availableParallelism();
  let cores: Pick<MachineFacts, 'performanceCores' | 'efficiencyCores'> | null = null;
  if (process.platform === 'darwin') {
    // An Intel Mac has no performance levels: sysctl says so on stderr and prints the rest.
    const ran = await runCommand(
      [
        systemCommand('sysctl'),
        'hw.nperflevels',
        'hw.physicalcpu',
        'hw.perflevel0.physicalcpu',
        'hw.perflevel1.physicalcpu',
      ],
      { timeoutMs: 3000 },
    );
    cores = coresFromSysctl(ran.out, logical);
  } else if (process.platform === 'linux') cores = coresFromSysfs();
  return { memoryGb, ...(cores ?? { performanceCores: logical, efficiencyCores: 0 }) };
}

let measured: MachineFacts | null = null;

/** The machine for the slot: a test's, else measured. This process keeps the answer. */
export async function machine(): Promise<MachineFacts> {
  measured = machineFromEnv() ?? (await measureMachine());
  return measured;
}

/** What this process last measured (the server measures at start); null before. */
export const lastMeasured = (): MachineFacts | null => measured;
