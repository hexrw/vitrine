// One hosted terminal in-process: a real PTY running harmless programs, its headless emulator,
// snapshots, viewers, the size policy and the flood limits.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { endsClean, HostedTerminal, type Viewer } from '../src/daemon/terminal.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const decoder = new TextDecoder();
const ENV: Record<string, string> = {
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  TERM: 'xterm-256color',
  LANG: 'C.UTF-8',
};

class Recorder implements Viewer {
  readonly events: string[] = [];
  text = '';
  screens: string[] = [];
  sizes: [number, number][] = [];
  exits: [number | null, string | null][] = [];
  constructor(readonly readOnly = false) {}
  // Viewer
  output(bytes: Uint8Array) {
    this.text += decoder.decode(bytes);
    this.events.push('output');
  }
  size(cols: number, rows: number) {
    this.sizes.push([cols, rows]);
    this.events.push(`size ${cols}x${rows}`);
  }
  snapshot(screen: string) {
    this.screens.push(screen);
    this.events.push('snapshot');
  }
  exit(code: number | null, signal: string | null) {
    this.exits.push([code, signal]);
    this.events.push('exit');
  }
}

const viewer = (readOnly = false) => new Recorder(readOnly);

async function until(fn: () => boolean, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
}

const terms: HostedTerminal[] = [];
function terminal(options: Partial<ConstructorParameters<typeof HostedTerminal>[0]> = {}) {
  const exits: [number | null, string | null][] = [];
  const stops: boolean[] = [];
  const term = new HostedTerminal({
    cols: 80,
    rows: 24,
    onExit: (code, signal, stopped) => {
      exits.push([code, signal]);
      stops.push(stopped);
    },
    ...options,
  });
  terms.push(term);
  return { term, exits, stops };
}

afterEach(async () => {
  for (const term of terms.splice(0)) {
    if (term.running) await term.stop(500);
    term.dispose();
  }
});

describe('a hosted terminal', () => {
  test('runs a program in a real terminal and keeps its screen after it exits', async () => {
    const { term, exits } = terminal();
    const pid = term.start(['sh', '-c', 'test -t 0 && printf "tty %s\\n" "$(stty size)"; exit 3'], {
      cwd: tmpdir(),
      env: ENV,
    });
    expect(pid).toBeGreaterThan(0);
    expect(term.running).toBe(true);
    await term.ended();
    expect(exits).toEqual([[3, null]]);
    expect(term.running).toBe(false);
    const text = term.text();
    expect(text).toContain('tty 24 80');
    expect(text).toContain('[exited with code 3]');
    expect(() => term.start(['true'], { cwd: tmpdir(), env: ENV })).not.toThrow();
    await term.ended();
  });

  test('a signal ends it, and stop hangs it up, said as a stop', async () => {
    const { term, exits, stops } = terminal();
    term.start(['sleep', '30'], { cwd: tmpdir(), env: ENV });
    await term.stop(2000);
    expect(exits).toEqual([[null, 'SIGHUP']]);
    expect(stops).toEqual([true]);
    expect(term.text()).toContain('[stopped]');
    // A signal nobody asked for through stop() keeps its name.
    term.start(['sleep', '30'], { cwd: tmpdir(), env: ENV });
    term.kill('SIGTERM');
    await term.ended();
    expect(stops).toEqual([true, false]);
    expect(term.text()).toContain('[ended by SIGTERM]');
  });

  test('a viewer gets the size and a snapshot first, then live output', async () => {
    const { term } = terminal();
    term.start(['cat'], { cwd: tmpdir(), env: ENV });
    term.write('before\r');
    await until(() => term.text().includes('before\nbefore'), 'the echo');
    const v = viewer();
    term.attach(v);
    await until(() => v.screens.length === 1, 'the snapshot');
    expect(v.events.slice(0, 2)).toEqual(['size 80x24', 'snapshot']);
    expect(v.screens[0]).toContain('before');
    term.write('after\r');
    await until(() => v.text.includes('after\r\nafter'), 'live output');
    expect(v.text).not.toContain('before');
  });

  test('two viewers see the same output, either can type, a read-only one cannot', async () => {
    const { term } = terminal();
    term.start(['cat'], { cwd: tmpdir(), env: ENV });
    const a = viewer();
    const b = viewer();
    const watcher = viewer(true);
    for (const v of [a, b, watcher]) term.attach(v);
    await until(() => [a, b, watcher].every((v) => v.screens.length === 1), 'snapshots');
    term.input(a, new TextEncoder().encode('from-a\r'));
    term.input(b, new TextEncoder().encode('from-b\r'));
    term.input(watcher, new TextEncoder().encode('from-watcher\r'));
    // Each line twice: the terminal's echo, then cat's copy.
    const count = (text: string, word: string) => text.split(word).length - 1;
    await until(() => count(a.text, 'from-b') === 2, 'both lines');
    for (const v of [a, b, watcher]) {
      expect(count(v.text, 'from-a')).toBe(2);
      expect(count(v.text, 'from-b')).toBe(2);
      expect(v.text).not.toContain('from-watcher');
    }
  });

  test('the size is that of the viewer that last attached, resized or typed', async () => {
    const { term } = terminal();
    term.start(['sh', '-c', 'while read -r line; do stty size; done'], { cwd: tmpdir(), env: ENV });
    const a = viewer();
    const b = viewer();
    const watcher = viewer(true);
    term.attach(a, 100, 30);
    expect([term.cols, term.rows]).toEqual([100, 30]);
    term.attach(b, 90, 20);
    expect([term.cols, term.rows]).toEqual([90, 20]);
    expect(a.sizes.at(-1)).toEqual([90, 20]);
    term.attach(watcher, 200, 60);
    expect([term.cols, term.rows]).toEqual([90, 20]);
    term.input(a, new TextEncoder().encode('\r'));
    expect([term.cols, term.rows]).toEqual([100, 30]);
    await until(() => term.text().includes('30 100'), 'the program to see the new size');
    expect(b.sizes.at(-1)).toEqual([100, 30]);
    term.resize(b, 5, 2);
    expect([term.cols, term.rows]).toEqual([10, 4]);
  });

  test('a flood is cut at the high-water mark and says how much was skipped', async () => {
    const { term } = terminal({ highWater: 16 * 1024, lowWater: 4 * 1024, scrollback: 100 });
    const v = viewer();
    term.attach(v);
    term.start(['sh', '-c', 'head -c 30000000 /dev/zero | tr "\\0" x; echo; echo end-of-flood'], {
      cwd: tmpdir(),
      env: ENV,
    });
    const rss = process.memoryUsage().rss;
    await term.ended();
    expect(term.skipped).toBeGreaterThan(0);
    // What the viewer got is what the emulator parsed (the notices too), never the skipped bytes.
    expect(/\[vitrine: \d+ KB of output skipped\]/.test(v.text)).toBe(true);
    expect(v.text.length).toBeLessThan(30_000_000 - term.skipped + 500_000);
    expect(term.text().endsWith('end-of-flood\n\n[exited with code 0]')).toBe(true);
    expect(process.memoryUsage().rss - rss).toBeLessThan(200 * 1024 * 1024);
  });

  test('a saved screen comes back, and a later program writes below it', async () => {
    const first = terminal();
    first.term.start(['sh', '-c', 'echo first-run'], { cwd: tmpdir(), env: ENV });
    await first.term.ended();
    const saved = first.term.screen();
    const second = terminal({ screen: saved });
    second.term.start(['sh', '-c', 'echo second-run'], { cwd: tmpdir(), env: ENV });
    await second.term.ended();
    const text = second.term.text(50);
    expect(text.indexOf('first-run')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('second-run')).toBeGreaterThan(text.indexOf('first-run'));
  });

  test('wide and combining characters survive the round trip', async () => {
    const { term } = terminal();
    term.start(['sh', '-c', 'printf "žluťoučký 🦀 漢字\\n"'], { cwd: tmpdir(), env: ENV });
    await term.ended();
    expect(term.text()).toContain('žluťoučký 🦀 漢字');
  });
});

describe('endsClean', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  test.each([
    ['plain text', 'hello', true],
    ['a complete CSI', 'a\x1b[31m', true],
    ['a CSI cut short', 'a\x1b[3', false],
    ['a lone ESC', 'a\x1b', false],
    ['an OSC ended by BEL', '\x1b]0;title\x07', true],
    ['an OSC cut short', '\x1b]0;tit', false],
    ['an OSC ended by ESC \\', '\x1b]0;title\x1b\\', true],
    ['a charset designator cut short', '\x1b(', false],
    ['a complete charset designator', '\x1b(B', true],
  ])('%s', (_name, text, clean) => {
    expect(endsClean(bytes(text))).toBe(clean);
  });

  test('a UTF-8 character cut short', () => {
    const crab = bytes('🦀');
    expect(endsClean(crab)).toBe(true);
    expect(endsClean(crab.subarray(0, 2))).toBe(false);
  });
});
