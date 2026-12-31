// This machine's load, watched by the web server (docs/machine.md, "Its load"): a reading every
// 15 seconds, the verdict (src/core/machine-load.ts) left in a file for the hook, the commands and
// the start gate (src/core/start-gate.ts), the last hour kept in memory, and the pages told when
// the level or the hold changes. GET /api/machine/load answers from here; the processes are read
// only when somebody looks at them.
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { lastLoad, loadFile, writeLoad } from '../core/load-file.ts';
import {
  assess,
  type LoadReading,
  type LoadState,
  loadLines,
  loadSettings,
  loadView,
  SAMPLE_MS,
  UNKNOWN,
} from '../core/machine-load.ts';
import {
  type CpuProcess,
  cpuProcesses,
  readLoad,
  topProcesses,
} from '../core/machine-load-reads.ts';
import { liveProcesses } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { lastMeasured, machine } from '../core/slot-count.ts';
import { slotNames } from '../core/slot-view.ts';
import { timed } from '../core/timed.ts';
import type { LoadPoint, LoadProcess, MachineLoad, MachineLoadResponse } from '../shared/types.ts';

const HOUR_MS = 3600_000;
/** One `ps` answers everyone who looks within this time. */
const TOP_KEPT_MS = 5_000;

export interface LoadWatchOptions {
  db: Db;
  /** The level, or whether starts are held, changed. */
  notify?: () => void;
  read?: (at: number) => Promise<LoadReading>;
  now?: () => number;
  /** VITRINE_LOAD_SAMPLE_MS (tests shorten every window with it), else 15 s. */
  everyMs?: number;
  /** The performance cores; as measured for the heavy slot when not given. */
  cores?: () => Promise<number>;
  file?: string;
  processes?: () => Promise<CpuProcess[] | null>;
  sessions?: () => { pid: number; session: string }[];
}

export class LoadWatch {
  readonly #o: LoadWatchOptions;
  readonly #now: () => number;
  readonly #everyMs: number;
  readonly #file: string;
  #readings: LoadReading[] = [];
  #points: LoadPoint[] = [];
  #state: LoadState = UNKNOWN;
  #cores: number | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #sampling = false;
  #top: { at: number; read: Promise<LoadProcess[] | null> } | null = null;

  constructor(options: LoadWatchOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#everyMs = options.everyMs ?? (Number(process.env.VITRINE_LOAD_SAMPLE_MS) || SAMPLE_MS);
    this.#file = options.file ?? loadFile();
    // A deploy is no reason to let everything go: what the server before this one said just now
    // holds until this one knows better.
    const before = lastLoad(this.#now(), this.#file);
    if (before?.level) {
      this.#state = {
        level: before.level,
        since: before.since,
        reasons: before.reasons,
        hold: before.heldSince === null ? null : { since: before.heldSince, clearedAt: null },
      };
    }
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(
      () =>
        void timed('machine load', () => this.sample()).catch((error: unknown) =>
          console.error('vitrine: this machine’s load:', error),
        ),
      this.#everyMs,
    );
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #coreCount(): Promise<number> {
    this.#cores ??= this.#o.cores
      ? await this.#o.cores()
      : (lastMeasured() ?? (await machine())).performanceCores;
    return this.#cores;
  }

  /** One reading; none while the last one is still being taken. */
  async sample(): Promise<void> {
    if (this.#sampling) return;
    this.#sampling = true;
    try {
      const cores = await this.#coreCount();
      const reading = await (this.#o.read ?? readLoad)(this.#now());
      const settings = loadSettings(getSettings(this.#o.db));
      const before = this.#state;
      this.#readings = [...this.#readings, reading].filter((r) => reading.at - r.at <= HOUR_MS);
      const next = assess(this.#readings, before, loadLines(settings, cores), this.#everyMs);
      this.#state = next;
      this.#points = [
        ...this.#points.filter((p) => reading.at - p.at <= HOUR_MS),
        { at: reading.at, load1: reading.load1, level: next.level },
      ];
      writeLoad(this.view(), this.#file);
      if (before.level !== next.level || (before.hold === null) !== (next.hold === null))
        this.#o.notify?.();
    } finally {
      this.#sampling = false;
    }
  }

  view(): MachineLoad {
    const settings = loadSettings(getSettings(this.#o.db));
    const cores = this.#cores ?? lastMeasured()?.performanceCores ?? 1;
    return loadView(this.#state, this.#readings, loadLines(settings, cores), cores, settings.holds);
  }

  /** The last hour, oldest first. */
  history(): LoadPoint[] {
    return this.#points;
  }

  /** The three processes of sessions that use the most; one read for all who ask at once. */
  top(): Promise<LoadProcess[] | null> {
    const now = this.#now();
    if (this.#top && now - this.#top.at < TOP_KEPT_MS) return this.#top.read;
    const read = this.#readTop();
    this.#top = { at: now, read };
    return read;
  }

  async #readTop(): Promise<LoadProcess[] | null> {
    const processes = await (this.#o.processes ?? cpuProcesses)();
    if (!processes) return null;
    const sessions =
      this.#o.sessions?.() ??
      liveProcesses().flatMap((rec) => (rec.pid ? [{ pid: rec.pid, session: rec.sessionId }] : []));
    const known = slotNames(
      this.#o.db.sqlite,
      sessions.map((s) => s.session),
    );
    return topProcesses(processes, sessions, (session) => ({
      name: known.get(session)?.name || session.slice(0, 8),
      hosted: known.get(session)?.hosted ?? null,
    }));
  }
}

/**
 * GET /api/machine/load: the level with its numbers; with ?detail=1 the last hour and the three
 * busiest processes that sessions started. A read, for whoever may read /api/machine.
 */
export function loadRoutes(app: Hono, watch: LoadWatch): void {
  app.get('/api/machine/load', async (c) => {
    const detail = c.req.query('detail') === '1';
    return c.json({
      load: watch.view(),
      ...(detail ? { history: watch.history(), top: await watch.top() } : {}),
    } satisfies MachineLoadResponse);
  });
}
