// What a command prints reaches whoever reads it, whole. Once anything has opened process.stdout,
// Bun writes to a pipe without waiting for its reader, and console.log then drops what did not fit
// (64 KB); importing `process`, which the Agent SDK does, opens it, and in the built binary such an
// import runs before the command. A stream keeps what did not fit and the process waits for it.
import { fstatSync } from 'node:fs';
import { format } from 'node:util';

/** How long process.exit waits for a reader to take the rest, so that one that never reads ends it. */
export const EXIT_WAIT_MS = 3000;

type Written = (error?: Error | null) => void;
type Write = (chunk: string | Uint8Array, encoding?: BufferEncoding, written?: Written) => boolean;

/** Writes no reader has taken yet. Counted here: Bun's writableLength is 0 for a full pipe. */
let waiting = 0;
let onRead: (() => void) | null = null;

/** Whether a program reads what is written there: a pipe, or the socket some start one with. */
function readByProgram(fd: number): boolean {
  try {
    const stat = fstatSync(fd);
    return stat.isFIFO() || stat.isSocket();
  } catch {
    return false; // closed
  }
}

function countWrites(stream: NodeJS.WriteStream): void {
  const write = stream.write.bind(stream) as Write;
  const counted = (
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | Written,
    written?: Written,
  ): boolean => {
    const then = typeof encoding === 'function' ? encoding : written;
    waiting++;
    return write(chunk, typeof encoding === 'string' ? encoding : undefined, (error) => {
      waiting--;
      then?.(error);
      if (waiting === 0) onRead?.();
    });
  };
  stream.write = counted;
}

/**
 * process.exit drops what a stream still holds, so it ends the process once that is read, or after
 * EXIT_WAIT_MS. With nothing left to read, nearly always, it ends at once as it did; else it
 * returns, so nothing may follow a call to it, and the first call's code stands.
 */
function exitOnceRead(): void {
  const exit = process.exit.bind(process);
  process.exit = ((code?: number | string | null) => {
    if (onRead) return;
    if (waiting === 0) exit(code);
    const last = code ?? process.exitCode;
    onRead = () => exit(last);
    setTimeout(onRead, EXIT_WAIT_MS);
  }) as typeof process.exit;
}

/**
 * From here on, what this process prints into a pipe goes through the stream, in order, and it ends
 * once all of it is read. A reader that has gone away (`vitrine ls | head -1`) is no failure: the
 * rest is dropped, and the command does its work and keeps its exit code.
 */
export function printWhole(): void {
  let piped = false;
  for (const [fd, stream, names] of [
    [1, process.stdout, ['log', 'info', 'debug']],
    [2, process.stderr, ['error', 'warn']],
  ] as const) {
    if (!readByProgram(fd)) continue;
    piped = true;
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
    countWrites(stream);
    for (const name of names) {
      console[name] = (...args: unknown[]) => {
        stream.write(`${format(...args)}\n`);
      };
    }
  }
  if (piped) exitOnceRead();
}
