// The first line `vitrine doctor` prints: whether Vitrine works, and which of its lines to look at.
// It is read from the lines themselves, by the words they mark a fault with (`NOT`, `warning:`,
// `missing` in front), so it says nothing the lines below it do not. Pure:
// tests/doctor-verdict.test.ts.

/** One line of the doctor; a line that goes on under another has no label of its own. */
export interface DoctorLine {
  label: string;
  value: string;
}

/** Without these there is no page, or no session in it. */
const NEEDED: ReadonlySet<string> = new Set(['server', 'web ui', 'sessions', 'claude code']);

/**
 * Lines the verdict leaves out: `page` is about one session's card, `classifier` repeats what
 * `claude code` says, and ffprobe comes with ffmpeg.
 */
const LEFT_OUT: ReadonlySet<string> = new Set(['page', 'classifier', 'ffprobe']);

/** How a line says that something is wrong. */
const FAULT = [
  /\bNOT\b/,
  /\bwarning:/,
  /^(missing|MISSING)\b/,
  /^cannot read\b/,
  /\bdid not answer\b/,
  /\btoo old\b/,
  /\bknown to hang\b/,
  /\(vitrine hooks install\)/,
  /\bchmod [67]00\b/,
  // The page open to the network; the daemon and the binary of two versions; what is
  // left in CLAUDE.md of a block whose markers somebody changed.
  /^THE PAGE HAS NO PASSWORD\b/,
  /\bspeaks protocol \d/,
  /\bwere changed by hand\b/,
  // What is on and did not work the last time: the computer kept awake, Composio, the audit, the
  // file with the accounts' limits.
  /^could not hold\b/,
  /\bthe last test failed\b/,
  /^prompt audit on: the last \([^)]*\) failed:/,
  /^accounts file not used:/,
];

/** The labels of the lines to look at, in their order, each once. */
export function toLookAt(lines: readonly DoctorLine[]): string[] {
  const found = new Set<string>();
  let label = '';
  for (const line of lines) {
    if (line.label) label = line.label;
    if (label && !LEFT_OUT.has(label) && FAULT.some((f) => f.test(line.value))) found.add(label);
  }
  return [...found];
}

const things = (n: number): string => (n === 1 ? '1 thing' : `${n} things`);

/** The verdict, in one line. */
export function doctorVerdict(lines: readonly DoctorLine[]): string {
  const found = toLookAt(lines);
  const broken = found.filter((label) => NEEDED.has(label));
  const others = found.filter((label) => !NEEDED.has(label));
  const below = 'the lines below say what to do';
  if (broken.length > 0) {
    const also = others.length > 0 ? `; to look at: ${others.join(', ')}` : '';
    return `Vitrine does not work as it should. ${things(broken.length)} to fix: ${broken.join(', ')}${also} (${below})`;
  }
  if (others.length === 0) return 'Vitrine works. Nothing needs your attention.';
  return `Vitrine works. ${things(others.length)} to look at: ${others.join(', ')} (${below})`;
}
