// Periodic work timed for the server's log (src/server/load-log.ts): `timed` runs one run of a
// task and tells the sink how long it held the event loop. An async task is timed up to its first
// await, the part that blocks; what it waits on after that keeps nothing else from running. With no
// sink set (the command, the daemon, most tests) it only runs the task.

export type TaskSink = (name: string, ms: number) => void;

let sink: TaskSink | null = null;

/** Where task timings go; null stops timing. The server sets its load log here as it starts. */
export function setTaskSink(next: TaskSink | null): void {
  sink = next;
}

/** Runs `run` and, when a sink is set, tells it how long the run took. */
export function timed<T>(name: string, run: () => T): T {
  const told = sink;
  if (!told) return run();
  const start = performance.now();
  try {
    return run();
  } finally {
    told(name, performance.now() - start);
  }
}
