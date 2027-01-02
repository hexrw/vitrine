/** A state's mark by its shape, as components/state-shape.tsx draws it. */
export type Shape =
  /** Waits on the owner: a filled diamond. */
  | 'waiting'
  /** Cannot go on: a filled octagon with a bar, as a stop sign. */
  | 'blocked'
  /** Working: a filled circle. */
  | 'working'
  /** Idle, the owner's turn: a ring. */
  | 'idle'
  /** Asleep, ended, archived: a dash. */
  | 'asleep'
  /** Stopped with an error, failed: a cross. */
  | 'failed'
  /** Runs in another terminal: a ring round a dot. */
  | 'elsewhere'
  /** Done (a call, a check, a run): a tick. */
  | 'done';
