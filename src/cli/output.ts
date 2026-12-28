// What a command prints reaches whoever reads it, whole. Once anything has opened process.stdout,
// Bun writes to a pipe without waiting for its reader, and console.log then drops what did not fit
// (64 KB); importing `process`, which the Agent SDK does, opens it, and in the built binary such an
// import runs before the command. A stream keeps what did not fit and the process waits for it.
import { fstatSync } from 'node:fs';
import { format } from 'node:util';

/** Whether a program reads what is written there: a pipe, or the socket some start one with. */
function readByProgram(fd: number): boolean {
  try {
    const stat = fstatSync(fd);
    return stat.isFIFO() || stat.isSocket();
  } catch {
    return false; // closed
  }
}

/**
 * From here on, what this process prints into a pipe goes through the stream, in order, and it ends
 * once all of it is read. A reader that has gone away (`vitrine ls | head -1`) is no failure: the
 * rest is dropped, and the command does its work and keeps its exit code.
 */
export function printWhole(): void {
  for (const [fd, stream, names] of [
    [1, process.stdout, ['log', 'info', 'debug']],
    [2, process.stderr, ['error', 'warn']],
  ] as const) {
    if (!readByProgram(fd)) continue;
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
    for (const name of names) {
      console[name] = (...args: unknown[]) => {
        stream.write(`${format(...args)}\n`);
      };
    }
  }
}
