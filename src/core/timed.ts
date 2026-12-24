// Periodic work timed for the server's log (src/server/load-log.ts): `timed` runs one run of a
// task and tells the sink how long it held the event loop. An async task is timed up to its first
// await, the part that blocks; what it waits on after that keeps nothing else from running. With no
// sink set (the command, the daemon, most tests) it only runs the task.
//
// `part` times one part of a route's answer the same way, for the routes that say so with `inParts`:
// code that other callers share (listSessions, withBoardFacts) names its parts once, and they count
// only while such a route is answered, under its name (`sessions: checks`). A name is a fixed string,
// never an id. A part that answers later (the daemon's list) is timed until it does, as its route's
// request is. A part may hold another; each has its own time.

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

let partSink: TaskSink | null = null;
/** The route whose answer is being made now, in the same step of the event loop. */
let route: string | null = null;

/** Where the times of routes' parts go; null stops timing them. */
export function setPartSink(next: TaskSink | null): void {
  partSink = next;
}

/** Runs `run`, whose parts count under `name`: those begun before it returns, not after an await. */
export function inParts<T>(name: string, run: () => T): T {
  const outer = route;
  route = name;
  try {
    return run();
  } finally {
    route = outer;
  }
}

/** Runs `run` and, inside inParts with a sink set, tells it how long that part took. */
export function part<T>(name: string, run: () => T): T {
  const told = partSink;
  if (!told || route === null) return run();
  const full = `${route}: ${name}`;
  const start = performance.now();
  const done = () => told(full, performance.now() - start);
  let later = false;
  try {
    const out = run();
    if (out instanceof Promise) {
      later = true;
      void out.then(done, done);
    }
    return out;
  } finally {
    if (!later) done();
  }
}
