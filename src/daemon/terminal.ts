// One hosted terminal: a pseudo-terminal from Bun.spawn's `terminal` option, a headless xterm.js
// that keeps its screen and scrollback, and the viewers attached to it.
//
// Every byte the program writes goes through the emulator first and reaches viewers in the
// emulator's write callback, in order, so a snapshot taken at any moment is exactly what a viewer
// has been sent so far. A new viewer gets a snapshot, then live bytes. Limits:
//   - the emulator queues at most HIGH_WATER bytes it has not parsed yet; past that, output is
//     skipped until it is back under LOW_WATER, a line says how much was skipped, and the last
//     64 KB of what was skipped follows it, so the screen ends as the program left it (a flooding
//     program can neither grow memory nor take the parser from other terminals: each terminal
//     parses in its own time slices, and the PTY is read in small chunks);
//   - a viewer that cannot keep up drops output itself and asks for a fresh snapshot once it
//     has drained (see the Viewer interface);
//   - scrollback is bounded (the scrollback option).
// Size: the terminal has one size, that of the viewer that most recently attached, resized or
// typed (read-only viewers never count). Every viewer is told each change.
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Terminal as Emulator, type IMarker } from '@xterm/headless';

/** Whoever watches a terminal: a socket connection of the daemon, or a test. */
export interface Viewer {
  readonly readOnly: boolean;
  /** Live output, in order. */
  output(bytes: Uint8Array): void;
  /** The terminal's size changed (also sent right before each snapshot). */
  size(cols: number, rows: number): void;
  /** Redraws everything: reset the emulator, resize it to the last size, write this. */
  snapshot(screen: string): void;
  /** The process ended; the screen stays. `stopped`: stop() ended it, as asked. */
  exit(code: number | null, signal: string | null, stopped?: boolean): void;
}

export interface TerminalOptions {
  cols: number;
  rows: number;
  /** Rows kept above the screen. */
  scrollback?: number;
  /** A screen saved by `screen()`, to start from. */
  screen?: string | null;
  highWater?: number;
  lowWater?: number;
  /** Called when the size changes. */
  onResize?(cols: number, rows: number): void;
  /** Called once the process has ended and its output is on the screen. */
  onExit?(code: number | null, signal: string | null, stopped: boolean): void;
}

export interface StartOptions {
  cwd: string;
  env: Record<string, string>;
}

export const MIN_COLS = 10;
export const MAX_COLS = 500;
export const MIN_ROWS = 4;
export const MAX_ROWS = 300;
export const DEFAULT_SCROLLBACK = 3000;
/** Output kept from the end of a skipped stretch, to show after the notice. */
const TAIL_BYTES = 64 * 1024;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, Math.round(value)));

export const clampCols = (cols: number) => clamp(cols, MIN_COLS, MAX_COLS);
export const clampRows = (rows: number) => clamp(rows, MIN_ROWS, MAX_ROWS);

const encoder = new TextEncoder();

/**
 * Whether a stream that ended with these bytes leaves the parser outside any escape sequence
 * and UTF-8 character, so a snapshot taken now joins cleanly onto the bytes that follow.
 */
export function endsClean(tail: Uint8Array | null): boolean {
  if (!tail || tail.byteLength === 0) return true;
  // The last UTF-8 character is complete.
  let i = tail.byteLength - 1;
  let continuation = 0;
  while (i >= 0 && continuation < 3 && ((tail[i] ?? 0) & 0xc0) === 0x80) {
    i--;
    continuation++;
  }
  const lead = i >= 0 ? (tail[i] ?? 0) : 0;
  if (lead >= 0xc0) {
    const needs = lead >= 0xf0 ? 3 : lead >= 0xe0 ? 2 : 1;
    if (needs !== continuation) return false;
  }
  // The last escape sequence is complete.
  let esc = -1;
  for (let j = tail.byteLength - 1; j >= Math.max(0, tail.byteLength - 1024); j--) {
    if (tail[j] === 0x1b) {
      esc = j;
      break;
    }
  }
  if (esc < 0) return true;
  const seq = tail.subarray(esc + 1);
  const kind = seq[0];
  if (kind === undefined) return false;
  if (kind === 0x5b) {
    // CSI: parameters and intermediates, then a final byte from @ to ~.
    for (let j = 1; j < seq.byteLength; j++) {
      const b = seq[j] ?? 0;
      if (b >= 0x40 && b <= 0x7e) return true;
    }
    return false;
  }
  // OSC, DCS, SOS, PM, APC: strings that end with BEL or ESC \ (whose ESC would be the last one).
  if (kind === 0x5d || kind === 0x50 || kind === 0x58 || kind === 0x5e || kind === 0x5f) {
    return seq.includes(0x07);
  }
  // ESC ( B and the other designators take one more byte.
  if (kind >= 0x20 && kind <= 0x2f) return seq.byteLength >= 2;
  return true;
}

export class HostedTerminal {
  cols: number;
  rows: number;
  /** Set when the screen changed since the last `screen()`. */
  dirty = false;
  /** When a non-read-only viewer last typed. */
  lastInputAt = 0;
  /** When the current (or last) program started. */
  startedAt = 0;
  /** When the program last wrote something. */
  lastOutputAt = 0;
  /** Bytes the current (or last) program wrote. */
  written = 0;
  /** Bytes of output skipped because the emulator was too far behind, in all. */
  skipped = 0;

  readonly #emulator: Emulator;
  readonly #serializer = new SerializeAddon();
  readonly #options: TerminalOptions;
  readonly #high: number;
  readonly #low: number;
  readonly #viewers = new Set<Viewer>();
  /** Each viewer's own size, as it last said. */
  readonly #sizes = new Map<Viewer, { cols: number; rows: number }>();
  /** The viewer whose size the terminal has: the last to attach, resize or type. */
  #driver: Viewer | null = null;
  /** Viewers waiting for a snapshot: they get no live output until it is sent. */
  readonly #syncing = new Set<Viewer>();
  #syncSince = 0;
  #syncTimer: ReturnType<typeof setTimeout> | null = null;
  #proc: Bun.Subprocess | null = null;
  #pty: Bun.Terminal | null = null;
  #pending = 0;
  #dropping = false;
  #dropped = 0;
  /** The newest output received while skipping. */
  #tail: Uint8Array[] = [];
  #tailBytes = 0;
  #lastChunk: Uint8Array | null = null;
  /** The row the cursor was on when the current program started (it moves as the screen scrolls). */
  #startMark: IMarker | undefined;
  #exiting: Promise<void> | null = null;
  /** stop() was called for the running process: its end was asked for. */
  #stopAsked = false;
  #disposed = false;

  constructor(options: TerminalOptions) {
    this.#options = options;
    this.cols = clampCols(options.cols);
    this.rows = clampRows(options.rows);
    this.#high = options.highWater ?? 2 * 1024 * 1024;
    this.#low = options.lowWater ?? Math.floor(this.#high / 4);
    this.#emulator = new Emulator({
      cols: this.cols,
      rows: this.rows,
      scrollback: options.scrollback ?? DEFAULT_SCROLLBACK,
      allowProposedApi: true,
    });
    this.#emulator.loadAddon(this.#serializer);
    this.#emulator.loadAddon(new Unicode11Addon());
    this.#emulator.unicode.activeVersion = '11';
    // Through #feed like any output, so a viewer attached before it is parsed still gets it.
    if (options.screen) this.#feed(encoder.encode(options.screen));
  }

  get running(): boolean {
    return this.#proc !== null;
  }

  get pid(): number | null {
    return this.#proc?.pid ?? null;
  }

  /** Its program was told to end and has not yet. */
  get stopping(): boolean {
    return this.#proc !== null && this.#stopAsked;
  }

  get viewers(): number {
    return this.#viewers.size;
  }

  /** Whether the program asked for bracketed paste (pasted text arrives marked as such). */
  get bracketedPaste(): boolean {
    return this.#emulator.modes.bracketedPasteMode;
  }

  /**
   * Starts the program; throws when one runs or it cannot be started. Returns its pid. Wait for
   * `flushed()` first when output may still be unparsed, so `textSinceStart` begins in the right row.
   */
  start(argv: string[], { cwd, env }: StartOptions): number {
    if (this.#proc || this.#exiting) throw new Error('the terminal already runs a program');
    if (this.#disposed) throw new Error('the terminal is closed');
    let eof: () => void = () => {};
    const ended = new Promise<void>((resolve) => {
      eof = resolve;
    });
    const proc = Bun.spawn(argv, {
      cwd,
      env,
      terminal: {
        cols: this.cols,
        rows: this.rows,
        name: env.TERM ?? 'xterm-256color',
        data: (_pty, data) => this.#onData(data),
        exit: () => eof(),
      },
    });
    const pty = proc.terminal;
    if (!pty) {
      proc.kill('SIGKILL');
      throw new Error('no pseudo-terminal: this Bun cannot allocate one');
    }
    this.#proc = proc;
    this.#pty = pty;
    this.startedAt = Date.now();
    this.written = 0;
    this.#startMark?.dispose();
    this.#startMark = this.#emulator.registerMarker(0);
    this.#exiting = proc.exited.then(async (code) => {
      // The rest of the output is still in the PTY: wait for its end of file, but not for long
      // (a background process may keep the terminal open; closing it hangs that one up).
      await Promise.race([ended, Bun.sleep(500)]);
      pty.close();
      this.#proc = null;
      this.#pty = null;
      const raw = proc.signalCode;
      const signal = raw === null || raw === undefined ? null : String(raw);
      await this.flushed();
      if (this.#disposed) return;
      const stopped = this.#stopAsked;
      this.#stopAsked = false;
      const how = stopped ? 'stopped' : signal ? `ended by ${signal}` : `exited with code ${code}`;
      // Back to the normal screen (only when on the other one: leaving it also restores the
      // cursor), modes reset (DECSTR), then a line saying how it ended.
      const leave = this.#emulator.buffer.active.type === 'alternate' ? '\x1b[?1049l' : '';
      this.#feed(encoder.encode(`${leave}\x1b[!p\r\n\x1b[2m[${how}]\x1b[0m\r\n`));
      await this.flushed();
      this.#exiting = null;
      for (const viewer of this.#viewers) viewer.exit(signal ? null : code, signal, stopped);
      this.#options.onExit?.(signal ? null : code, signal, stopped);
    });
    return proc.pid;
  }

  /** Resolves once the current process (if any) has ended and its exit has been handled. */
  async ended(): Promise<void> {
    await this.#exiting;
  }

  /** Resolves when every byte received so far is parsed. */
  flushed(): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    return new Promise((resolve) => this.#emulator.write('', resolve));
  }

  /** Sends a signal to the program. */
  kill(signal: NodeJS.Signals = 'SIGHUP'): void {
    this.#proc?.kill(signal);
  }

  /**
   * Ends the program: SIGHUP, as when a terminal window closes, then SIGKILL after `graceMs`.
   * Resolves once its exit has been handled.
   */
  async stop(graceMs = 3000): Promise<void> {
    if (!this.#proc) {
      await this.#exiting;
      return;
    }
    this.#stopAsked = true;
    this.kill('SIGHUP');
    const done = this.#exiting;
    const late = setTimeout(() => this.kill('SIGKILL'), graceMs);
    await done;
    clearTimeout(late);
  }

  /** Types into the program (no viewer involved). */
  write(data: string | Uint8Array): number {
    if (!this.#pty) return 0;
    this.#pty.write(data);
    return typeof data === 'string' ? encoder.encode(data).byteLength : data.byteLength;
  }

  attach(viewer: Viewer, cols?: number, rows?: number): void {
    this.#viewers.add(viewer);
    if (cols && rows) this.resize(viewer, cols, rows);
    this.requestSnapshot(viewer);
  }

  detach(viewer: Viewer): void {
    this.#viewers.delete(viewer);
    this.#syncing.delete(viewer);
    this.#sizes.delete(viewer);
    if (this.#driver === viewer) this.#driver = null;
  }

  /** A viewer's own size changed: it drives the terminal's size from now on. */
  resize(viewer: Viewer, cols: number, rows: number): void {
    if (viewer.readOnly) return;
    this.#sizes.set(viewer, { cols, rows });
    this.#driver = viewer;
    this.#resize(cols, rows);
  }

  /** A viewer typed: it drives the size from now on (its own size, when known). */
  input(viewer: Viewer, data: Uint8Array): void {
    if (viewer.readOnly) return;
    if (this.#driver !== viewer) {
      this.#driver = viewer;
      const size = this.#sizes.get(viewer);
      if (size) this.#resize(size.cols, size.rows);
    }
    this.lastInputAt = Date.now();
    this.write(data);
  }

  /** Sends the viewer a snapshot (soon: at a point where the stream is between sequences). */
  requestSnapshot(viewer: Viewer): void {
    if (!this.#viewers.has(viewer)) return;
    if (this.#syncing.size === 0) this.#syncSince = Date.now();
    this.#syncing.add(viewer);
    this.#sendSnapshots();
  }

  /** The screen and scrollback as escape sequences, to save or to send. */
  screen(): string {
    this.dirty = false;
    return this.#serializer.serialize({
      scrollback: this.#options.scrollback ?? DEFAULT_SCROLLBACK,
    });
  }

  /** Plain text: the visible rows, or the last `lines` rows including scrollback. */
  text(lines?: number): string {
    const buffer = this.#emulator.buffer.active;
    const row = (y: number) => buffer.getLine(y)?.translateToString(true) ?? '';
    // The empty rows below the last written one do not count as lines.
    let end = buffer.length;
    while (end > 0 && row(end - 1) === '') end--;
    const start = lines && lines > 0 ? Math.max(0, end - lines) : Math.min(buffer.baseY, end);
    const out: string[] = [];
    for (let y = start; y < end; y++) out.push(row(y));
    return out.join('\n');
  }

  /**
   * The visible rows twice: as plain text, and without their dim (faint) characters, which is how
   * Claude Code draws a placeholder or a suggested prompt in its input box.
   */
  visibleRows(): { plain: string; bright: string }[] {
    const buffer = this.#emulator.buffer.active;
    const out: { plain: string; bright: string }[] = [];
    const cell = buffer.getNullCell();
    for (let y = buffer.baseY; y < buffer.baseY + this.#emulator.rows; y++) {
      const line = buffer.getLine(y);
      if (!line) continue;
      let bright = '';
      for (let x = 0; x < line.length; x++) {
        const c = line.getCell(x, cell);
        if (!c || c.getWidth() === 0) continue;
        bright += c.isDim() ? ' ' : c.getChars() || ' ';
      }
      out.push({ plain: line.translateToString(true), bright: bright.trimEnd() });
    }
    return out;
  }

  /**
   * Plain text the current (or last) program wrote: the rows from the one the cursor was on when
   * it started, without what an earlier run left above. The visible rows when that row has gone.
   */
  textSinceStart(): string {
    const mark = this.#startMark;
    if (!mark || mark.isDisposed || mark.line < 0) return this.text();
    const buffer = this.#emulator.buffer.active;
    const row = (y: number) => buffer.getLine(y)?.translateToString(true) ?? '';
    let end = buffer.length;
    while (end > mark.line && row(end - 1) === '') end--;
    const out: string[] = [];
    for (let y = mark.line; y < end; y++) out.push(row(y));
    return out.join('\n');
  }

  /** Frees the emulator; the program must have ended. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#syncTimer) clearTimeout(this.#syncTimer);
    this.#proc?.kill('SIGKILL');
    this.#pty?.close();
    this.#viewers.clear();
    this.#syncing.clear();
    this.#emulator.dispose();
  }

  #resize(cols: number, rows: number): void {
    const c = clampCols(cols);
    const r = clampRows(rows);
    if (c === this.cols && r === this.rows) return;
    this.cols = c;
    this.rows = r;
    this.#pty?.resize(c, r);
    this.#emulator.resize(c, r);
    this.dirty = true;
    for (const viewer of this.#viewers) viewer.size(c, r);
    this.#options.onResize?.(c, r);
  }

  #onData(data: Uint8Array): void {
    if (this.#disposed) return;
    this.written += data.byteLength;
    this.lastOutputAt = Date.now();
    if (this.#dropping || this.#pending > this.#high) {
      // Skipped, except the newest TAIL_BYTES: they are shown after the notice, so the screen
      // still ends with what the program wrote last.
      this.#dropping = true;
      this.#tail.push(data.slice());
      this.#tailBytes += data.byteLength;
      while (this.#tailBytes > TAIL_BYTES && this.#tail.length > 1) {
        const old = this.#tail.shift();
        this.#tailBytes -= old?.byteLength ?? 0;
        this.#dropped += old?.byteLength ?? 0;
      }
      return;
    }
    // Bun may reuse the buffer once this returns; the emulator parses later.
    this.#feed(data.slice());
  }

  #feed(bytes: Uint8Array): void {
    this.#pending += bytes.byteLength;
    this.#emulator.write(bytes, () => {
      this.#pending -= bytes.byteLength;
      this.#lastChunk = bytes;
      this.dirty = true;
      for (const viewer of this.#viewers) {
        if (!this.#syncing.has(viewer)) viewer.output(bytes);
      }
      if (this.#dropping && this.#pending <= this.#low) this.#resume();
      if (this.#syncing.size > 0) this.#sendSnapshots();
    });
  }

  /** Back under the low-water mark: a line saying what was skipped, then the kept tail. */
  #resume(): void {
    this.#dropping = false;
    const joined = new Uint8Array(this.#tailBytes);
    let at = 0;
    for (const chunk of this.#tail) {
      joined.set(chunk, at);
      at += chunk.byteLength;
    }
    this.#tail = [];
    this.#tailBytes = 0;
    // From the first line break on, so the tail starts on a line of its own.
    const newline = joined.indexOf(0x0a);
    const tail = newline >= 0 ? joined.subarray(newline + 1) : new Uint8Array(0);
    const skipped = this.#dropped + joined.byteLength - tail.byteLength;
    this.#dropped = 0;
    this.skipped += skipped;
    const kb = Math.max(1, Math.round(skipped / 1024));
    // Reset attributes first: the cut may have fallen inside a styled run.
    this.#feed(
      encoder.encode(`\x1b[0m\r\n\x1b[2m[vitrine: ${kb} KB of output skipped]\x1b[0m\r\n`),
    );
    if (tail.byteLength > 0) this.#feed(tail);
  }

  #sendSnapshots(): void {
    if (this.#syncing.size === 0 || this.#disposed) return;
    const now = Date.now();
    // Any moment gives a consistent snapshot (what is parsed later goes out live); a moment with
    // nothing queued and no sequence open gives a clean one.
    const clean = this.#pending === 0 && endsClean(this.#lastChunk);
    if (!clean && now - this.#syncSince < 300) {
      if (!this.#syncTimer) {
        this.#syncTimer = setTimeout(() => {
          this.#syncTimer = null;
          this.#sendSnapshots();
        }, 15);
      }
      return;
    }
    const screen = this.#serializer.serialize({
      scrollback: this.#options.scrollback ?? DEFAULT_SCROLLBACK,
    });
    const waiting = [...this.#syncing];
    this.#syncing.clear();
    for (const viewer of waiting) {
      viewer.size(this.cols, this.rows);
      viewer.snapshot(screen);
    }
  }
}
