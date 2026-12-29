// The readings behind this machine's load (docs/machine.md, "Its load"), each at almost no cost: the
// load averages are a system call; on macOS one `sysctl` (no shell) says the kernel's own word on
// memory pressure and the swap in use; on Linux they are small files under /proc. A part that
// cannot be read is null and counts for nothing. Also the processes that sessions started, read
// with one `ps` only when somebody looks: their program's name, never an argument.
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { basename } from 'node:path';
import type { LoadProcess, MemoryPressure } from '../shared/types.ts';
import type { LoadReading } from './machine-load.ts';
import { runCommand, systemCommand } from './run.ts';

/** Linux without pressure figures: memory is short below this share left, critical below that. */
const MEMORY_SHORT = 0.1;
const MEMORY_CRITICAL = 0.04;
/** Linux with them: percent of the last minute lost waiting for memory (all tasks at once: full). */
const STALLED_SOME = 10;
const STALLED_FULL = 20;

/** `kern.memorystatus_vm_pressure_level`: 1 normal, 2 warn, 4 critical. */
export const pressureLevel = (text: string): MemoryPressure | null =>
  text.trim() === '1'
    ? 'ok'
    : text.trim() === '2'
      ? 'warn'
      : text.trim() === '4'
        ? 'critical'
        : null;

/** `vm.swapusage`: "total = 5120.00M  used = 4273.00M  free = 847.00M  (encrypted)", in MB. */
export function swapUsed(text: string): number | null {
  const m = /used = ([\d.,]+)([KMGT])/.exec(text);
  if (!m) return null;
  const n = Number((m[1] ?? '').replace(',', '.'));
  const unit = { K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024 }[m[2] as 'K' | 'M' | 'G' | 'T'];
  return Number.isFinite(n) ? n * unit : null;
}

/** One line's avg60 of a /proc/pressure file: "some avg10=1.20 avg60=0.80 avg300=0.10 total=5". */
export function stall(text: string, line: 'some' | 'full'): number | null {
  const m = new RegExp(`^${line} .*avg60=([\\d.]+)`, 'm').exec(text);
  return m ? Number(m[1]) : null;
}

/** /proc/meminfo's figures in kB. */
export function memInfo(
  text: string,
): { total: number; available: number; swapUsed: number } | null {
  const kb = (name: string) => {
    const m = new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(text);
    return m ? Number(m[1]) : null;
  };
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  if (!total || available === null) return null;
  return {
    total,
    available,
    swapUsed: Math.max(0, (kb('SwapTotal') ?? 0) - (kb('SwapFree') ?? 0)),
  };
}

/** Linux's memory in the three words, from the pressure file where there is one, else what is left. */
export function linuxMemory(pressure: string | null, info: string | null): MemoryPressure | null {
  const some = pressure === null ? null : stall(pressure, 'some');
  if (pressure !== null && some !== null) {
    if ((stall(pressure, 'full') ?? 0) >= STALLED_FULL) return 'critical';
    return some >= STALLED_SOME ? 'warn' : 'ok';
  }
  const memory = info === null ? null : memInfo(info);
  if (!memory) return null;
  const left = memory.available / memory.total;
  return left < MEMORY_CRITICAL ? 'critical' : left < MEMORY_SHORT ? 'warn' : 'ok';
}

const file = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

/**
 * A test's machine: $VITRINE_TEST_LOAD names a file with a reading's fields as JSON, read at each
 * reading; while the file is not there the machine is quiet. Unset in every real install.
 */
function testReading(path: string, at: number): LoadReading {
  const quiet = { load1: 0, load5: 0, cpuPressure: null, memory: 'ok', swapUsedMb: 0 } as const;
  try {
    return { ...quiet, ...(JSON.parse(file(path) ?? '{}') as Partial<LoadReading>), at };
  } catch {
    return { ...quiet, at };
  }
}

export async function readLoad(at = Date.now()): Promise<LoadReading> {
  const fake = process.env.VITRINE_TEST_LOAD;
  if (fake) return testReading(fake, at);
  const [load1 = 0, load5 = 0] = loadavg();
  // Windows has no load average and says 0 for all three.
  const none = process.platform === 'win32';
  const reading: LoadReading = {
    at,
    load1: none ? null : load1,
    load5: none ? null : load5,
    cpuPressure: null,
    memory: null,
    swapUsedMb: null,
  };
  if (process.platform === 'darwin') {
    const ran = await runCommand(
      [systemCommand('sysctl'), '-n', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage'],
      { timeoutMs: 3000, env: { ...process.env, LC_ALL: 'C' } },
    );
    const [level = '', swap = ''] = ran.out.split('\n');
    return { ...reading, memory: pressureLevel(level), swapUsedMb: swapUsed(swap) };
  }
  if (process.platform === 'linux') {
    const info = file('/proc/meminfo');
    const memory = info === null ? null : memInfo(info);
    return {
      ...reading,
      cpuPressure: stall(file('/proc/pressure/cpu') ?? '', 'some'),
      memory: linuxMemory(file('/proc/pressure/memory'), info),
      swapUsedMb: memory ? memory.swapUsed / 1024 : null,
    };
  }
  return reading;
}

// ------------------------------------------------------------------ processes

export interface CpuProcess {
  pid: number;
  ppid: number;
  cpu: number;
  /** The program's name, without its folder. */
  command: string;
}

/** `ps -axo pid=,ppid=,pcpu=,comm=`: comm is the program alone, with its path on macOS. */
export function parseCpuPs(out: string): CpuProcess[] {
  return out.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(.+?)\s*$/.exec(line);
    if (!m) return [];
    const command = basename(m[4] ?? '').replace(/^-/, '');
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        cpu: Number((m[3] ?? '0').replace(',', '.')),
        command,
      },
    ];
  });
}

/** Every process with its share of a core; null when ps cannot be run. */
export async function cpuProcesses(): Promise<CpuProcess[] | null> {
  const ran = await runCommand(
    [process.env.VITRINE_PS_BIN || 'ps', '-axo', 'pid=,ppid=,pcpu=,comm='],
    { timeoutMs: 5000, env: { ...process.env, LC_ALL: 'C' } },
  );
  return ran.code === 0 ? parseCpuPs(ran.out) : null;
}

/**
 * The processes that use the most processor time among those the sessions started: each session's
 * own claude and everything under it.
 */
export function topProcesses(
  processes: readonly CpuProcess[],
  sessions: readonly { pid: number; session: string }[],
  names: (session: string) => { name: string; hosted: string | null },
  most = 3,
): LoadProcess[] {
  const parent = new Map(processes.map((p) => [p.pid, p.ppid]));
  const roots = new Map(sessions.map((s) => [s.pid, s.session]));
  /** The nearest session above a process, itself included. */
  const sessionOf = (pid: number): string | null => {
    const seen = new Set<number>();
    for (let at: number | undefined = pid; at && !seen.has(at); at = parent.get(at)) {
      const session = roots.get(at);
      if (session) return session;
      seen.add(at);
    }
    return null;
  };
  const top: LoadProcess[] = [];
  for (const p of [...processes].sort((a, b) => b.cpu - a.cpu)) {
    if (top.length >= most || p.cpu <= 0) break;
    const session = sessionOf(p.pid);
    if (session) top.push({ command: p.command, cpu: p.cpu, session, ...names(session) });
  }
  return top;
}
