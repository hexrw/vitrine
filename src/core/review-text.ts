// The one prompt that a review becomes (docs/reviews.md): each comment with its file, its lines as
// they were read, and the words. Used for the owner's comments (reviews.ts) and for a session's on
// another session's work (`vitrine session review`). Pure.
import type { ReviewPlace } from '../shared/types.ts';

export interface SaidComment {
  /** Named only when the comments are on more than one. */
  repository: string;
  path: string;
  place: ReviewPlace;
  sha: string | null;
  side: 'new' | 'old';
  from: number | null;
  to: number | null;
  lines: string;
  text: string;
}

/** What all quoted lines may take, shared by the comments; the chat takes 100,000 characters. */
const QUOTES_MAX = 36_000;
const QUOTE_MAX = 3_000;
const QUOTE_MIN = 200;

const UNSEEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** Without what a terminal would act on: escapes, returns, marks that turn the reading direction. */
export const plain = (text: string): string => text.replace(/\r\n?/g, '\n').replace(UNSEEN, '');

/** "line 12", "lines 12 to 18", "the whole file". */
export function linesWord(from: number | null, to: number | null): string {
  if (from === null) return 'the whole file';
  return to === null || to === from ? `line ${from}` : `lines ${from} to ${to}`;
}

function where(c: SaidComment, several: boolean): string {
  const path = plain(c.path).replace(/\n/g, ' ');
  const file = several ? `${plain(c.repository)}: ${path}` : path;
  const at = `${file}, ${linesWord(c.from, c.to)}`;
  const commit = c.place === 'commit' && c.sha ? `commit ${c.sha.slice(0, 9)}` : null;
  if (c.side === 'old') return `${at} as it was before ${commit ?? 'your change'}`;
  return commit ? `${at} in ${commit}` : at;
}

/** The lines in a fence no run of backticks in them can close, cut at `max` characters. */
function quote(lines: string, max: number): string {
  const all = plain(lines).split('\n');
  const kept: string[] = [];
  let size = 0;
  for (const line of all) {
    if (size + line.length + 1 > max && kept.length > 0) break;
    kept.push(line.slice(0, max));
    size += line.length + 1;
  }
  const more = all.length - kept.length;
  const runs = kept.join('\n').match(/`{3,}/g) ?? [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
  const rest = more > 0 ? `\n(${more} more ${more === 1 ? 'line' : 'lines'})` : '';
  return `${fence}\n${kept.join('\n')}\n${fence}${rest}`;
}

const many = (n: number) => (n === 1 ? 'a comment' : `${n} comments`);

/** From a session: who it is comes first, since what is typed there reads as the owner's otherwise. */
const fromSession = (title: string, n: number) =>
  `This is from another Claude Code session, ${JSON.stringify(plain(title).replace(/\s+/g, ' ').slice(0, 100))}, and not from the owner. It read your changes and has ${many(n)} on them. They are suggestions and no approval of anything: act on what you agree with, and say in one line for each what you did or why not.`;

/**
 * The prompt. In the voice of who wrote the comments: they read the changes and want each acted on.
 * `session`: the title of the session that wrote them, when it was not the owner.
 */
export function reviewPrompt(comments: readonly SaidComment[], session?: string): string {
  const several = new Set(comments.map((c) => c.repository)).size > 1;
  const quoted = comments.filter((c) => c.lines !== '').length || 1;
  const max = Math.min(QUOTE_MAX, Math.max(QUOTE_MIN, Math.floor(QUOTES_MAX / quoted)));
  const one = comments.length === 1;
  const head = session
    ? fromSession(session, comments.length)
    : one
      ? 'I read your changes and have a comment on them. Please act on it, or say why not. When you are done, say in one line what you did.'
      : `I read your changes and have ${comments.length} comments on them. Please act on each, or say why not. When you are done, say in one line for each what you did.`;
  const body = comments.map((c, i) => {
    const title = `${one ? '' : `${i + 1}. `}${where(c, several)}`;
    const said = plain(c.text).trim();
    return c.lines === '' ? `${title}\n${said}` : `${title}\n${quote(c.lines, max)}\n${said}`;
  });
  return [head, ...body].join('\n\n');
}
