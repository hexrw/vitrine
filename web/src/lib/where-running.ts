// Where a session that runs outside Vitrine runs, in the glossary's words: the one way every page
// says it (the Sessions page's row, its tooltip and the terminal's bar, a session's page, the
// Resume tab, the herdr import). The facts come from the server (LiveWhere, read from the
// session's process: src/core/where-running.ts); nothing here guesses. Commands and the helper
// say the same with the server's own words (whereLine there).
import type { HostedSession, LiveWhere } from '@shared/types';
import { stamp } from './format';
import { TERMINAL } from './glossary-terminal';

type Where = LiveWhere | null | undefined;

/** "in WezTerm", "in tmux inside iTerm2", "in tmux over SSH", "over SSH"; null when not known. */
export function wherePhrase(w: Where): string | null {
  if (!w) return null;
  if (w.kind === 'background') return TERMINAL.runsIn.background;
  if (w.kind === 'ssh') return TERMINAL.runsIn.overSsh;
  if (!w.name) return null;
  const inside = w.inside
    ? w.inside.kind === 'ssh'
      ? TERMINAL.runsIn.overSsh
      : TERMINAL.runsIn.inside(w.inside.name)
    : null;
  return [TERMINAL.runsIn.in(w.name), inside].filter(Boolean).join(' ');
}

/** A row's line: "Running elsewhere: in WezTerm"; with no place known, what to do first. */
export function whereShort(w: Where): string {
  const phrase = wherePhrase(w);
  return phrase ? `${TERMINAL.elsewhere}: ${phrase}` : TERMINAL.elsewhereRow;
}

/**
 * The whole line: "Running elsewhere: in WezTerm, since 10:02 (pid 4711, ttys003)"; only
 * "Running elsewhere" when nothing was read.
 */
export function whereFull(w: Where, now = Date.now()): string {
  if (!w) return TERMINAL.elsewhere;
  const head = [wherePhrase(w), w.since ? TERMINAL.runsIn.since(stamp(w.since, now)) : null]
    .filter(Boolean)
    .join(', ');
  const ids = [TERMINAL.runsIn.pid(w.pid), w.tty].filter(Boolean).join(', ');
  return head ? `${TERMINAL.elsewhere}: ${head} (${ids})` : `${TERMINAL.elsewhere} (${ids})`;
}

/**
 * What the Sessions page says of a record that does not run here while its Claude session runs
 * elsewhere: where, then to close it there first (the terminal's bar, the row's tooltip), or, when
 * it never ran here, that too. `where` for a session object without the list's facts (the
 * terminal's own). A record brought over from herdr says so apart, never as where it runs now.
 */
export function elsewhereNote(
  s: HostedSession,
  where: Where = s.liveWhere,
  now = Date.now(),
): string {
  const line = whereFull(where, now);
  return s.startedAt === null ? TERMINAL.elsewhereNeverRan(line) : TERMINAL.elsewhereNote(line);
}
